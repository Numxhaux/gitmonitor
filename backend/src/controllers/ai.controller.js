const mongoose = require("mongoose");
const Repository = require("../models/Repository.model");
const User = require("../models/User.model");
const ChatSession = require("../models/ChatSession.model");
const AiTelemetry = require("../models/AiTelemetry.model");
const { classifyChatIntent } = require("../services/chat-intent.service");
const {
  indexRepositoryForRag,
  retrieveRagContext,
  generateEmbeddings,
} = require("../services/rag.service");
const pgvector = require("../services/pgvector.service");
const {
  analyzeRepositoryActivity,
  chatGeneralAssistant,
  runAgenticToolChat,
  runUnifiedAiChat,
} = require("../services/activity-analysis.service");

const isDbConnected = () => mongoose.connection.readyState === 1;

const getRepositoryId = (value) => {
  if (!mongoose.isValidObjectId(value)) {
    const error = new Error("A valid Monitor repository ID is required");
    error.statusCode = 400;
    throw error;
  }
  return value;
};

const getValidObjectId = (value, label = "ID") => {
  if (!mongoose.isValidObjectId(value)) {
    const error = new Error(`A valid ${label} is required`);
    error.statusCode = 400;
    throw error;
  }
  return value;
};

const listAiRepositories = async (req, res) => {
  try {
    const repositories = await Repository.find({
      userId: req.user.user_id,
    })
      .select("_id fullName private branchSyncStatus defaultBranch htmlUrl ragIndexedAt ragChunkCount ragSyncStatus")
      .sort({ fullName: 1 })
      .lean();

    return res.status(200).json({
      repositories: repositories.map((repository) => {
        const entry = {
          repositoryId: String(repository._id),
          fullName: repository.fullName,
          private: Boolean(repository.private),
          branchSyncStatus: repository.branchSyncStatus || "never",
        };
        if (repository.defaultBranch) entry.defaultBranch = repository.defaultBranch;
        if (repository.htmlUrl) entry.htmlUrl = repository.htmlUrl;
        if (repository.ragIndexedAt) entry.ragIndexedAt = repository.ragIndexedAt;
        if (typeof repository.ragChunkCount === "number") entry.ragChunkCount = repository.ragChunkCount;
        if (repository.ragSyncStatus) entry.ragSyncStatus = repository.ragSyncStatus;
        return entry;
      }),
    });
  } catch (error) {
    console.error("AI repository listing failed:", error.message);
    return res.status(500).json({ message: "Unable to load monitored repositories" });
  }
};

