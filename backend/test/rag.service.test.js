const test = require("node:test");
const assert = require("node:assert/strict");
const {
  chunkText,
  cosineSimilarity,
  rankChunksForQuestion,
  rerankChunks,
  rewriteSearchQuery,
  selectFilesForIndexing,
  tokenize,
} = require("../src/services/rag.service");

test("chunks text along line boundaries with overlap and redacts secrets", () => {
  const lines = Array.from(
    { length: 40 },
    (_, i) => `Line ${i + 1}: const value_${i} = "sample repository code line";`
  );
  lines[2] = 'const NVIDIA_API_KEY = "sk-abcdefghijklmnopqrstuvwxyz012345";';

  const chunks = chunkText(lines.join("\n"), {
    path: "src/sample.js",
    sourceType: "file",
    chunkSize: 400,
    overlap: 80,
  });

  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].startLine, 1);
  assert.ok(chunks[0].endLine > 1);
  assert.equal(chunks[0].sourceType, "file");
  assert.doesNotMatch(chunks[0].content, /sk-abcdefghijklmnopqrstuvwxyz/);
  assert.match(chunks[0].content, /\[REDACTED\]/);
  assert.ok(chunks[1].startLine <= chunks[0].endLine);
});

test("ranks chunks using hybrid vector similarity and lexical keyword match", () => {
  const chunks = [
    {
      sourceType: "file",
      path: "src/auth.middleware.js",
      startLine: 1,
      endLine: 20,
      content: "Verifies JWT bearer tokens from Authorization header.",
      embedding: [0.9, 0.1, 0.0],
    },
    {
      sourceType: "commit",
      path: "mongodb/recent-commits",
      startLine: 1,
      endLine: 5,
      content: "[2026-12-07] abc1234 by alice: fix styling on navbar",
      embedding: [0.0, 0.9, 0.1],
    },
  ];

  const ranked = rankChunksForQuestion({
    chunks,
    queryTokens: ["jwt", "auth", "token"],
    queryEmbedding: [0.95, 0.05, 0.0],
    topK: 2,
  });

  assert.equal(ranked[0].path, "src/auth.middleware.js");
  assert.ok(ranked[0].score > ranked[1].score);
});

test("RRF fusion lets a strong lexical match beat a scale-dominant vector match", () => {
  const chunks = [
    {
      sourceType: "file",
      path: "src/vector-only.js",
      startLine: 1,
      endLine: 5,
      content: "Unrelated utility code.",
      embedding: [1.0, 0.0, 0.0],
    },
    {
      sourceType: "file",
      path: "src/lexical-strong.js",
      startLine: 1,
      endLine: 5,
      content: "jwt auth token verification middleware.",
      embedding: [0.3, 0.954, 0.0],
    },
    {
      sourceType: "file",
      path: "src/partial-match.js",
      startLine: 1,
      endLine: 5,
      content: "jwt auth helper.",
      embedding: [0.1, 0.995, 0.0],
    },
    {
      sourceType: "file",
      path: "src/irrelevant.js",
      startLine: 1,
      endLine: 5,
      content: "Something else entirely.",
      embedding: [0.0, 0.0, 0.0],
    },
  ];

  // Vector rank 1 goes to vector-only.js (cos 1.0), lexical rank 1 to lexical-strong.js.
  // The old linear blend (0.65*vector + 0.35*lexicalNorm) let the vector-only chunk win
  // (0.65 vs 0.545); RRF ranks each signal separately and fuses the ranks, so the chunk
  // that is near-best on BOTH signals (1/61 + 1/62) beats the best-on-one (1/61 + 1/63).
  const ranked = rankChunksForQuestion({
    chunks,
    queryTokens: ["jwt", "auth", "token"],
    queryEmbedding: [1.0, 0.0, 0.0],
    topK: 4,
  });

  assert.equal(ranked[0].path, "src/lexical-strong.js");
  assert.equal(ranked[0].score, Number((1 / 61 + 1 / 62).toFixed(4)));
  assert.equal(ranked[1].path, "src/vector-only.js");
});

test("RRF falls back to lexical ranks when no embeddings are available", () => {
  const chunks = [
    {
      sourceType: "file",
      path: "src/a.js",
      startLine: 1,
      endLine: 5,
      content: "plain content",
    },
    {
      sourceType: "file",
      path: "src/b.js",
      startLine: 1,
      endLine: 5,
      content: "jwt auth token content",
    },
  ];

  const ranked = rankChunksForQuestion({
    chunks,
    queryTokens: ["jwt", "auth", "token"],
    queryEmbedding: null,
    topK: 2,
  });

  assert.equal(ranked[0].path, "src/b.js");
  assert.equal(ranked[0].score, Number((1 / 61).toFixed(4)));
  assert.equal(ranked[1].score, Number((1 / 62).toFixed(4)));
});

test("computes cosine similarity safely", () => {
  assert.equal(Math.round(cosineSimilarity([1, 0], [1, 0]) * 1000), 1000);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([], [1, 0]), 0);
});

