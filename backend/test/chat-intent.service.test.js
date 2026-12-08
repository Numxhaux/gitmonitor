const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyChatIntent } = require("../src/services/chat-intent.service");

test("routes normal everyday and general programming questions to general mode", () => {
  assert.equal(classifyChatIntent({ question: "Hello!" }).mode, "general");
  assert.equal(
    classifyChatIntent({ question: "What is the difference between REST and GraphQL?" }).mode,
    "general"
  );
  assert.equal(
    classifyChatIntent({ question: "Write a JavaScript function to debounce input" }).mode,
    "general"
  );
  assert.equal(
    classifyChatIntent({ question: "What is middleware in Express?" }).mode,
    "general"
  );
});

test("routes repository and GitHub questions to rag mode", () => {
  assert.equal(
    classifyChatIntent({ question: "Summarize webhook activity over the last 30 days." }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({ question: "When do commits usually happen?" }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({ question: "Who is the top contributor in this repository?" }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({ question: "Explain how auth works in this project." }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({ question: "How does auth work?" }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({ question: "What is inside backend/src/app.js?" }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({ question: "What is a GitHub pull request?" }).mode,
    "rag"
  );
});

test("keeps follow-ups in rag mode only when previous assistant message used rag", () => {
  assert.equal(
    classifyChatIntent({
      question: "Tell me more",
      history: [{ role: "assistant", content: "Commit stats...", mode: "rag" }],
    }).mode,
    "rag"
  );
  assert.equal(
    classifyChatIntent({
      question: "Tell me more",
      history: [{ role: "assistant", content: "REST stands for...", mode: "general" }],
    }).mode,
    "general"
  );
  assert.equal(
    classifyChatIntent({
      question: "Unrelated question: what is Docker?",
      history: [{ role: "assistant", content: "Commit stats...", mode: "rag" }],
    }).mode,
    "general"
  );
});