const sendError = (res, error, action) => {
  if (error.statusCode) {
    return res.status(error.statusCode).json({ message: error.message });
  }

  const status = error.response?.status;
  if (error.repositoryProvider === "github" || (error.response && error.aiProvider !== "nvidia")) {
    console.error(
      `${action} GitHub ${error.githubOperation || "file retrieval"} failed:`,
      status || error.code || error.message,
      error.githubPath || ""
    );
    if (status === 401) {
      return res.status(409).json({
        message: "GitHub rejected the saved authorization. Open Settings, choose Reconnect GitHub, then retry.",
      });
    }
    if (status === 403) {
      const rateLimitRemaining = error.response?.headers?.["x-ratelimit-remaining"];
      if (rateLimitRemaining === "0") {
        return res.status(429).json({
          message: "GitHub API rate limit reached. Wait for the limit to reset, then retry.",
        });
      }
      return res.status(403).json({
        message: "GitHub denied repository file access. Reconnect GitHub and confirm the account can read this repository.",
      });
    }
    if (status === 404) {
      if (error.githubOperation === "file") {
        return res.status(409).json({
          message: "A repository file changed while GitHub was loading it. Retry your question; if it continues, refresh the repository connection.",
        });
      }
      return res.status(404).json({
        message: "GitHub could not find this repository or its default branch. Refresh the repository connection and verify it is still accessible.",
      });
    }
    if (status === 422) {
      return res.status(409).json({
        message: "GitHub rejected the stored default branch reference. Refresh the repository connection.",
      });
    }
    if (!status) {
      return res.status(502).json({
        message: "Could not reach GitHub to read repository files. Check backend network access and retry.",
      });
    }
    return res.status(502).json({
      message: "GitHub could not read repository files. Check the backend log for the GitHub status and retry.",
    });
  }
  if (error.aiProvider === "nvidia") {
    console.error(`${action} NVIDIA request failed:`, status || error.code || error.message);
    if (status === 401) {
      return res.status(502).json({
        message: "NVIDIA rejected the API key; check NVIDIA_API_KEY in backend/.env",
      });
    }
    if (status === 403) {
      return res.status(502).json({
        message: "NVIDIA denied access to this model; check model availability and account access",
      });
    }
    if (status === 404) {
      return res.status(502).json({
        message: "NVIDIA model or endpoint was not found; check the configured model name and URL",
      });
    }
    if (status === 429) {
      return res.status(429).json({
        message: "NVIDIA API rate limit reached; wait and try again",
      });
    }
    return res.status(502).json({
      message: "The NVIDIA AI request failed; check API availability and configuration",
    });
  }

  console.error(`${action} failed:`, error.name, status || error.code || error.message);
  if (
    ["MongoNetworkError", "MongoServerSelectionError", "MongooseServerSelectionError"]
      .includes(error.name)
  ) {
    return res.status(503).json({
      message: "MongoDB is unavailable; check the backend database connection",
    });
  }
  if (/^(Mongo|Mongoose)/.test(error.name || "")) {
    return res.status(500).json({
      message: "The stored activity analytics query failed; check the backend log",
    });
  }
  return res.status(500).json({ message: "Unable to analyze repository activity" });
};

const getRepositoryRagStatus = async (req, res) => {
  try {
    const repositoryId = getRepositoryId(req.params.id);
    const repository = await Repository.findOne({
      _id: repositoryId,
      userId: req.user.user_id,
    })
      .select("_id ragIndexedAt ragChunkCount ragTreeSha ragSyncStatus ragSyncError")
      .lean();

    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    return res.status(200).json({
      repositoryId: String(repository._id),
      ragIndexedAt: repository.ragIndexedAt || null,
      ragChunkCount: repository.ragChunkCount || 0,
      ragTreeSha: repository.ragTreeSha || "",
      ragSyncStatus: repository.ragSyncStatus || "never",
      ragSyncError: repository.ragSyncError || "",
    });
  } catch (error) {
    return sendError(res, error, "RAG status lookup");
  }
};

const indexRepositoryRag = async (req, res) => {
  try {
    const repositoryId = getRepositoryId(req.params.id);
    const repository = await Repository.findOne({
      _id: repositoryId,
      userId: req.user.user_id,
    })
      .select("_id branchSyncStatus owner name defaultBranch private ragTreeSha ragIndexedAt ragChunkCount ragIndexVersion")
      .lean();

    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    const user = await User.findById(req.user.user_id)
      .select("+githubAccessToken")
      .lean();

    const result = await indexRepositoryForRag({
      repository,
      accessToken: user?.githubAccessToken,
      force: req.body?.force !== false,
      forceFull: req.body?.forceFull === true,
    });

    return res.status(200).json(result);
  } catch (error) {
    return sendError(res, error, "Repository RAG indexing");
  }
};