test("prioritizes README, manifests, and tests when selecting files to index", () => {
  const entries = [
    { type: "blob", path: "src/z-helper.js", size: 100 },
    { type: "blob", path: "README.md", size: 100 },
    { type: "blob", path: ".env", size: 50 },
    { type: "blob", path: "package.json", size: 100 },
    { type: "blob", path: "test/app.test.js", size: 100 },
  ];

  const selected = selectFilesForIndexing(entries);
  assert.deepEqual(
    selected.map((f) => f.path),
    ["README.md", "package.json", "test/app.test.js", "src/z-helper.js"]
  );
});

test("chunks code cleanly at function boundaries when approaching chunkSize", () => {
  const code = [
    "const alpha = () => {",
    "  // " + "a".repeat(120),
    "  return 1;",
    "};",
    "",
    "export function verifySignature(req) {",
    "  // " + "b".repeat(120),
    "  return true;",
    "}",
  ].join("\n");

  const chunks = chunkText(code, {
    path: "src/webhook.js",
    sourceType: "file",
    chunkSize: 180,
    overlap: 20,
  });

  assert.ok(chunks.length >= 2);
  assert.match(chunks[1].content, /^export function verifySignature/);
});

test("rerankChunks boosts exact phrase and activity-aligned sources within token budget", async () => {
  const candidates = [
    {
      sourceType: "file",
      path: "src/ui.js",
      startLine: 1,
      endLine: 10,
      score: 0.5,
      content: "Renders dashboard cards.",
    },
    {
      sourceType: "commit",
      path: "mongodb/recent-commits",
      startLine: 1,
      endLine: 8,
      score: 0.45,
      content: "[2026-12-08] a1b2c3d by dev: fix webhook signature verification bug",
    },
  ];

  const { chunks, usedReranker } = await rerankChunks({
    question: "recent commits webhook signature",
    candidates,
    topK: 2,
  });

  assert.equal(usedReranker, false);
  assert.equal(chunks[0].path, "mongodb/recent-commits");
  assert.ok(chunks[0].snippet.includes("webhook signature"));
});

test("rerankChunks caps chunks per file so one file cannot crowd out the others", async () => {
  // Eight candidates: six from one dominant file (all higher-scored than the rest), two
  // from a second file. With 2 distinct files and topK=8 the per-file cap is 4, so the
  // dominant file keeps 4 slots and the other file's chunks still get in.
  const dominant = Array.from({ length: 6 }, (_, i) => ({
    sourceType: "file",
    path: "src/big-module.js",
    startLine: i * 10 + 1,
    endLine: i * 10 + 10,
    score: 0.9 - i * 0.01,
    content: `Chunk ${i} of the big module about authentication middleware handling tokens and sessions.`,
  }));
  const other = [
    {
      sourceType: "file",
      path: "src/small-helper.js",
      startLine: 1,
      endLine: 10,
      score: 0.4,
      content: "Small helper for authentication tokens.",
    },
    {
      sourceType: "file",
      path: "src/small-helper.js",
      startLine: 11,
      endLine: 20,
      score: 0.39,
      content: "Second small helper chunk for authentication sessions.",
    },
  ];

  const { chunks } = await rerankChunks({
    question: "authentication tokens",
    candidates: [...dominant, ...other],
    topK: 8,
  });

  const fromDominant = chunks.filter((c) => c.path === "src/big-module.js").length;
  const fromOther = chunks.filter((c) => c.path === "src/small-helper.js").length;
  assert.equal(fromDominant, 4);
  assert.equal(fromOther, 2);
  assert.equal(chunks.length, 6);
});

test("rerankChunks relaxes the per-file cap when a single file supplies everything", async () => {
  const oneFile = Array.from({ length: 6 }, (_, i) => ({
    sourceType: "file",
    path: "src/only-module.js",
    startLine: i * 10 + 1,
    endLine: i * 10 + 10,
    score: 0.9 - i * 0.01,
    content: `Chunk ${i} of the only module about authentication middleware.`,
  }));

  const { chunks } = await rerankChunks({
    question: "authentication",
    candidates: oneFile,
    topK: 8,
  });

  assert.equal(chunks.length, 6);
  assert.equal(chunks.filter((c) => c.path === "src/only-module.js").length, 6);
});

test("rewriteSearchQuery augments short follow-ups from conversation history when offline", async () => {
  const prevKey = process.env.NVIDIA_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  try {
    const rewritten = await rewriteSearchQuery({
      question: "How does it verify that?",
      history: [
        { role: "user", content: "Explain GitHub webhook signature verification" },
        { role: "assistant", content: "It checks X-Hub-Signature-256." },
      ],
    });
    assert.match(rewritten, /webhook/i);
    assert.match(rewritten, /signature/i);
  } finally {
    if (prevKey !== undefined) process.env.NVIDIA_API_KEY = prevKey;
  }
});

