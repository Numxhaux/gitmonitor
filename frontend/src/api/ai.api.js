import { API_BASE_URL, del, get, post } from "./api";

const getAiRepositories = () => get("/ai/repositories");

const indexAiRepository = (repositoryId, force = true, forceFull = false) =>
  post(`/ai/repositories/${repositoryId}/index`, { force, forceFull });

const getChatSessions = () => get("/ai/sessions");

const createChatSession = (repositoryId, title) =>
  post("/ai/sessions", {
    ...(repositoryId ? { repositoryId } : {}),
    ...(title ? { title } : {}),
  });

const getChatSession = (sessionId) => get(`/ai/sessions/${sessionId}`);

const deleteChatSession = (sessionId) => del(`/ai/sessions/${sessionId}`);

const submitMessageFeedback = (sessionId, messageId, feedback) =>
  post(`/ai/sessions/${sessionId}/messages/${messageId}/feedback`, { feedback });

const getAiTelemetry = () => get("/ai/telemetry");

const askAi = (repositoryId, message, history = [], sessionId = "") =>
  post("/ai/chat", {
    ...(repositoryId ? { repositoryId } : {}),
    ...(sessionId ? { sessionId } : {}),
    message,
    history,
  });

const askAiStream = async ({
  repositoryId,
  sessionId,
  message,
  history = [],
  onStatus,
  onDelta,
  signal,
}) => {
  const token = localStorage.getItem("token");
  const response = await fetch(`${API_BASE_URL}/ai/chat/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      ...(repositoryId ? { repositoryId } : {}),
      ...(sessionId ? { sessionId } : {}),
      message,
      history,
    }),
    signal,
  });

  if (!response.ok) {
    let errorMessage = "Unable to get an answer from the AI service.";
    try {
      const errBody = await response.json();
      if (errBody?.message) errorMessage = errBody.message;
    } catch {
      // Ignore non-JSON error body.
    }
    throw new Error(errorMessage);
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    return askAi(repositoryId, message, history, sessionId);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload = null;
  let currentEvent = "message";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const block of parts) {
      const lines = block.split(/\r?\n/);
      let eventType = currentEvent;
      const dataLines = [];

      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (!dataLines.length) continue;
      let parsed;
      try {
        parsed = JSON.parse(dataLines.join("\n"));
      } catch {
        continue;
      }

      if (eventType === "status" && parsed.status) {
        onStatus?.(parsed.status);
      } else if (eventType === "delta" && typeof parsed.delta === "string") {
        onDelta?.(parsed.delta);
      } else if (eventType === "error") {
        throw new Error(parsed.message || "Streaming error occurred.");
      } else if (eventType === "done") {
        donePayload = parsed;
      }
      currentEvent = "message";
    }
  }

  if (!donePayload) {
    throw new Error("Stream ended before completing the response.");
  }

  return donePayload;
};

export {
  askAi,
  askAiStream,
  createChatSession,
  deleteChatSession,
  getAiRepositories,
  getAiTelemetry,
  getChatSession,
  getChatSessions,
  indexAiRepository,
  submitMessageFeedback,
};