const persistChatTurn = async ({
  userId,
  repositoryId,
  sessionId,
  question,
  result,
  durationMs,
}) => {
  if (!isDbConnected()) return {};

  try {
    let session = null;
    if (sessionId && mongoose.isValidObjectId(sessionId)) {
      session = await ChatSession.findOne({ _id: sessionId, userId });
    }
    if (!session) {
      const title = question.slice(0, 64) + (question.length > 64 ? "…" : "");
      session = new ChatSession({
        userId,
        repositoryId: repositoryId || null,
        title,
        messages: [],
      });
    } else if (repositoryId) {
      session.repositoryId = repositoryId;
    }

    session.messages.push({
      role: "user",
      content: question,
      createdAt: new Date(),
    });
    session.messages.push({
      role: "assistant",
      content: result.answer,
      mode: result.mode || "general",
      analytics: result.analytics || null,
      sources: result.sources || [],
      ragStats: result.ragStats || undefined,
      createdAt: new Date(),
    });
    session.lastMessageAt = new Date();

    // Keep session document size bounded.
    if (session.messages.length > 80) {
      session.messages = session.messages.slice(-80);
    }

    await session.save();
    const assistantMsg = session.messages[session.messages.length - 1];

    const telemetry = await AiTelemetry.create({
      userId,
      repositoryId: repositoryId || null,
      sessionId: session._id,
      messageId: assistantMsg?._id || null,
      mode: result.mode || "general",
      analysisMode: result.analysisMode || "nvidia",
      durationMs,
      retrievalMs: result.retrievalMs || 0,
      chunkCount: result.sources?.length || 0,
      usedEmbeddings: Boolean(result.ragStats?.usedEmbeddings),
      usedReranker: Boolean(result.ragStats?.usedReranker),
      usedTools: Boolean(result.usedTools),
      estimatedPromptTokens: result.estimatedPromptTokens || 0,
      estimatedCompletionTokens: result.estimatedCompletionTokens || 0,
    });

    return {
      sessionId: String(session._id),
      messageId: assistantMsg?._id ? String(assistantMsg._id) : undefined,
      telemetryId: String(telemetry._id),
    };
  } catch (err) {
    console.error("Failed to persist chat session/telemetry:", err.message);
    return {};
  }
};

const executeChatRequest = async ({ req, onStatus, onDelta }) => {
  const question = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!question || question.length > 1000) {
    const error = new Error("Enter a question between 1 and 1000 characters");
    error.statusCode = 400;
    throw error;
  }

  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  const startedAt = Date.now();
  const { mode } = classifyChatIntent({ question, history });

  if (!req.body?.repositoryId) {
    if (mode === "general") {
      onStatus?.("Generating response...");
      const result = await chatGeneralAssistant({
        question,
        history,
        userId: req.user.user_id,
        onDelta,
      });
      const persistence = await persistChatTurn({
        userId: req.user.user_id,
        repositoryId: null,
        sessionId: req.body?.sessionId,
        question,
        result,
        durationMs: Date.now() - startedAt,
      });
      return { ...result, ...persistence };
    }

    const answer =
      "This looks like a repository or GitHub question. Select a monitored repository above so I can analyze its RAG index and GitHub statistics.";
    onDelta?.(answer);
    const result = {
      mode: "rag",
      answer,
      analytics: null,
      sources: [],
      analysisMode: "local",
    };
    const persistence = await persistChatTurn({
      userId: req.user.user_id,
      repositoryId: null,
      sessionId: req.body?.sessionId,
      question,
      result,
      durationMs: Date.now() - startedAt,
    });
    return { ...result, ...persistence };
  }

  const repositoryId = getRepositoryId(req.body.repositoryId);
  const repository = await Repository.findOne({
    _id: repositoryId,
    userId: req.user.user_id,
  })
    .select("_id branchSyncStatus owner name fullName defaultBranch private htmlUrl ragTreeSha ragIndexedAt ragChunkCount ragIndexVersion")
    .lean();

  if (!repository) {
    const error = new Error("Repository not found");
    error.statusCode = 404;
    throw error;
  }

  const user = await User.findById(req.user.user_id)
    .select("+githubAccessToken")
    .lean();

  let result;
  if (typeof onDelta === "function" || (mode === "general" && process.env.NVIDIA_API_KEY && !process.env.NVIDIA_API_KEY.startsWith("replace_with_"))) {
    // Use unified chat engine (tool-calling + streaming + RAG fallback).
    if (mode === "general" && !onDelta) {
      const agentic = await runAgenticToolChat({
        repository,
        accessToken: user?.githubAccessToken,
        userId: req.user.user_id,
        question,
        history,
        onStatus,
      });
      result = agentic || (await chatGeneralAssistant({
        question,
        history,
        userId: req.user.user_id,
      }));
    } else {
      result = await runUnifiedAiChat({
        repository,
        accessToken: user?.githubAccessToken,
        userId: req.user.user_id,
        question,
        history,
        onStatus,
        onDelta,
      });
    }
  } else if (mode === "general") {
    result = await chatGeneralAssistant({
      question,
      history,
      userId: req.user.user_id,
    });
  } else {
    const t0 = Date.now();
    const ragResult = await retrieveRagContext({
      repository,
      accessToken: user?.githubAccessToken,
      question,
      history,
      userId: req.user.user_id,
    });
    const retrievalMs = Date.now() - t0;

    const analyzed = await analyzeRepositoryActivity({
      repositoryId: repository._id,
      question,
      branchSyncStatus: repository.branchSyncStatus,
      ragChunks: ragResult.chunks,
      userMemories: ragResult.userMemories,
      history,
    });
    result = {
      ...analyzed,
      mode: "rag",
      retrievalMs,
      ragStats: {
        indexedChunkCount: ragResult.indexedChunkCount,
        usedEmbeddings: ragResult.usedEmbeddings,
        usedReranker: ragResult.usedReranker,
        rewrittenQuery: ragResult.rewrittenQuery,
      },
    };
  }

  const persistence = await persistChatTurn({
    userId: req.user.user_id,
    repositoryId: repository._id,
    sessionId: req.body?.sessionId,
    question,
    result,
    durationMs: Date.now() - startedAt,
  });

  return {
    ...result,
    ...persistence,
    repositoryMeta: repository.htmlUrl
      ? { htmlUrl: repository.htmlUrl, defaultBranch: repository.defaultBranch || "main" }
      : undefined,
  };
};

