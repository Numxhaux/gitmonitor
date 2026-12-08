const mongoose = require("mongoose");

const ragChunkSchema = new mongoose.Schema(
  {
    repositoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Repository",
      required: true,
      index: true,
    },
    sourceType: {
      type: String,
      enum: ["file", "commit", "event", "branch"],
      required: true,
    },
    path: {
      type: String,
      required: true,
    },
    chunkIndex: {
      type: Number,
      default: 0,
    },
    startLine: Number,
    endLine: Number,
    fileSha: String,
    content: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      default: undefined,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

ragChunkSchema.index({ repositoryId: 1, sourceType: 1, path: 1, chunkIndex: 1 });

module.exports = mongoose.model("RagChunk", ragChunkSchema);
