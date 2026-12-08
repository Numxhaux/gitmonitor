const mongoose = require("mongoose");

const chatMessageSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ["user", "assistant"],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    mode: {
      type: String,
      enum: ["general", "rag"],
      default: undefined,
    },
    analytics: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    sources: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    ragStats: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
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
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: true }
);

const chatSessionSchema = new mongoose.Schema(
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
    title: {
      type: String,
      default: "New chat",
      trim: true,
      maxlength: 120,
    },
    messages: {
      type: [chatMessageSchema],
      default: [],
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

chatSessionSchema.index({ userId: 1, lastMessageAt: -1 });

module.exports = mongoose.model("ChatSession", chatSessionSchema);