test("RAG retrieval evaluation achieves 100% top-2 recall across golden repository queries", async () => {
  const corpus = [
    {
      sourceType: "file",
      path: "backend/src/middleware/auth.middleware.js",
      startLine: 1,
      endLine: 25,
      content: "Verifies JWT Bearer token using JWT_SECRET_KEY and sets req.user.",
    },
    {
      sourceType: "file",
      path: "backend/src/controllers/webhook.controller.js",
      startLine: 1,
      endLine: 40,
      content: "Verifies x-hub-signature-256 HMAC SHA-256 over rawBody with GITHUB_WEBHOOK_SECRET.",
    },
    {
      sourceType: "file",
      path: "backend/src/services/branchAnalytics.service.js",
      startLine: 1,
      endLine: 50,
      content: "Paginates GitHub repository branches and stores BranchCommit records.",
    },
    {
      sourceType: "commit",
      path: "mongodb/recent-commits",
      startLine: 1,
      endLine: 10,
      content: "[2026-12-08] 7f3a2b1 by ragul: feat: add SSE streaming to AI chat",
    },
  ];

  const goldenCases = [
    { query: "How is JWT authentication verified?", expectedPath: "backend/src/middleware/auth.middleware.js" },
    { query: "How does webhook signature verification work?", expectedPath: "backend/src/controllers/webhook.controller.js" },
    { query: "How are branch commits synced from GitHub?", expectedPath: "backend/src/services/branchAnalytics.service.js" },
    { query: "What happened in the latest commit about streaming?", expectedPath: "mongodb/recent-commits" },
  ];

  const { getQueryTokens } = require("../src/services/repository-context.service");
  let hits = 0;
  for (const item of goldenCases) {
    const candidates = rankChunksForQuestion({
      chunks: corpus,
      queryTokens: getQueryTokens(item.query),
      queryEmbedding: null,
      topK: 4,
    });
    const { chunks } = await rerankChunks({
      question: item.query,
      candidates,
      topK: 2,
    });
    if (chunks.some((chunk) => chunk.path === item.expectedPath)) {
      hits += 1;
    }
  }

  assert.equal(hits, goldenCases.length);
});

test("selectFilesForIndexing always keeps all README and Markdown docs even past MAX_INDEXED_FILES", () => {
  const manySourceFiles = Array.from({ length: 140 }, (_, i) => ({
    type: "blob",
    path: `src/module_${i}.js`,
    size: 500,
  }));
  const entries = [
    ...manySourceFiles,
    { type: "blob", path: "README.md", size: 250_000 },
    { type: "blob", path: "packages/auth/README.md", size: 120_000 },
    { type: "blob", path: "docs/auth.md", size: 150_000 },
  ];

  const selected = selectFilesForIndexing(entries);
  const paths = selected.map((file) => file.path);
  assert.ok(paths.includes("README.md"));
  assert.ok(paths.includes("packages/auth/README.md"));
  assert.ok(paths.includes("docs/auth.md"));
});

test("rerankChunks boosts README documentation for how/auth questions", async () => {
  const candidates = [
    {
      sourceType: "file",
      path: "src/routes/index.js",
      startLine: 1,
      endLine: 10,
      score: 0.52,
      content: "Registers auth middleware and routes.",
    },
    {
      sourceType: "file",
      path: "README.md",
      startLine: 1,
      endLine: 25,
      score: 0.48,
      content: "Authentication works using JWT bearer tokens and GitHub OAuth.",
    },
  ];

  const { chunks } = await rerankChunks({
    question: "How does auth work?",
    candidates,
    topK: 2,
  });

  assert.equal(chunks[0].path, "README.md");
});

test("tokenize emits both the original identifier and camelCase sub-tokens", () => {
  const tokens = tokenize("getRepositoryAnalyticsSnapshot");
  assert.ok(tokens.includes("getrepositoryanalyticssnapshot"), "original identifier kept");
  assert.ok(tokens.includes("get"), "leading camelCase word kept");
  assert.ok(tokens.includes("repository"), "mid camelCase word kept");
  assert.ok(tokens.includes("analytics"), "mid camelCase word kept");
  assert.ok(tokens.includes("snapshot"), "final camelCase word kept");
});

test("tokenize emits snake_case sub-tokens alongside the original identifier", () => {
  const tokens = tokenize("repo_analytics_snapshot");
  assert.ok(tokens.includes("repo_analytics_snapshot"), "original identifier kept");
  assert.ok(tokens.includes("repo"), "first snake segment kept");
  assert.ok(tokens.includes("analytics"), "mid snake segment kept");
  assert.ok(tokens.includes("snapshot"), "final snake segment kept");
});

test("tokenize lowercases sub-tokens and drops one-character noise", () => {
  const tokens = tokenize("getURLInfo a_b");
  assert.ok(tokens.includes("url"), "acronym lowercased");
  assert.ok(tokens.includes("info"), "camelCase suffix kept");
  assert.ok(!tokens.includes("a") && !tokens.includes("b"), "single chars filtered");
});

test("tokenize handles empty and non-string input", () => {
  assert.deepEqual(tokenize(""), []);
  assert.deepEqual(tokenize(null), []);
  assert.deepEqual(tokenize(undefined), []);
});