const chat = async (req, res) => {
  try {
    const payload = await executeChatRequest({ req });
    return res.status(200).json(payload);
  } catch (error) {
    return sendError(res, error, "Repository activity analysis");
  }
};

const chatStream = async (req, res) => {
  const question = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!question || question.length > 1000) {
    return res.status(400).json({
      message: "Enter a question between 1 and 1000 characters",
    });
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const writeSseEvent = (eventName, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const payload = await executeChatRequest({
      req,
      onStatus: (statusText) => writeSseEvent("status", { status: statusText }),
      onDelta: (deltaText) => writeSseEvent("delta", { delta: deltaText }),
    });
    writeSseEvent("done", payload);
    return res.end();
  } catch (error) {
    const message = error.statusCode
      ? error.message
      : error.repositoryProvider === "github"
        ? "GitHub could not read repository files. Check connection and retry."
        : error.aiProvider === "nvidia"
          ? "Unable to generate a response right now. Please try again in a moment."
          : "Unable to complete AI request.";
    writeSseEvent("error", { message, statusCode: error.statusCode || 500 });
    return res.end();
  }
};

const listChatSessions = async (req, res) => {
  try {
    const sessions = await ChatSession.find({ userId: req.user.user_id })
      .sort({ lastMessageAt: -1 })
      .limit(30)
      .select("_id title repositoryId lastMessageAt messages")
      .lean();

    return res.status(200).json({
      sessions: sessions.map((session) => ({
        sessionId: String(session._id),
        title: session.title,
        repositoryId: session.repositoryId ? String(session.repositoryId) : "",
        lastMessageAt: session.lastMessageAt,
        messageCount: Array.isArray(session.messages) ? session.messages.length : 0,
      })),
    });
  } catch (error) {
    console.error("Chat session listing failed:", error.message);
    return res.status(500).json({ message: "Unable to load chat sessions" });
  }
};

