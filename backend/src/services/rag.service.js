const axios = require("axios");
const mongoose = require("mongoose");
const RagChunk = require("../models/RagChunk.model");
const Repository = require("../models/Repository.model");
const Event = require("../models/Events.models");
const Commit = require("../models/Commit.model");
const Branch = require("../models/Branch.model");
const BranchCommit = require("../models/BranchCommit.model");
const ChatSession = require("../models/ChatSession.model");
const {
  getGithubRepositoryTree,
  getGithubFileContent,
} = require("./github.service");
const {
  isEligibleFile,
  isReadmeFile,
  isMarkdownDocFile,
  redactFileContent,
  getQueryTokens,
} = require("./repository-context.service");
const pgvector = require("./pgvector.service");

const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 200;
const MAX_INDEXED_FILES = 120;
const MAX_CHUNKS_PER_FILE = 16;
const MAX_DOC_CHUNKS_PER_FILE = 200;
const CURRENT_RAG_INDEX_VERSION = 2;
const CANDIDATE_K = 24;
const TOP_K_CHUNKS = 8;
const MAX_RAG_CONTEXT_TOKENS = 4200;
const EMBEDDING_BATCH_SIZE = 16;
// Reciprocal Rank Fusion constant, mirrored from pgvector.service.js so the in-process
// hybrid ranker and the pgvector ranker score the same way.
const RRF_K = 60;

