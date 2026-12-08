const crypto = require("crypto");
const { getQueryTokens } = require("./repository-context.service");

const DEFAULT_EMBEDDING_DIM = 1024;
const UPSERT_BATCH_SIZE = 50;
const RRF_K = 60;

let pool = null;
let poolConnectionString = "";
let schemaPromise = null;

const getEmbeddingDim = () => {
  const parsed = Number(process.env.PGVECTOR_EMBEDDING_DIM);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_EMBEDDING_DIM;
};

const getPgConnectionString = () => {
  const url = String(
    process.env.PGVECTOR_DATABASE_URL || process.env.POSTGRES_URL || ""
  ).trim();
  if (!url || url.startsWith("replace_with_")) {
    return "";
  }
  return url;
};

const isPgVectorEnabled = () => Boolean(getPgConnectionString());

const shouldUseSsl = (connectionString) => {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/sslmode=require|ssl=true/i.test(connectionString)) return true;
  return !/\/\/[^/]*(localhost|127\.0\.0\.1)/i.test(connectionString);
};

const getPool = () => {
  const connectionString = getPgConnectionString();
  if (!connectionString) {
    throw new Error("PGVECTOR_DATABASE_URL is not configured");
  }

  if (pool && poolConnectionString === connectionString) {
    return pool;
  }

  const { Pool } = require("pg");
  poolConnectionString = connectionString;
  schemaPromise = null;
  pool = new Pool({
    connectionString,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
  });

  pool.on("error", (err) => {
    console.error("Unexpected PostgreSQL pool error:", err.message);
  });

  return pool;
};

const stripNullBytes = (value) => String(value ?? "").replace(/\0/g, "");

const buildChunkId = ({ repositoryId, sourceType, path, chunkIndex = 0 }) =>
  stripNullBytes(
    `${String(repositoryId)}:${String(sourceType)}:${String(path)}:${Number(chunkIndex) || 0}`
  );

const buildMemoryId = ({ userId, repositoryId = "", content = "" }) => {
  const hash = crypto
    .createHash("sha256")
    .update(`${String(userId)}:${String(repositoryId || "")}:${String(content)}`)
    .digest("hex")
    .slice(0, 24);
  return `mem:${String(userId)}:${hash}`;
};

const formatVectorLiteral = (vec, expectedDim = getEmbeddingDim()) => {
  if (!Array.isArray(vec) || vec.length !== expectedDim) {
    return null;
  }
  const values = vec.map((value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
  });
  return `[${values.join(",")}]`;
};

const buildOrTsQuery = (queryText) => {
  const tokens = getQueryTokens(String(queryText || ""))
    .map((token) => token.replace(/[^a-z0-9_]/gi, ""))
    .filter((token) => token.length > 1)
    .slice(0, 12);

  if (tokens.length === 0) return "";
  return tokens.join(" | ");
};

/**
 * Ensure pgvector extension, tables, and HNSW / GIN indexes exist.
 */
const ensureSchema = async () => {
  if (!isPgVectorEnabled()) return false;
  if (schemaPromise) return schemaPromise;

  const dim = getEmbeddingDim();
  const db = getPool();

  schemaPromise = (async () => {
    await db.query("CREATE EXTENSION IF NOT EXISTS vector;");
    await db.query(`
      CREATE TABLE IF NOT EXISTS rag_chunks (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        path TEXT NOT NULL,
        chunk_index INTEGER NOT NULL DEFAULT 0,
        start_line INTEGER,
        end_line INTEGER,
        file_sha TEXT,
        content TEXT NOT NULL,
        embedding vector(${dim}),
        metadata JSONB,
        fts tsvector GENERATED ALWAYS AS (
          to_tsvector('english', coalesce(path, '') || ' ' || coalesce(content, ''))
        ) STORED,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS rag_chunks_repo_source_path_idx
      ON rag_chunks (repository_id, source_type, path);
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS rag_chunks_embedding_hnsw_idx
      ON rag_chunks USING hnsw (embedding vector_cosine_ops);
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS rag_chunks_fts_gin_idx
      ON rag_chunks USING gin (fts);
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS user_memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        repository_id TEXT,
        memory_type TEXT NOT NULL DEFAULT 'interaction',
        content TEXT NOT NULL,
        embedding vector(${dim}),
        metadata JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS user_memories_user_idx
      ON user_memories (user_id, repository_id);
    `);
    await db.query(`
      CREATE INDEX IF NOT EXISTS user_memories_embedding_hnsw_idx
      ON user_memories USING hnsw (embedding vector_cosine_ops);
    `);
    return true;
  })().catch((error) => {
    schemaPromise = null;
    throw error;
  });

  return schemaPromise;
};