const createChatSession = async (req, res) => {
  try {
    let repositoryId = null;
    if (req.body?.repositoryId) {
      repositoryId = getRepositoryId(req.body.repositoryId);
      const exists = await Repository.exists({
        _id: repositoryId,
        userId: req.user.user_id,
      });
      if (!exists) {
        return res.status(404).json({ message: "Repository not found" });
      }
    }

    const title =
      typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim().slice(0, 120)
        : "New chat";

    const session = await ChatSession.create({
      userId: req.user.user_id,
      repositoryId,
      title,
      messages: [],
      lastMessageAt: new Date(),
    });

    return res.status(201).json({
      session: {
        sessionId: String(session._id),
        title: session.title,
        repositoryId: session.repositoryId ? String(session.repositoryId) : "",
        lastMessageAt: session.lastMessageAt,
        messages: [],
      },
    });
  } catch (error) {
    return sendError(res, error, "Create chat session");
  }
};

const getChatSession = async (req, res) => {
  try {
    const sessionId = getValidObjectId(req.params.sessionId, "session ID");
    const session = await ChatSession.findOne({
      _id: sessionId,
      userId: req.user.user_id,
    }).lean();

    if (!session) {
      return res.status(404).json({ message: "Chat session not found" });
    }

    return res.status(200).json({
      session: {
        sessionId: String(session._id),
        title: session.title,
        repositoryId: session.repositoryId ? String(session.repositoryId) : "",
        lastMessageAt: session.lastMessageAt,
        messages: (session.messages || []).map((msg) => ({
          messageId: String(msg._id),
          role: msg.role === "assistant" ? "ai" : "user",
          text: msg.content,
          mode: msg.mode,
          analytics: msg.analytics || null,
          sources: msg.sources || [],
          ragStats: msg.ragStats,
          feedback: msg.feedback || null,
          feedbackReason: msg.feedbackReason || null,
          feedbackReport: msg.feedbackReport || null,
        })),
      },
    });
  } catch (error) {
    return sendError(res, error, "Load chat session");
  }
};

const deleteChatSession = async (req, res) => {
  try {
    const sessionId = getValidObjectId(req.params.sessionId, "session ID");
    const deleted = await ChatSession.findOneAndDelete({
      _id: sessionId,
      userId: req.user.user_id,
    });

    if (!deleted) {
      return res.status(404).json({ message: "Chat session not found" });
    }

    return res.status(200).json({ message: "Chat session deleted" });
  } catch (error) {
    return sendError(res, error, "Delete chat session");
  }
};

