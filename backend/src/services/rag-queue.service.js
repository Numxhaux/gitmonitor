const mongoose = require("mongoose");
const Repository = require("../models/Repository.model");
const User = require("../models/User.model");
const {
  indexRepositoryForRag,
  refreshActivityChunks,
  countRepositoryRagChunks,
} = require("./rag.service");

const activeJobs = new Set();
const pendingJobs = new Map();

const mergeHints = (existing = {}, incoming = {}) => {
  const changed = new Set([
    ...(existing.changedPaths || []),
    ...(incoming.changedPaths || []),
  ]);
  const removed = new Set([
    ...(existing.removedPaths || []),
    ...(incoming.removedPaths || []),
  ]);
  return {
    changedPaths: [...changed],
    removedPaths: [...removed],
    filesChanged: Boolean(existing.filesChanged || incoming.filesChanged || changed.size || removed.size),
  };
};

const runQueuedJob = async (repositoryId, hints) => {
  if (mongoose.connection.readyState !== 1) return;

  activeJobs.add(repositoryId);
  try {
    const repository = await Repository.findById(repositoryId)
      .select("_id userId owner name defaultBranch private ragTreeSha ragChunkCount ragIndexVersion")
      .lean();
    if (!repository) return;

    await Repository.updateOne(
      { _id: repository._id },
      { $set: { ragSyncStatus: "indexing", ragSyncError: "" } }
    );

    if (hints.filesChanged) {
      const user = await User.findById(repository.userId)
        .select("+githubAccessToken")
        .lean();
      if (user?.githubAccessToken || !repository.private) {
        await indexRepositoryForRag({
          repository,
          accessToken: user?.githubAccessToken,
          force: false,
          changedPaths: hints.changedPaths,
          removedPaths: hints.removedPaths,
        });
        return;
      }
    }

    await refreshActivityChunks(repository._id, false);
    const count = await countRepositoryRagChunks(repository._id);
    await Repository.updateOne(
      { _id: repository._id },
      {
        $set: {
          ragIndexedAt: new Date(),
          ragChunkCount: count,
          ragSyncStatus: "completed",
          ragSyncError: "",
        },
      }
    );
  } catch (error) {
    console.error("Background RAG indexing failed:", error.message);
    try {
      await Repository.updateOne(
        { _id: repositoryId },
        {
          $set: {
            ragSyncStatus: "failed",
            ragSyncError: String(error.message || "RAG indexing failed").slice(0, 300),
          },
        }
      );
    } catch {
      // Ignore persistence failures when shutting down or offline.
    }
  } finally {
    activeJobs.delete(repositoryId);
    const nextHints = pendingJobs.get(repositoryId);
    if (nextHints) {
      pendingJobs.delete(repositoryId);
      setImmediate(() => {
        void runQueuedJob(repositoryId, nextHints);
      });
    }
  }
};

/**
 * Enqueue a deduplicated background RAG index/refresh job for a repository.
 * Safe no-op when MongoDB is not connected (e.g., isolated unit tests).
 */
const enqueueRepositoryRagIndex = (repositoryId, hints = {}) => {
  if (!repositoryId || mongoose.connection.readyState !== 1) {
    return false;
  }

  const key = String(repositoryId);
  if (activeJobs.has(key)) {
    pendingJobs.set(key, mergeHints(pendingJobs.get(key), hints));
    return true;
  }

  setImmediate(() => {
    void runQueuedJob(key, mergeHints({}, hints));
  });
  return true;
};

module.exports = {
  enqueueRepositoryRagIndex,
};