/**
 * Combine dense vector search rows and lexical search rows using Reciprocal Rank Fusion (RRF).
 */
const fuseHybridRanks = ({ vectorRows = [], lexicalRows = [], limit = 24 }) => {
  const byId = new Map();

  const addRows = (rows, source) => {
    rows.forEach((row, index) => {
      const id =
        row.id ||
        buildChunkId({
          repositoryId: row.repositoryId || row.repository_id || "repo",
          sourceType: row.sourceType || row.source_type,
          path: row.path,
          chunkIndex: row.chunkIndex ?? row.chunk_index ?? index,
        });
      const rrfContribution = 1 / (RRF_K + index + 1);
      const existing = byId.get(id);
      if (existing) {
        existing.rrfScore += rrfContribution;
        if (source === "vector" && typeof row.vector_score === "number") {
          existing.vectorScore = row.vector_score;
        }
        return;
      }

      const content = row.content || "";
      byId.set(id, {
        id,
        sourceType: row.sourceType || row.source_type,
        path: row.path,
        startLine: row.startLine ?? row.start_line ?? null,
        endLine: row.endLine ?? row.end_line ?? null,
        content,
        snippet: content.slice(0, 360),
        rrfScore: rrfContribution,
        vectorScore: typeof row.vector_score === "number" ? row.vector_score : 0,
      });
    });
  };

  addRows(vectorRows, "vector");
  addRows(lexicalRows, "lexical");

  return [...byId.values()]
    .sort((a, b) => b.rrfScore - a.rrfScore || b.vectorScore - a.vectorScore)
    .slice(0, limit)
    .map((item) => ({
      sourceType: item.sourceType,
      path: item.path,
      startLine: item.startLine,
      endLine: item.endLine,
      score: Number((item.rrfScore * 30).toFixed(4)),
      snippet: item.snippet,
      content: item.content,
    }));
};

