const mongoose = require("mongoose");

const aiTelemetrySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    repositoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Repository",
      default: null,
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChatSession",
      default: null,
    },
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    mode: {
      type: String,
      enum: ["general", "rag"],
      required: true,
    },
    analysisMode: {
      type: String,
      default: "nvidia",
    },
    durationMs: {
      type: Number,
      default: 0,
    },
    retrievalMs: {
      type: Number,
      default: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
    },
    usedEmbeddings: {
      type: Boolean,
      default: false,
    },
    usedReranker: {
      type: Boolean,
      default: false,
    },
    usedTools: {
      type: Boolean,
      default: false,
    },
    estimatedPromptTokens: {
      type: Number,
      default: 0,
    },
    estimatedCompletionTokens: {
      type: Number,
      default: 0,
    },
    feedback: {
      type: String,
      enum: ["up", "down"],
      default: undefined,
    },
    feedbackReason: {
      type: String,
      trim: true,
      maxlength: 120,
      default: undefined,
    },
    feedbackReport: {
      type: String,
      trim: true,
      maxlength: 600,
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

aiTelemetrySchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model("AiTelemetry", aiTelemetrySchema);
