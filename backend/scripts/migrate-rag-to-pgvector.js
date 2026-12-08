const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });

const mongoose = require("mongoose");
const RagChunk = require("../src/models/RagChunk.model");
const Repository = require("../src/models/Repository.model");
const ChatSession = require("../src/models/ChatSession.model");
const { generateEmbeddings } = require("../src/services/rag.service");
const pgvector = require("../src/services/pgvector.service");

const BATCH_SIZE = 100;

const parseFlags = (argv) => ({
  pruneMongo: argv.includes("--prune-mongo"),
  skipMemories: argv.includes("--skip-memories"),
});

const migrateChunks = async () => {
  const expectedDim = pgvector.getEmbeddingDim();
  const repoIds = new Set();
  let lastId = null;
  let totalRead = 0;
  let totalUpserted = 0;
  let generatedEmbeddingsCount = 0;

  while (true) {
    const query = lastId ? { _id: { $gt: lastId } } : {};
    const batch = await RagChunk.find(query)
      .sort({ _id: 1 })
      .limit(BATCH_SIZE)
      .lean();

    if (batch.length === 0) break;
    lastId = batch[batch.length - 1]._id;
    totalRead += batch.length;

    const missingIndices = [];
    const textsToEmbed = [];
    for (let i = 0; i < batch.length; i += 1) {
      const chunk = batch[i];
      if (!Array.isArray(chunk.embedding) || chunk.embedding.length !== expectedDim) {
        missingIndices.push(i);
        textsToEmbed.push(`${chunk.path}\n${chunk.content || ""}`);
      }
    }

    if (textsToEmbed.length > 0) {
      const generated = await generateEmbeddings(textsToEmbed, "passage");
      if (generated) {
        for (let idx = 0; idx < missingIndices.length; idx += 1) {
          batch[missingIndices[idx]].embedding = generated[idx];
          generatedEmbeddingsCount += 1;
        }
      }
    }

    const byRepo = new Map();
    for (const doc of batch) {
      const repoId = String(doc.repositoryId);
      repoIds.add(repoId);
      if (!byRepo.has(repoId)) byRepo.set(repoId, []);
      byRepo.get(repoId).push(doc);
    }

    for (const [repositoryId, chunks] of byRepo.entries()) {
      const count = await pgvector.upsertRagChunks({ repositoryId, chunks });
      totalUpserted += count;
    }

    console.log(`Processed ${totalRead} RagChunk documents -> ${totalUpserted} upserted to pgvector`);
  }

  for (const repoId of repoIds) {
    const pgCount = await pgvector.countRagChunks(repoId);
    await Repository.updateOne(
      { _id: repoId },
      { $set: { ragChunkCount: pgCount } }
    );
  }

  return {
    totalRead,
    totalUpserted,
    generatedEmbeddingsCount,
    repositoryCount: repoIds.size,
  };
};

const backfillPositiveFeedbackMemories = async () => {
  const sessions = await ChatSession.find({ "messages.feedback": "up" })
    .select("userId repositoryId messages")
    .lean();

  const candidates = [];
  for (const session of sessions) {
    const messages = Array.isArray(session.messages) ? session.messages : [];
    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i];
      if (msg.role !== "assistant" || msg.feedback !== "up" || !msg.content) continue;
      const prev = i > 0 && messages[i - 1]?.role === "user" ? messages[i - 1] : null;
      const content = prev?.content
        ? `Q: ${prev.content.slice(0, 280)}\nA: ${msg.content.slice(0, 520)}`
        : msg.content.slice(0, 600);
      candidates.push({
        id: `mem:msg:${String(msg._id)}`,
        userId: String(session.userId),
        repositoryId: session.repositoryId ? String(session.repositoryId) : null,
        content,
        metadata: { sessionId: String(session._id), messageId: String(msg._id) },
      });
    }
  }

  if (candidates.length === 0) return 0;

  let saved = 0;
  for (let offset = 0; offset < candidates.length; offset += 16) {
    const slice = candidates.slice(offset, offset + 16);
    const embeddings = await generateEmbeddings(
      slice.map((item) => item.content),
      "passage"
    );
    if (!embeddings) break;

    for (let i = 0; i < slice.length; i += 1) {
      await pgvector.upsertUserMemory({
        ...slice[i],
        memoryType: "feedback_up",
        embedding: embeddings[i],
      });
      saved += 1;
    }
  }

  return saved;
};

const main = async () => {
  const flags = parseFlags(process.argv.slice(2));

  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured in backend/.env");
  }
  if (!pgvector.isPgVectorEnabled()) {
    throw new Error(
      "PGVECTOR_DATABASE_URL is not configured in backend/.env. Add your Neon or PostgreSQL connection string first."
    );
  }

  await mongoose.connect(process.env.MONGODB_URI);
  await pgvector.ensureSchema();

  const chunkSummary = await migrateChunks();
  const memoryCount = flags.skipMemories ? 0 : await backfillPositiveFeedbackMemories();

  if (flags.pruneMongo && chunkSummary.totalRead > 0) {
    const pruneResult = await RagChunk.updateMany({}, { $unset: { embedding: "" } });
    console.log(`Pruned MongoDB embedding arrays on ${pruneResult.modifiedCount || 0} RagChunk documents`);
  }

  console.log("Migration completed:", {
    ...chunkSummary,
    backfilledUserMemories: memoryCount,
    prunedMongoEmbeddings: flags.pruneMongo,
  });
};

main()
  .catch((error) => {
    console.error("pgvector migration failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([mongoose.disconnect(), pgvector.closePool()]);
  });