const upsertRagChunks = async ({ repositoryId, chunks = [] }) => {
  if (!isPgVectorEnabled() || !Array.isArray(chunks) || chunks.length === 0) {
    return 0;
  }

  await ensureSchema();
  const db = getPool();
  const repoId = String(repositoryId);
  const dim = getEmbeddingDim();

  const client = await db.connect();
  try {
    await client.query("BEGIN");

    for (let offset = 0; offset < chunks.length; offset += UPSERT_BATCH_SIZE) {
      const batch = chunks.slice(offset, offset + UPSERT_BATCH_SIZE);
      const values = [];
      const placeholders = batch.map((chunk, idx) => {
        const base = idx * 11;
        const chunkIndex = Number(chunk.chunkIndex) || 0;
        const id = buildChunkId({
          repositoryId: repoId,
          sourceType: chunk.sourceType,
          path: chunk.path,
          chunkIndex,
        });
        const vectorLiteral = formatVectorLiteral(chunk.embedding, dim);
        const metadataJson = chunk.metadata
          ? stripNullBytes(JSON.stringify(chunk.metadata))
          : null;

        values.push(
          id,
          repoId,
          stripNullBytes(chunk.sourceType),
          stripNullBytes(chunk.path),
          chunkIndex,
          chunk.startLine ?? null,
          chunk.endLine ?? null,
          chunk.fileSha ? stripNullBytes(chunk.fileSha) : null,
          stripNullBytes(chunk.content || ""),
          vectorLiteral,
          metadataJson
        );

        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}::vector, $${base + 11}::jsonb, NOW())`;
      });

      await client.query(
        `
        INSERT INTO rag_chunks (
          id, repository_id, source_type, path, chunk_index,
          start_line, end_line, file_sha, content, embedding, metadata, updated_at
        )
        VALUES ${placeholders.join(", ")}
        ON CONFLICT (id) DO UPDATE SET
          start_line = EXCLUDED.start_line,
          end_line = EXCLUDED.end_line,
          file_sha = EXCLUDED.file_sha,
          content = EXCLUDED.content,
          embedding = COALESCE(EXCLUDED.embedding, rag_chunks.embedding),
          metadata = EXCLUDED.metadata,
          updated_at = NOW();
        `,
        values
      );
    }

    await client.query("COMMIT");
    return chunks.length;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

const deleteRagChunks = async ({ repositoryId, sourceType, sourceTypes, paths } = {}) => {
  if (!isPgVectorEnabled() || !repositoryId) return 0;

  await ensureSchema();
  const db = getPool();
  const conditions = ["repository_id = $1"];
  const params = [String(repositoryId)];

  if (sourceType) {
    params.push(sourceType);
    conditions.push(`source_type = $${params.length}`);
  } else if (Array.isArray(sourceTypes) && sourceTypes.length > 0) {
    params.push(sourceTypes);
    conditions.push(`source_type = ANY($${params.length}::text[])`);
  }

  if (Array.isArray(paths) && paths.length > 0) {
    params.push(paths);
    conditions.push(`path = ANY($${params.length}::text[])`);
  }

  const result = await db.query(
    `DELETE FROM rag_chunks WHERE ${conditions.join(" AND ")};`,
    params
  );
  return result.rowCount || 0;
};

const getFileShasByRepo = async (repositoryId) => {
  if (!isPgVectorEnabled()) return new Map();

  await ensureSchema();
  const db = getPool();
  const { rows } = await db.query(
    `
    SELECT DISTINCT ON (path) path, file_sha
    FROM rag_chunks
    WHERE repository_id = $1 AND source_type = 'file'
    ORDER BY path, chunk_index ASC;
    `,
    [String(repositoryId)]
  );

  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.path)) {
      map.set(row.path, row.file_sha || "");
    }
  }
  return map;
};

const countRagChunks = async (repositoryId, sourceType = null) => {
  if (!isPgVectorEnabled()) return 0;

  await ensureSchema();
  const db = getPool();
  const params = [String(repositoryId)];
  let sql = "SELECT COUNT(*)::int AS total FROM rag_chunks WHERE repository_id = $1";
  if (sourceType) {
    params.push(sourceType);
    sql += " AND source_type = $2";
  }

  const { rows } = await db.query(sql, params);
  return rows[0]?.total || 0;
};

const hasPgEmbeddings = async (repositoryId) => {
  if (!isPgVectorEnabled()) return false;

  await ensureSchema();
  const db = getPool();
  const { rows } = await db.query(
    `
    SELECT EXISTS(
      SELECT 1 FROM rag_chunks
      WHERE repository_id = $1 AND embedding IS NOT NULL
    ) AS has_embeddings;
    `,
    [String(repositoryId)]
  );
  return Boolean(rows[0]?.has_embeddings);
};

const getLatestActivityUpdatedAt = async (repositoryId) => {
  if (!isPgVectorEnabled()) return null;

  await ensureSchema();
  const db = getPool();
  const { rows } = await db.query(
    `
    SELECT MAX(updated_at) AS latest
    FROM rag_chunks
    WHERE repository_id = $1 AND source_type IN ('event', 'commit', 'branch');
    `,
    [String(repositoryId)]
  );
  return rows[0]?.latest ? new Date(rows[0].latest) : null;
};

const searchRagChunksHybrid = async ({
  repositoryId,
  queryEmbedding = null,
  queryText = "",
  limit = 24,
}) => {
  if (!isPgVectorEnabled()) return null;

  await ensureSchema();
  const db = getPool();
  const repoId = String(repositoryId);
  const vectorLiteral = formatVectorLiteral(queryEmbedding);
  const orTsQuery = buildOrTsQuery(queryText);

  const vectorPromise = vectorLiteral
    ? db.query(
        `
        SELECT id, source_type, path, start_line, end_line, content,
               1 - (embedding <=> $2::vector) AS vector_score
        FROM rag_chunks
        WHERE repository_id = $1 AND embedding IS NOT NULL
        ORDER BY embedding <=> $2::vector
        LIMIT $3;
        `,
        [repoId, vectorLiteral, limit]
      )
    : Promise.resolve({ rows: [] });

  const lexicalPromise = orTsQuery
    ? db.query(
        `
        SELECT id, source_type, path, start_line, end_line, content,
               ts_rank_cd(fts, to_tsquery('english', $2)) AS text_score
        FROM rag_chunks
        WHERE repository_id = $1
          AND fts @@ to_tsquery('english', $2)
        ORDER BY text_score DESC
        LIMIT $3;
        `,
        [repoId, orTsQuery, limit]
      )
    : Promise.resolve({ rows: [] });

  const [vectorRes, lexicalRes] = await Promise.all([vectorPromise, lexicalPromise]);
  if (vectorRes.rows.length === 0 && lexicalRes.rows.length === 0) {
    return [];
  }

  return fuseHybridRanks({
    vectorRows: vectorRes.rows,
    lexicalRows: lexicalRes.rows,
    limit,
  });
};

const upsertUserMemory = async ({
  id,
  userId,
  repositoryId = null,
  memoryType = "interaction",
  content,
  embedding = null,
  metadata = null,
}) => {
  if (!isPgVectorEnabled() || !userId || !content) return null;

  await ensureSchema();
  const db = getPool();
  const pointId = stripNullBytes(id || buildMemoryId({ userId, repositoryId, content }));
  const vectorLiteral = formatVectorLiteral(embedding);
  const metadataJson = metadata ? stripNullBytes(JSON.stringify(metadata)) : null;

  await db.query(
    `
    INSERT INTO user_memories (
      id, user_id, repository_id, memory_type, content, embedding, metadata, created_at, updated_at
    )
    VALUES ($1, $2, $3, $4, $5, $6::vector, $7::jsonb, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
      content = EXCLUDED.content,
      embedding = COALESCE(EXCLUDED.embedding, user_memories.embedding),
      metadata = EXCLUDED.metadata,
      updated_at = NOW();
    `,
    [
      pointId,
      String(userId),
      repositoryId ? String(repositoryId) : null,
      stripNullBytes(memoryType),
      stripNullBytes(content),
      vectorLiteral,
      metadataJson,
    ]
  );

  return pointId;
};

const searchUserMemories = async ({
  userId,
  repositoryId = null,
  queryEmbedding = null,
  limit = 3,
}) => {
  if (!isPgVectorEnabled() || !userId) return [];
  const vectorLiteral = formatVectorLiteral(queryEmbedding);
  if (!vectorLiteral) return [];

  await ensureSchema();
  const db = getPool();
  const params = [String(userId), vectorLiteral, limit];
  let repoClause = "";
  if (repositoryId) {
    params.push(String(repositoryId));
    repoClause = `AND (repository_id IS NULL OR repository_id = $${params.length})`;
  }

  const { rows } = await db.query(
    `
    SELECT id, memory_type, content, repository_id,
           1 - (embedding <=> $2::vector) AS score
    FROM user_memories
    WHERE user_id = $1
      AND embedding IS NOT NULL
      ${repoClause}
    ORDER BY embedding <=> $2::vector
    LIMIT $3;
    `,
    params
  );

  return rows
    .filter((row) => Number(row.score) >= 0.35)
    .map((row) => ({
      id: row.id,
      memoryType: row.memory_type,
      content: row.content,
      score: Number(Number(row.score).toFixed(4)),
    }));
};

const closePool = async () => {
  if (pool) {
    await pool.end();
    pool = null;
    poolConnectionString = "";
    schemaPromise = null;
  }
};

module.exports = {
  buildChunkId,
  buildMemoryId,
  buildOrTsQuery,
  closePool,
  countRagChunks,
  deleteRagChunks,
  ensureSchema,
  formatVectorLiteral,
  fuseHybridRanks,
  getEmbeddingDim,
  getFileShasByRepo,
  getLatestActivityUpdatedAt,
  getPgConnectionString,
  hasPgEmbeddings,
  isPgVectorEnabled,
  searchRagChunksHybrid,
  searchUserMemories,
  stripNullBytes,
  upsertRagChunks,
  upsertUserMemory,
};
