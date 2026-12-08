const test = require("node:test");
const assert = require("node:assert/strict");
const pgvector = require("../src/services/pgvector.service");

test("isPgVectorEnabled reflects PGVECTOR_DATABASE_URL configuration", () => {
  const prev = process.env.PGVECTOR_DATABASE_URL;
  const prevAlt = process.env.POSTGRES_URL;
  delete process.env.PGVECTOR_DATABASE_URL;
  delete process.env.POSTGRES_URL;

  try {
    assert.equal(pgvector.isPgVectorEnabled(), false);

    process.env.PGVECTOR_DATABASE_URL = "replace_with_postgres_url";
    assert.equal(pgvector.isPgVectorEnabled(), false);

    process.env.PGVECTOR_DATABASE_URL = "postgresql://user:pass@ep-demo.neon.tech/neondb?sslmode=require";
    assert.equal(pgvector.isPgVectorEnabled(), true);
  } finally {
    if (prev === undefined) delete process.env.PGVECTOR_DATABASE_URL;
    else process.env.PGVECTOR_DATABASE_URL = prev;
    if (prevAlt === undefined) delete process.env.POSTGRES_URL;
    else process.env.POSTGRES_URL = prevAlt;
  }
});

test("buildChunkId and formatVectorLiteral produce deterministic pgvector inputs", () => {
  assert.equal(
    pgvector.buildChunkId({
      repositoryId: "repo123",
      sourceType: "file",
      path: "src/app.js",
      chunkIndex: 2,
    }),
    "repo123:file:src/app.js:2"
  );

  assert.equal(pgvector.formatVectorLiteral([0.1, 0.2, 0.3], 3), "[0.1,0.2,0.3]");
  assert.equal(pgvector.formatVectorLiteral([0.1, 0.2], 3), null);
  assert.equal(pgvector.formatVectorLiteral(null, 3), null);
});

test("buildOrTsQuery sanitizes tokens and joins with OR operator", () => {
  const tsQuery = pgvector.buildOrTsQuery("How does webhook signature verification work?");
  assert.match(tsQuery, /webhook/);
  assert.match(tsQuery, /signature/);
  assert.match(tsQuery, /\|/);
  assert.equal(pgvector.buildOrTsQuery("???"), "");
});

test("stripNullBytes removes 0x00 bytes so PostgreSQL UTF-8 inserts never fail", () => {
  assert.equal(pgvector.stripNullBytes("hello\0world\x00!"), "helloworld!");
  assert.equal(
    pgvector.buildChunkId({
      repositoryId: "repo1",
      sourceType: "file",
      path: "bin\0/file.txt",
      chunkIndex: 0,
    }),
    "repo1:file:bin/file.txt:0"
  );
});

test("fuseHybridRanks combines vector and lexical results via Reciprocal Rank Fusion", () => {
  const vectorRows = [
    {
      id: "repo:file:a.js:0",
      source_type: "file",
      path: "a.js",
      start_line: 1,
      end_line: 20,
      content: "handles auth tokens",
      vector_score: 0.85,
    },
    {
      id: "repo:file:b.js:0",
      source_type: "file",
      path: "b.js",
      start_line: 1,
      end_line: 15,
      content: "shared webhook and auth verification",
      vector_score: 0.72,
    },
  ];
  const lexicalRows = [
    {
      id: "repo:file:b.js:0",
      source_type: "file",
      path: "b.js",
      start_line: 1,
      end_line: 15,
      content: "shared webhook and auth verification",
      text_score: 0.9,
    },
    {
      id: "repo:file:c.js:0",
      source_type: "file",
      path: "c.js",
      start_line: 1,
      end_line: 10,
      content: "unrelated helper",
      text_score: 0.4,
    },
  ];

  const fused = pgvector.fuseHybridRanks({ vectorRows, lexicalRows, limit: 3 });
  assert.equal(fused.length, 3);
  // b.js appears in both rankings, so its combined RRF score must outrank single-list entries.
  assert.equal(fused[0].path, "b.js");
  assert.ok(fused[0].score > fused[1].score);
});