const submitMessageFeedback = async (req, res) => {
  try {
    const sessionId = getValidObjectId(req.params.sessionId, "session ID");
    const messageId = getValidObjectId(req.params.messageId, "message ID");
    const feedback = req.body?.feedback;
    if (feedback !== "up" && feedback !== "down") {
      return res.status(400).json({ message: "Feedback must be 'up' or 'down'" });
    }

    const feedbackReason =
      feedback === "down" && typeof req.body?.reason === "string"
        ? req.body.reason.trim().slice(0, 120)
        : "";
    const feedbackReport =
      feedback === "down" && typeof req.body?.report === "string"
        ? req.body.report.trim().slice(0, 600)
        : "";

    const updateSet = {
      "messages.$.feedback": feedback,
      "messages.$.feedbackReason": feedbackReason || undefined,
      "messages.$.feedbackReport": feedbackReport || undefined,
    };

    const updated = await ChatSession.findOneAndUpdate(
      {
        _id: sessionId,
        userId: req.user.user_id,
        "messages._id": messageId,
      },
      {
        $set: updateSet,
      },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (isDbConnected()) {
      await AiTelemetry.updateOne(
        { userId: req.user.user_id, sessionId, messageId },
        {
          $set: {
            feedback,
            feedbackReason: feedbackReason || undefined,
            feedbackReport: feedbackReport || undefined,
          },
        }
      );
    }

    if (pgvector.isPgVectorEnabled() && Array.isArray(updated.messages)) {
      const idx = updated.messages.findIndex((msg) => String(msg._id) === String(messageId));
      const assistantMsg = idx >= 0 ? updated.messages[idx] : null;
      const userMsg = idx > 0 && updated.messages[idx - 1]?.role === "user" ? updated.messages[idx - 1] : null;

      if (assistantMsg?.content) {
        const memoryType = feedback === "up" ? "feedback_up" : "feedback_correction";
        const memoryContent =
          feedback === "up"
            ? [
                "Verified correct answer:",
                userMsg?.content ? `Q: ${userMsg.content.slice(0, 280)}` : "",
                `A: ${assistantMsg.content.slice(0, 520)}`,
              ]
                .filter(Boolean)
                .join("\n")
            : [
                "User correction report:",
                userMsg?.content ? `Q: ${userMsg.content.slice(0, 240)}` : "",
                `Previous answer: ${assistantMsg.content.slice(0, 240)}`,
                feedbackReason ? `Reported issue: ${feedbackReason}` : "",
                feedbackReport ? `Expected/Correction: ${feedbackReport}` : "",
              ]
                .filter(Boolean)
                .join("\n");

        void (async () => {
          try {
            const embeddings = await generateEmbeddings([memoryContent], "passage");
            await pgvector.upsertUserMemory({
              id: `mem:msg:${String(messageId)}`,
              userId: req.user.user_id,
              repositoryId: updated.repositoryId ? String(updated.repositoryId) : null,
              memoryType,
              content: memoryContent,
              embedding: embeddings ? embeddings[0] : null,
              metadata: {
                sessionId: String(sessionId),
                messageId: String(messageId),
                ...(feedbackReason ? { reason: feedbackReason } : {}),
              },
            });
          } catch (memErr) {
            console.warn("User memory save skipped:", memErr.message);
          }
        })();
      }
    }

    return res.status(200).json({
      messageId,
      feedback,
      feedbackReason: feedbackReason || null,
      feedbackReport: feedbackReport || null,
      trained: true,
    });
  } catch (error) {
    return sendError(res, error, "Message feedback");
  }
};

const getAiTelemetry = async (req, res) => {
  try {
    const userObjectId = new mongoose.Types.ObjectId(req.user.user_id);
    const [summary] = await AiTelemetry.aggregate([
      { $match: { userId: userObjectId } },
      {
        $group: {
          _id: null,
          totalQueries: { $sum: 1 },
          ragQueries: { $sum: { $cond: [{ $eq: ["$mode", "rag"] }, 1, 0] } },
          generalQueries: { $sum: { $cond: [{ $eq: ["$mode", "general"] }, 1, 0] } },
          avgDurationMs: { $avg: "$durationMs" },
          avgRetrievalMs: { $avg: "$retrievalMs" },
          positiveFeedback: { $sum: { $cond: [{ $eq: ["$feedback", "up"] }, 1, 0] } },
          negativeFeedback: { $sum: { $cond: [{ $eq: ["$feedback", "down"] }, 1, 0] } },
        },
      },
    ]);

    return res.status(200).json({
      telemetry: {
        totalQueries: summary?.totalQueries || 0,
        ragQueries: summary?.ragQueries || 0,
        generalQueries: summary?.generalQueries || 0,
        avgDurationMs: Math.round(summary?.avgDurationMs || 0),
        avgRetrievalMs: Math.round(summary?.avgRetrievalMs || 0),
        positiveFeedback: summary?.positiveFeedback || 0,
        negativeFeedback: summary?.negativeFeedback || 0,
      },
    });
  } catch (error) {
    return sendError(res, error, "AI telemetry lookup");
  }
};

module.exports = {
  chat,
  chatStream,
  listAiRepositories,
  getRepositoryRagStatus,
  indexRepositoryRag,
  listChatSessions,
  createChatSession,
  getChatSession,
  deleteChatSession,
  submitMessageFeedback,
  getAiTelemetry,
};
