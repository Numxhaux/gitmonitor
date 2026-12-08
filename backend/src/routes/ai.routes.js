const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const { createRateLimiter } = require("../middleware/rateLimit.middleware");
const {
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
} = require("../controllers/ai.controller");

const router = express.Router();

const chatRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: "Too many AI chat requests; wait a minute before sending more.",
});

const indexRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  message: "Too many RAG indexing requests; wait a minute before re-indexing.",
});

router.use(authMiddleware);
router.get("/repositories", listAiRepositories);
router.get("/repositories/:id/index", getRepositoryRagStatus);
router.post("/repositories/:id/index", indexRateLimiter, indexRepositoryRag);
router.get("/sessions", listChatSessions);
router.post("/sessions", createChatSession);
router.get("/sessions/:sessionId", getChatSession);
router.delete("/sessions/:sessionId", deleteChatSession);
router.post("/sessions/:sessionId/messages/:messageId/feedback", submitMessageFeedback);
router.get("/telemetry", getAiTelemetry);
router.post("/chat", chatRateLimiter, chat);
router.post("/chat/stream", chatRateLimiter, chatStream);

module.exports = router;