const CODE_BOUNDARY_REGEX =
  /^(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)|(?:async\s+)?function\s+\w+|class\s+\w+|const\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|def\s+\w+|async\s+def\s+\w+|func\s+\w+|(?:router|app)\.(?:get|post|put|patch|delete|use)\(|(?:describe|it|test)\()/;
const MARKDOWN_HEADING_REGEX = /^#{1,3}\s+\S/;

const estimateTokens = (text) => Math.ceil(String(text || "").length / 4);

const getNvidiaConfig = () => {
  const configuredApiKey = process.env.NVIDIA_API_KEY || "";
  return {
    apiKey: configuredApiKey.startsWith("replace_with_") ? "" : configuredApiKey,
    baseUrl: (
      process.env.NVIDIA_API_BASE_URL || "https://integrate.api.nvidia.com/v1"
    ).replace(/\/+$/, ""),
    chatModel: process.env.NVIDIA_CHAT_MODEL || "nvidia/nemotron-3.5-lightning-30b-a3b",
    embeddingModel: process.env.NVIDIA_EMBEDDING_MODEL || "nvidia/nv-embedqa-e5-v5",
    rerankUrl: process.env.NVIDIA_RERANK_URL || "",
    rerankModel: process.env.NVIDIA_RERANK_MODEL || "nvidia/nv-rerankqa-mistral-4b-v3",
  };
};

const isBoundaryLine = (line, path = "") => {
  const trimmed = String(line || "").trim();
  if (!trimmed) return false;
  if (/\.(?:md|mdx|rst)$/i.test(path)) {
    return MARKDOWN_HEADING_REGEX.test(trimmed);
  }
  return CODE_BOUNDARY_REGEX.test(trimmed);
};

/**
 * Split a text document into structure-aware overlapping line chunks with secrets redacted.
 * Prefers breaking before Markdown headings or code definitions when approaching chunkSize.
 */
const chunkText = (
  rawText,
  {
    path = "",
    sourceType = "file",
    fileSha,
    chunkSize = CHUNK_SIZE,
    overlap = CHUNK_OVERLAP,
    maxChunks = MAX_CHUNKS_PER_FILE,
    metadata,
  }
) => {
  const sanitized = redactFileContent(String(rawText || "")).replace(/\r\n/g, "\n");
  if (!sanitized.trim()) return [];

  const lines = sanitized.split("\n");
  const chunks = [];
  let startLineIdx = 0;
  const softBoundaryFloor = Math.floor(chunkSize * 0.42);

  while (startLineIdx < lines.length && chunks.length < maxChunks) {
    let charCount = 0;
    let endLineIdx = startLineIdx;
    let lastBoundaryIdx = -1;
    let brokeAtBoundary = false;

    while (endLineIdx < lines.length) {
      const nextLineLen = lines[endLineIdx].length + 1;
      if (charCount >= softBoundaryFloor && endLineIdx > startLineIdx && isBoundaryLine(lines[endLineIdx], path)) {
        lastBoundaryIdx = endLineIdx;
      }
      if (charCount > 0 && charCount + nextLineLen > chunkSize) {
        if (lastBoundaryIdx > startLineIdx) {
          endLineIdx = lastBoundaryIdx;
          brokeAtBoundary = true;
        }
        break;
      }
      charCount += nextLineLen;
      endLineIdx += 1;
    }

    let sliceText = lines.slice(startLineIdx, endLineIdx).join("\n");
    if (sliceText.length > chunkSize * 1.5) {
      sliceText = sliceText.slice(0, chunkSize);
    }

    if (sliceText.trim()) {
      chunks.push({
        sourceType,
        path,
        chunkIndex: chunks.length,
        startLine: startLineIdx + 1,
        endLine: Math.max(startLineIdx + 1, endLineIdx),
        fileSha,
        content: sliceText,
        metadata,
      });
    }

    if (endLineIdx >= lines.length) break;

    if (brokeAtBoundary) {
      startLineIdx = endLineIdx;
    } else {
      let overlapChars = 0;
      let nextStart = endLineIdx;
      while (nextStart > startLineIdx + 1 && overlapChars < overlap) {
        nextStart -= 1;
        overlapChars += lines[nextStart].length + 1;
      }
      startLineIdx = nextStart > startLineIdx ? nextStart : endLineIdx;
    }
  }

  return chunks;
};

const tokenize = (text) => {
  if (!text || typeof text !== "string") return [];
  const tokens = new Set();
  const add = (raw) => {
    const token = raw.toLowerCase();
    if (token.length > 1) tokens.add(token);
  };
  for (const word of text.split(/[^a-zA-Z0-9_]+/)) {
    if (!word) continue;
    add(word); // original identifier stays searchable as a whole
    if (word.includes("_")) {
      for (const part of word.split("_")) add(part); // snake_case sub-tokens
    }
    const camelParts = word.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
    if (camelParts.length > 1) {
      for (const part of camelParts) add(part); // camelCase sub-tokens
    }
  }
  return [...tokens];
};

const cosineSimilarity = (vecA, vecB) => {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    const a = Number(vecA[i]) || 0;
    const b = Number(vecB[i]) || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
};

const scoreLexicalChunk = (queryTokens, chunk) => {
  if (!queryTokens.length) return 0;
  const contentLower = (chunk.content || "").toLowerCase();
  const pathLower = (chunk.path || "").toLowerCase();
  const docTokens = tokenize(contentLower);
  const tokenFreq = new Map();
  for (const token of docTokens) {
    tokenFreq.set(token, (tokenFreq.get(token) || 0) + 1);
  }

  const docLen = Math.max(docTokens.length, 1);
  let score = 0;

  for (const qToken of queryTokens) {
    const exactFreq = tokenFreq.get(qToken) || 0;
    if (exactFreq > 0) {
      const tf = (exactFreq * 2.2) / (exactFreq + 1.2 * (0.25 + 0.75 * (docLen / 180)));
      score += tf;
    } else if (contentLower.includes(qToken)) {
      score += 0.45;
    }

    if (pathLower.includes(qToken)) {
      score += 1.4;
    }
  }

  return score;
};

/**
 * Request vector embeddings from NVIDIA's OpenAI-compatible embeddings endpoint.
 * Returns null if unconfigured or unsupported so callers can fall back to lexical search.
 */
const generateEmbeddings = async (texts, inputType = "passage") => {
  const config = getNvidiaConfig();
  if (!config.apiKey || !Array.isArray(texts) || texts.length === 0) {
    return null;
  }

  const embeddings = [];
  for (let offset = 0; offset < texts.length; offset += EMBEDDING_BATCH_SIZE) {
    const batch = texts
      .slice(offset, offset + EMBEDDING_BATCH_SIZE)
      .map((item) => String(item || "").slice(0, 2000));

    try {
      const response = await axios.post(
        `${config.baseUrl}/embeddings`,
        {
          model: config.embeddingModel,
          input: batch,
          input_type: inputType,
          encoding_format: "float",
        },
        {
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          timeout: 25_000,
        }
      );

      const data = response.data?.data;
      if (!Array.isArray(data) || data.length !== batch.length) {
        return null;
      }
      const sorted = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      for (const entry of sorted) {
        if (!Array.isArray(entry.embedding)) return null;
        embeddings.push(entry.embedding);
      }
    } catch (error) {
      if (error.response?.status === 400 || error.response?.status === 422) {
        try {
          const retry = await axios.post(
            `${config.baseUrl}/embeddings`,
            {
              model: config.embeddingModel,
              input: batch,
            },
            {
              headers: {
                Authorization: `Bearer ${config.apiKey}`,
                "Content-Type": "application/json",
              },
              timeout: 25_000,
            }
          );
          const data = retry.data?.data;
          if (!Array.isArray(data) || data.length !== batch.length) return null;
          const sorted = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
          for (const entry of sorted) {
            if (!Array.isArray(entry.embedding)) return null;
            embeddings.push(entry.embedding);
          }
          continue;
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  return embeddings;
};

/**
 * Rewrite ambiguous follow-up questions into standalone search queries using recent history.
 */
const rewriteSearchQuery = async ({ question, history = [] }) => {
  const normalized = String(question || "").trim();
  if (!Array.isArray(history) || history.length === 0) {
    return normalized;
  }

  const looksLikeFollowUp =
    normalized.split(/\s+/).length <= 7 ||
    /\b(it|that|this|those|them|they|he|she|more|why|how|details)\b/i.test(normalized);

  if (!looksLikeFollowUp) {
    return normalized;
  }

  const recentTurns = history
    .slice(-4)
    .filter((entry) => entry && typeof entry.content === "string" && entry.content.trim());
  if (!recentTurns.length) return normalized;

  const config = getNvidiaConfig();
  if (config.apiKey) {
    try {
      const response = await axios.post(
        `${config.baseUrl}/chat/completions`,
        {
          model: config.chatModel,
          temperature: 0,
          max_tokens: 64,
          messages: [
            {
              role: "system",
              content:
                "Rewrite the user's latest question into a concise standalone search query for a GitHub repository knowledge base using the recent conversation. Return only the rewritten query text.",
            },
            ...recentTurns.map((entry) => ({
              role: entry.role === "assistant" ? "assistant" : "user",
              content: entry.content.slice(0, 400),
            })),
            { role: "user", content: normalized },
          ],
        },
        {
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          timeout: 8_000,
        }
      );
      const rewritten = response.data?.choices?.[0]?.message?.content;
      if (typeof rewritten === "string" && rewritten.trim() && rewritten.trim().length <= 240) {
        return rewritten.trim();
      }
    } catch {
      // Fall back to deterministic context augmentation below.
    }
  }

  const lastUserTurn = [...recentTurns].reverse().find((entry) => entry.role === "user");
  if (!lastUserTurn) return normalized;
  const contextTokens = getQueryTokens(lastUserTurn.content).slice(0, 6);
  return contextTokens.length ? `${normalized} ${contextTokens.join(" ")}` : normalized;
};

/**
 * Prioritize repository files for indexing: always include all READMEs and Markdown docs,
 * followed by manifests, tests, and source files up to MAX_INDEXED_FILES.
 */
const selectFilesForIndexing = (entries) => {
  const eligible = (entries || []).filter(isEligibleFile);
  const rankEntry = (entry) => {
    const lower = entry.path.toLowerCase();
    if (isReadmeFile(lower)) return 0;
    if (/(^|\/)(package\.json|pyproject\.toml|cargo\.toml|go\.mod)$/i.test(lower)) return 1;
    if (isMarkdownDocFile(lower) || /\.txt$/i.test(lower)) return 2;
    if (/(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[^.]+$/i.test(lower)) return 3;
    return 4;
  };

  const sorted = [...eligible].sort((left, right) => {
    const rankDiff = rankEntry(left) - rankEntry(right);
    if (rankDiff !== 0) return rankDiff;
    const depthDiff = left.path.split("/").length - right.path.split("/").length;
    if (depthDiff !== 0) return depthDiff;
    return left.path.localeCompare(right.path);
  });

  const alwaysDocs = sorted.filter(
    (entry) => isReadmeFile(entry.path) || isMarkdownDocFile(entry.path)
  );
  const remaining = sorted
    .filter((entry) => !isReadmeFile(entry.path) && !isMarkdownDocFile(entry.path))
    .slice(0, MAX_INDEXED_FILES);

  return [...alwaysDocs, ...remaining];
};

/**
 * Build searchable RAG documents from MongoDB webhook events (with PR/issue snippets),
 * commits (with changed files), and branches.
 */
const buildActivityRagChunks = async (repositoryId) => {
  const [events, pushCommits, branchCommits, branches] = await Promise.all([
    Event.find({ repositoryId, status: { $ne: "failed" } })
      .sort({ occurredAt: -1, createdAt: -1 })
      .limit(40)
      .populate("actorId", "username")
      .lean(),
    Commit.find({ repositoryId })
      .sort({ committedAt: -1, createdAt: -1 })
      .limit(50)
      .lean(),
    BranchCommit.find({ repositoryId })
      .sort({ committedAt: -1 })
      .limit(50)
      .lean(),
    Branch.find({ repositoryId })
      .sort({ commitCount: -1, name: 1 })
      .limit(30)
      .lean(),
  ]);

  const chunks = [];

  if (events.length > 0) {
    const eventLines = events.map((evt) => {
      const when = (evt.occurredAt || evt.createdAt || new Date()).toISOString().slice(0, 16);
      const actor = evt.actorId?.username || "unknown";
      const snippet = evt.bodySnippet ? ` | details: ${evt.bodySnippet.replace(/\s+/g, " ").slice(0, 200)}` : "";
      const parts = [
        `[${when}] ${evt.eventType}`,
        evt.number ? `#${evt.number}` : "",
        evt.action ? `action=${evt.action}` : "",
        evt.branch ? `branch=${evt.branch}` : "",
        evt.title ? `title="${evt.title}"` : "",
        evt.state ? `state=${evt.state}` : "",
        evt.merged ? "merged=true" : "",
        evt.commitCount ? `commits=${evt.commitCount}` : "",
        `by ${actor}`,
      ].filter(Boolean);
      return `${parts.join(" | ")}${snippet}`;
    });
    chunks.push(
      ...chunkText(eventLines.join("\n"), {
        path: "mongodb/recent-events",
        sourceType: "event",
        maxChunks: 5,
      })
    );
  }

  const seenShas = new Set();
  const commitLines = [];
  for (const commit of [...pushCommits, ...branchCommits]) {
    if (!commit?.sha || seenShas.has(commit.sha)) continue;
    seenShas.add(commit.sha);
    const when = commit.committedAt ? new Date(commit.committedAt).toISOString().slice(0, 16) : "unknown-date";
    const author = commit.authorUsername || commit.authorName || "unknown";
    const message = (commit.message || "").split("\n")[0].slice(0, 180);
    const touched = [
      ...(commit.addedFiles || []).slice(0, 5).map((f) => `+${f}`),
      ...(commit.modifiedFiles || []).slice(0, 5).map((f) => `~${f}`),
      ...(commit.removedFiles || []).slice(0, 3).map((f) => `-${f}`),
    ];
    const branchLabel = commit.branchName ? ` (${commit.branchName})` : "";
    const filesLabel = touched.length ? ` | files: ${touched.join(", ")}` : "";
    commitLines.push(`[${when}] ${commit.sha.slice(0, 7)}${branchLabel} by ${author}: ${message}${filesLabel}`);
  }

  if (commitLines.length > 0) {
    chunks.push(
      ...chunkText(commitLines.join("\n"), {
        path: "mongodb/recent-commits",
        sourceType: "commit",
        maxChunks: 6,
      })
    );
  }

  if (branches.length > 0) {
    const branchLines = branches.map(
      (b) =>
        `branch=${b.name} | commits=${b.commitCount || 0} | contributors=${b.contributorCount || 0} | webhookEvents=${b.webhookEventCount || 0}${b.protected ? " | protected" : ""}`
    );
    chunks.push(
      ...chunkText(branchLines.join("\n"), {
        path: "mongodb/branches",
        sourceType: "branch",
        maxChunks: 3,
      })
    );
  }

  return chunks;
};

const countRepositoryRagChunks = async (repositoryId) => {
  if (pgvector.isPgVectorEnabled()) {
    return pgvector.countRagChunks(repositoryId);
  }
  return RagChunk.countDocuments({ repositoryId });
};

const deleteRepositoryRagChunks = async (repositoryId) => {
  await Promise.all([
    RagChunk.deleteMany({ repositoryId }),
    pgvector.isPgVectorEnabled()
      ? pgvector.deleteRagChunks({ repositoryId })
      : Promise.resolve(0),
  ]);
};

/**
 * Refresh only dynamic MongoDB activity chunks (events, commits, branches).
 */
const refreshActivityChunks = async (repositoryId, withEmbeddings = false) => {
  const activityChunks = await buildActivityRagChunks(repositoryId);
  const embeddings = withEmbeddings
    ? await generateEmbeddings(
        activityChunks.map((chunk) => `${chunk.path}\n${chunk.content}`),
        "passage"
      )
    : null;

  if (embeddings) {
    for (let i = 0; i < activityChunks.length; i += 1) {
      activityChunks[i].embedding = embeddings[i];
    }
  }

  if (pgvector.isPgVectorEnabled()) {
    await pgvector.deleteRagChunks({
      repositoryId,
      sourceTypes: ["event", "commit", "branch"],
    });
    if (activityChunks.length > 0) {
      await pgvector.upsertRagChunks({
        repositoryId,
        chunks: activityChunks,
      });
    }
    return { activityChunkCount: activityChunks.length, usedEmbeddings: Boolean(embeddings) };
  }

  await RagChunk.deleteMany({
    repositoryId,
    sourceType: { $in: ["event", "commit", "branch"] },
  });

  if (activityChunks.length > 0) {
    await RagChunk.insertMany(
      activityChunks.map((chunk) => ({
        ...chunk,
        repositoryId,
      }))
    );
  }

  return { activityChunkCount: activityChunks.length, usedEmbeddings: Boolean(embeddings) };
};

/**
 * Index repository files incrementally by Git blob SHA plus MongoDB activity into RagChunk documents.
 */
const indexRepositoryForRag = async ({
  repository,
  accessToken,
  force = false,
  forceFull = false,
  changedPaths = [],
  removedPaths = [],
}) => {
  if (!repository?._id) {
    const error = new Error("Repository is required for RAG indexing");
    error.statusCode = 400;
    throw error;
  }
  if (!repository.owner?.username || !repository.name || !repository.defaultBranch) {
    const error = new Error(
      "Repository metadata is incomplete. Refresh the connected repository from GitHub."
    );
    error.statusCode = 409;
    throw error;
  }
  if (repository.private && !accessToken) {
    const error = new Error(
      "Connect or reconnect GitHub to grant access to this private repository."
    );
    error.statusCode = 409;
    throw error;
  }

  let tree;
  try {
    tree = await getGithubRepositoryTree({
      accessToken,
      owner: repository.owner.username,
      repository: repository.name,
      ref: repository.defaultBranch,
    });
  } catch (error) {
    // Newly created or empty forks return 409 ("Git Repository is empty.") from GitHub Trees API.
    if (error?.response?.status === 409) {
      tree = { sha: "", tree: [] };
    } else {
      if (error && typeof error === "object") {
        error.repositoryProvider = "github";
        error.githubOperation = "tree";
      }
      throw error;
    }
  }

  const treeSha = tree?.sha || "";
  const selectedFiles = selectFilesForIndexing(tree?.tree || []);
  const selectedByPath = new Map(selectedFiles.map((file) => [file.path, file]));
  const changedSet = new Set(Array.isArray(changedPaths) ? changedPaths : []);
  const removedSet = new Set(Array.isArray(removedPaths) ? removedPaths : []);

  const usePgVector = pgvector.isPgVectorEnabled();
  const existingShaByPath = new Map();
  let existingFileCount = 0;

  if (usePgVector) {
    if (!forceFull) {
      const shaMap = await pgvector.getFileShasByRepo(repository._id);
      for (const [filePath, sha] of shaMap.entries()) {
        existingShaByPath.set(filePath, sha);
      }
      existingFileCount = shaMap.size;
    }
  } else {
    const existingFileChunks = forceFull
      ? []
      : await RagChunk.find({ repositoryId: repository._id, sourceType: "file" })
          .select("path fileSha")
          .lean();

    for (const chunk of existingFileChunks) {
      if (!existingShaByPath.has(chunk.path)) {
        existingShaByPath.set(chunk.path, chunk.fileSha || "");
      }
    }
    existingFileCount = existingFileChunks.length;
  }

  const filesToFetch = [];
  const pathsToDelete = new Set();

  for (const existingPath of existingShaByPath.keys()) {
    if (!selectedByPath.has(existingPath) || removedSet.has(existingPath)) {
      pathsToDelete.add(existingPath);
    }
  }

  for (const file of selectedFiles) {
    const prevSha = existingShaByPath.get(file.path);
    const shaChanged = !prevSha || !file.sha || prevSha !== file.sha;
    const hintedChanged = changedSet.has(file.path);
    if (forceFull || (force && !prevSha) || shaChanged || hintedChanged) {
      filesToFetch.push(file);
      if (prevSha) {
        pathsToDelete.add(file.path);
      }
    }
  }

  const newFileChunks = [];
  for (const file of filesToFetch) {
    let rawContent;
    try {
      rawContent = await getGithubFileContent({
        accessToken,
        owner: repository.owner.username,
        repository: repository.name,
        path: file.path,
        ref: repository.defaultBranch,
      });
    } catch (error) {
      if (error && typeof error === "object") {
        error.repositoryProvider = "github";
        error.githubOperation = "file";
        error.githubPath = file.path;
      }
      throw error;
    }

    newFileChunks.push(
      ...chunkText(rawContent, {
        path: file.path,
        sourceType: "file",
        fileSha: file.sha,
        maxChunks:
          isReadmeFile(file.path) || isMarkdownDocFile(file.path)
            ? MAX_DOC_CHUNKS_PER_FILE
            : MAX_CHUNKS_PER_FILE,
      })
    );
  }

  const activityChunks = await buildActivityRagChunks(repository._id);
  const chunksToInsert = [...newFileChunks, ...activityChunks];
  const embeddings = await generateEmbeddings(
    chunksToInsert.map((chunk) => `${chunk.path}\n${chunk.content}`),
    "passage"
  );

  if (embeddings) {
    for (let i = 0; i < chunksToInsert.length; i += 1) {
      chunksToInsert[i].embedding = embeddings[i];
    }
  }

  if (usePgVector) {
    if (forceFull) {
      await pgvector.deleteRagChunks({ repositoryId: repository._id });
    } else {
      if (pathsToDelete.size > 0) {
        await pgvector.deleteRagChunks({
          repositoryId: repository._id,
          sourceType: "file",
          paths: [...pathsToDelete],
        });
      }
      await pgvector.deleteRagChunks({
        repositoryId: repository._id,
        sourceTypes: ["event", "commit", "branch"],
      });
    }

    if (chunksToInsert.length > 0) {
      await pgvector.upsertRagChunks({
        repositoryId: repository._id,
        chunks: chunksToInsert,
      });
    }
  } else {
    if (forceFull) {
      await RagChunk.deleteMany({ repositoryId: repository._id });
    } else {
      if (pathsToDelete.size > 0) {
        await RagChunk.deleteMany({
          repositoryId: repository._id,
          sourceType: "file",
          path: { $in: [...pathsToDelete] },
        });
      }
      await RagChunk.deleteMany({
        repositoryId: repository._id,
        sourceType: { $in: ["event", "commit", "branch"] },
      });
    }

    if (chunksToInsert.length > 0) {
      await RagChunk.insertMany(
        chunksToInsert.map((chunk) => ({
          ...chunk,
          repositoryId: repository._id,
        }))
      );
    }
  }

  const [totalChunks, fileChunkCount] = usePgVector
    ? await Promise.all([
        pgvector.countRagChunks(repository._id),
        pgvector.countRagChunks(repository._id, "file"),
      ])
    : await Promise.all([
        RagChunk.countDocuments({ repositoryId: repository._id }),
        RagChunk.countDocuments({ repositoryId: repository._id, sourceType: "file" }),
      ]);
  const indexedAt = new Date();
  await Repository.updateOne(
    { _id: repository._id },
    {
      $set: {
        ragIndexedAt: indexedAt,
        ragTreeSha: treeSha,
        ragChunkCount: totalChunks,
        ragIndexVersion: CURRENT_RAG_INDEX_VERSION,
        ragSyncStatus: "completed",
        ragSyncError: "",
      },
    }
  );

  return {
    repositoryId: String(repository._id),
    chunkCount: totalChunks,
    fileChunkCount,
    activityChunkCount: activityChunks.length,
    updatedFilesCount: filesToFetch.length,
    reusedFiles: filesToFetch.length === 0 && existingFileCount > 0,
    usedEmbeddings: Boolean(embeddings),
    ragTreeSha: treeSha,
    ragIndexedAt: indexedAt,
  };
};

/**
 * Stage 2 reranker: optionally calls NVIDIA NIM rerank API if configured,
 * and applies multi-signal local phrase/coverage/source-relevance reranking.
 */
const rerankChunks = async ({ question, candidates, topK = TOP_K_CHUNKS }) => {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { chunks: [], usedReranker: false };
  }

  const config = getNvidiaConfig();
  let usedReranker = false;
  let reranked = candidates;

  if (config.apiKey && config.rerankUrl) {
    try {
      const response = await axios.post(
        config.rerankUrl,
        {
          model: config.rerankModel,
          query: { text: question },
          passages: candidates.map((item) => ({
            text: `${item.path}\n${item.content.slice(0, 1200)}`,
          })),
        },
        {
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          timeout: 10_000,
        }
      );

      const rankings = response.data?.rankings;
      if (Array.isArray(rankings) && rankings.length > 0) {
        usedReranker = true;
        reranked = rankings
          .map((entry) => {
            const candidate = candidates[entry.index];
            if (!candidate) return null;
            return {
              ...candidate,
              score: Number((Number(entry.logit) || candidate.score).toFixed(4)),
            };
          })
          .filter(Boolean);
      }
    } catch {
      usedReranker = false;
    }
  }

  if (!usedReranker) {
    const queryLower = String(question || "").toLowerCase().trim();
    const queryTokens = getQueryTokens(question);
    const asksActivity =
      /\b(commit|commits|pr|pull\s*request|issue|webhook|event|events|recent|latest|today|yesterday|branch|branches|contributor)\b/i.test(
        queryLower
      );
    const asksCode =
      /\b(code|file|function|route|endpoint|controller|model|service|middleware|component|setup|install|test|readme|package\.json|how\s+does|how\s+.*works?|auth|authentication|login|oauth|architecture|overview|explain)\b/i.test(
        queryLower
      );
    const asksDocs =
      /\b(readme|docs?|documentation|setup|install|overview|architecture|auth|authentication|login|oauth|how\s+(?:does|do|is|are|to)|explain|what\s+is)\b/i.test(
        queryLower
      );

    reranked = candidates
      .map((item) => {
        const textLower = (item.content || "").toLowerCase();
        const pathLower = (item.path || "").toLowerCase();
        let boost = 0;

        // Exact multi-word phrase match boost.
        if (queryLower.length >= 6 && textLower.includes(queryLower)) {
          boost += 0.35;
        }
        // Token coverage ratio across unique query tokens.
        if (queryTokens.length > 0) {
          const hits = queryTokens.filter(
            (token) => textLower.includes(token) || pathLower.includes(token)
          ).length;
          boost += (hits / queryTokens.length) * 0.25;
        }
        // Source-type intent alignment boost.
        if (asksActivity && item.sourceType !== "file") boost += 0.15;
        if (asksCode && item.sourceType === "file") boost += 0.15;
        if (asksDocs && item.sourceType === "file") {
          if (isReadmeFile(item.path)) boost += 0.22;
          else if (isMarkdownDocFile(item.path)) boost += 0.14;
        }

        return {
          ...item,
          score: Number((item.score + boost).toFixed(4)),
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  // Pack final chunks within MAX_RAG_CONTEXT_TOKENS budget, with a per-file cap so one
  // large file cannot crowd out the other relevant files. The cap relaxes when few
  // distinct files are available: max(2, ceil(topK / distinctFiles)) keeps at least two
  // slots per file when there are few of them, and never below two otherwise.
  const distinctFiles = new Set(reranked.map((item) => item.path)).size;
  const perFileCap = Math.max(2, Math.ceil(topK / Math.max(distinctFiles, 1)));
  const selected = [];
  const usedPerPath = new Map();
  let totalTokens = 0;
  for (const item of reranked) {
    if (selected.length >= topK) break;
    const pathCount = usedPerPath.get(item.path) || 0;
    if (pathCount >= perFileCap) {
      continue;
    }
    const itemTokens = estimateTokens(item.content);
    if (totalTokens + itemTokens > MAX_RAG_CONTEXT_TOKENS && selected.length > 0) {
      continue;
    }
    selected.push({
      sourceType: item.sourceType,
      path: item.path,
      startLine: item.startLine || null,
      endLine: item.endLine || null,
      score: item.score,
      snippet: item.content.slice(0, 360),
      content: item.content,
    });
    usedPerPath.set(item.path, pathCount + 1);
    totalTokens += itemTokens;
  }

  return { chunks: selected, usedReranker };
};

/**
 * Score and retrieve top relevant RAG chunks using Stage 1 hybrid search + Stage 2 reranking.
 *
 * Hybrid fusion uses Reciprocal Rank Fusion instead of a linear blend: the vector
 * similarity and the lexical score live on different scales, so a weighted sum lets one
 * signal dominate wherever its values are larger. RRF ranks each signal separately and
 * combines the ranks (1 / (RRF_K + rank)), the same way fuseHybridRanks() in
 * pgvector.service.js does, so the in-process and pgvector paths agree.
 */
const rankChunksForQuestion = ({ chunks, queryTokens, queryEmbedding, topK = TOP_K_CHUNKS }) => {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];

  const withSignals = chunks.map((chunk) => {
    const lexical = scoreLexicalChunk(queryTokens, chunk);
    const vectorScore =
      queryEmbedding && Array.isArray(chunk.embedding) && chunk.embedding.length > 0
        ? Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding))
        : null;
    return { chunk, lexical, vectorScore };
  });

  // Rank each signal separately (1-based), mirroring fuseHybridRanks' index + 1.
  const byVector = [...withSignals].sort((a, b) => (b.vectorScore ?? -1) - (a.vectorScore ?? -1));
  const byLexical = [...withSignals].sort((a, b) => b.lexical - a.lexical);
  const vectorRank = new Map(byVector.map((entry, index) => [entry, index + 1]));
  const lexicalRank = new Map(byLexical.map((entry, index) => [entry, index + 1]));

  const scored = withSignals.map((entry) => {
    let rrfScore = 1 / (RRF_K + lexicalRank.get(entry));
    if (entry.vectorScore !== null) {
      rrfScore += 1 / (RRF_K + vectorRank.get(entry));
    }
    const chunk = entry.chunk;
    return {
      sourceType: chunk.sourceType,
      path: chunk.path,
      startLine: chunk.startLine || null,
      endLine: chunk.endLine || null,
      score: Number(rrfScore.toFixed(4)),
      snippet: (chunk.content || "").slice(0, 360),
      content: chunk.content,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected = [];
  let totalTokens = 0;
  for (const item of scored) {
    if (selected.length >= topK) break;
    const itemTokens = estimateTokens(item.content);
    if (totalTokens + itemTokens > MAX_RAG_CONTEXT_TOKENS && selected.length > 0) {
      continue;
    }
    selected.push(item);
    totalTokens += itemTokens;
  }

  return selected;
};

/**
 * Optional MongoDB Atlas $vectorSearch query when MONGODB_VECTOR_SEARCH_ENABLED=true.
 */
const tryAtlasVectorSearch = async ({ repositoryId, queryEmbedding, limit = CANDIDATE_K }) => {
  if (
    process.env.MONGODB_VECTOR_SEARCH_ENABLED !== "true" ||
    !Array.isArray(queryEmbedding) ||
    queryEmbedding.length === 0
  ) {
    return null;
  }

  try {
    const results = await RagChunk.aggregate([
      {
        $vectorSearch: {
          index: process.env.MONGODB_VECTOR_INDEX_NAME || "rag_vector_index",
          path: "embedding",
          queryVector: queryEmbedding,
          numCandidates: limit * 4,
          limit,
          filter: { repositoryId },
        },
      },
      {
        $project: {
          sourceType: 1,
          path: 1,
          startLine: 1,
          endLine: 1,
          content: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);
    return Array.isArray(results) && results.length > 0 ? results : null;
  } catch {
    return null;
  }
};

const shouldRefreshPgActivityChunks = async (repositoryId) => {
  const lastPgActivityAt = await pgvector.getLatestActivityUpdatedAt(repositoryId);
  if (!lastPgActivityAt) return true;

  const [latestEvent, latestCommit] = await Promise.all([
    Event.findOne({ repositoryId, status: { $ne: "failed" } })
      .sort({ createdAt: -1 })
      .select("createdAt")
      .lean(),
    Commit.findOne({ repositoryId })
      .sort({ createdAt: -1 })
      .select("createdAt")
      .lean(),
  ]);

  const latestEventAt = latestEvent?.createdAt ? new Date(latestEvent.createdAt) : null;
  const latestCommitAt = latestCommit?.createdAt ? new Date(latestCommit.createdAt) : null;
  return Boolean(
    (latestEventAt && latestEventAt > lastPgActivityAt) ||
      (latestCommitAt && latestCommitAt > lastPgActivityAt)
  );
};

const getRecentFeedbackTrainingMemories = async ({
  userId,
  repositoryId = null,
  limit = 4,
}) => {
  if (!userId || mongoose.connection.readyState !== 1) return [];

  try {
    const query = {
      userId,
      "messages.feedback": { $in: ["up", "down"] },
      ...(repositoryId
        ? { $or: [{ repositoryId }, { repositoryId: null }] }
        : {}),
    };
    const sessions = await ChatSession.find(query)
      .sort({ lastMessageAt: -1 })
      .limit(8)
      .select("repositoryId messages")
      .lean();

    const corrections = [];
    const positives = [];

    for (const session of sessions) {
      const msgs = Array.isArray(session.messages) ? session.messages : [];
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        const msg = msgs[i];
        if (msg?.role !== "assistant" || !msg.feedback) continue;
        const prevUser = i > 0 && msgs[i - 1]?.role === "user" ? msgs[i - 1] : null;
        const id = `mem:msg:${String(msg._id)}`;

        if (msg.feedback === "down" && (msg.feedbackReport || msg.feedbackReason)) {
          const parts = [
            prevUser?.content ? `Question: ${prevUser.content.slice(0, 220)}` : "",
            msg.feedbackReason ? `Issue: ${msg.feedbackReason}` : "",
            msg.feedbackReport ? `Correction: ${msg.feedbackReport}` : "",
            msg.content ? `Previous answer snippet: ${msg.content.slice(0, 200)}` : "",
          ].filter(Boolean);
          corrections.push({
            id,
            memoryType: "feedback_correction",
            content: parts.join("\n"),
          });
        } else if (msg.feedback === "up" && msg.content) {
          const parts = [
            prevUser?.content ? `Question: ${prevUser.content.slice(0, 220)}` : "",
            `Verified answer: ${msg.content.slice(0, 320)}`,
          ].filter(Boolean);
          positives.push({
            id,
            memoryType: "feedback_up",
            content: parts.join("\n"),
          });
        }
      }
    }

    return [...corrections, ...positives].slice(0, limit);
  } catch {
    return [];
  }
};

const mergeUserMemories = (pgMemories = [], mongoMemories = [], limit = 4) => {
  const seen = new Set();
  const merged = [];
  const ordered = [
    ...pgMemories.filter((m) => m.memoryType === "feedback_correction"),
    ...mongoMemories.filter((m) => m.memoryType === "feedback_correction"),
    ...pgMemories.filter((m) => m.memoryType !== "feedback_correction"),
    ...mongoMemories.filter((m) => m.memoryType !== "feedback_correction"),
  ];

  for (const item of ordered) {
    if (!item?.content) continue;
    const key = item.id || item.content.slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= limit) break;
  }

  return merged;
};

/**
 * Retrieve relevant RAG chunks for a repository question, indexing automatically if needed.
 */
const retrieveRagContext = async ({
  repository,
  accessToken,
  question,
  history = [],
  userId = null,
  topK = TOP_K_CHUNKS,
}) => {
  const usePgVector = pgvector.isPgVectorEnabled();
  const existingCount = await countRepositoryRagChunks(repository._id);
  let indexMeta = null;

  const needsFullUpgrade =
    Boolean(repository.ragIndexedAt) &&
    Number(repository.ragIndexVersion || 1) < CURRENT_RAG_INDEX_VERSION;

  if (existingCount === 0 || needsFullUpgrade) {
    indexMeta = await indexRepositoryForRag({
      repository,
      accessToken,
      force: false,
      forceFull: needsFullUpgrade,
    });
  } else if (usePgVector) {
    const needsRefresh = await shouldRefreshPgActivityChunks(repository._id);
    if (needsRefresh) {
      const hasEmbeddings = await pgvector.hasPgEmbeddings(repository._id);
      await refreshActivityChunks(repository._id, hasEmbeddings);
    }
  } else {
    const hasEmbeddings = Boolean(
      await RagChunk.exists({
        repositoryId: repository._id,
        embedding: { $exists: true, $ne: [] },
      })
    );
    await refreshActivityChunks(repository._id, hasEmbeddings);
  }

  const effectiveQuery = await rewriteSearchQuery({ question, history });
  const queryTokens = getQueryTokens(effectiveQuery);

  const hasStoredEmbeddings = usePgVector
    ? await pgvector.hasPgEmbeddings(repository._id)
    : Boolean(
        await RagChunk.exists({
          repositoryId: repository._id,
          embedding: { $exists: true, $ne: [] },
        })
      );
  const queryEmbeddings = hasStoredEmbeddings
    ? await generateEmbeddings([effectiveQuery], "query")
    : null;
  const queryEmbedding = queryEmbeddings ? queryEmbeddings[0] : null;

  let candidates = usePgVector
    ? await pgvector.searchRagChunksHybrid({
        repositoryId: repository._id,
        queryEmbedding,
        queryText: effectiveQuery,
        limit: CANDIDATE_K,
      })
    : await tryAtlasVectorSearch({
        repositoryId: repository._id,
        queryEmbedding,
        limit: CANDIDATE_K,
      });

  let totalIndexedCount = existingCount;
  if (usePgVector) {
    totalIndexedCount = await pgvector.countRagChunks(repository._id);
    if (!Array.isArray(candidates)) {
      candidates = [];
    }
  } else if (!candidates) {
    const allChunks = await RagChunk.find({ repositoryId: repository._id }).lean();
    totalIndexedCount = allChunks.length;
    candidates = rankChunksForQuestion({
      chunks: allChunks,
      queryTokens,
      queryEmbedding,
      topK: CANDIDATE_K,
    });
  } else {
    totalIndexedCount = await RagChunk.countDocuments({ repositoryId: repository._id });
    candidates = candidates.map((item) => ({
      sourceType: item.sourceType,
      path: item.path,
      startLine: item.startLine || null,
      endLine: item.endLine || null,
      score: Number((item.score || 0).toFixed(4)),
      snippet: (item.content || "").slice(0, 360),
      content: item.content,
    }));
  }

  const { chunks: rerankedChunks, usedReranker } = await rerankChunks({
    question: effectiveQuery,
    candidates,
    topK,
  });

  let pgMemories = [];
  if (usePgVector && userId && queryEmbedding) {
    try {
      pgMemories = await pgvector.searchUserMemories({
        userId,
        repositoryId: repository._id,
        queryEmbedding,
        limit: 3,
      });
    } catch {
      pgMemories = [];
    }
  }

  const mongoMemories = await getRecentFeedbackTrainingMemories({
    userId,
    repositoryId: repository._id,
    limit: 4,
  });
  const userMemories = mergeUserMemories(pgMemories, mongoMemories, 4);

  return {
    chunks: rerankedChunks,
    userMemories,
    indexedChunkCount: totalIndexedCount,
    usedEmbeddings: Boolean(queryEmbedding),
    usedReranker,
    rewrittenQuery: effectiveQuery !== question ? effectiveQuery : null,
    indexMeta,
  };
};

module.exports = {
  chunkText,
  estimateTokens,
  tokenize,
  cosineSimilarity,
  scoreLexicalChunk,
  rankChunksForQuestion,
  rerankChunks,
  rewriteSearchQuery,
  selectFilesForIndexing,
  generateEmbeddings,
  buildActivityRagChunks,
  countRepositoryRagChunks,
  deleteRepositoryRagChunks,
  refreshActivityChunks,
  getRecentFeedbackTrainingMemories,
  indexRepositoryForRag,
  retrieveRagContext,
};
