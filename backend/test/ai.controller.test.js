const test = require("node:test");
const assert = require("node:assert/strict");
const Repository = require("../src/models/Repository.model");
const User = require("../src/models/User.model");
const activityService = require("../src/services/activity-analysis.service");
const ragService = require("../src/services/rag.service");

let repositoryList = [];
let repositoryResult = null;
let listFilter;
let chatFilter;
let userFilter;
let ragOptions;
let indexOptions;
let analyzeImplementation = async () => ({ answer: "Answer", analytics: {}, sources: [] });
let generalChatImplementation = async () => ({
  mode: "general",
  answer: "General Answer",
  analytics: null,
  sources: [],
});
let ragImplementation = async () => ({
  chunks: [{ sourceType: "file", path: "README.md", startLine: 1, endLine: 10, content: "Repository docs" }],
  indexedChunkCount: 1,
  usedEmbeddings: false,
});
let indexImplementation = async () => ({
  repositoryId: "65f000000000000000000123",
  chunkCount: 5,
  fileChunkCount: 3,
  activityChunkCount: 2,
  usedEmbeddings: true,
});

const makeQuery = (result) => ({
  select() {
    return this;
  },
  sort() {
    return this;
  },
  lean: async () => result,
});

const originals = {
  repositoryFind: Repository.find,
  repositoryFindOne: Repository.findOne,
  userFindById: User.findById,
  analyzeRepositoryActivity: activityService.analyzeRepositoryActivity,
  chatGeneralAssistant: activityService.chatGeneralAssistant,
  retrieveRagContext: ragService.retrieveRagContext,
  indexRepositoryForRag: ragService.indexRepositoryForRag,
};

Repository.find = (filter) => {
  listFilter = filter;
  return makeQuery(repositoryList);
};
Repository.findOne = (filter) => {
  chatFilter = filter;
  return makeQuery(repositoryResult);
};
User.findById = (filter) => {
  userFilter = filter;
  return makeQuery({ githubAccessToken: "github-token" });
};
ragService.retrieveRagContext = async (options) => {
  ragOptions = options;
  return ragImplementation(options);
};
ragService.indexRepositoryForRag = async (options) => {
  indexOptions = options;
  return indexImplementation(options);
};
activityService.analyzeRepositoryActivity = (...args) =>
  analyzeImplementation(...args);
activityService.chatGeneralAssistant = (...args) =>
  generalChatImplementation(...args);
delete require.cache[require.resolve("../src/controllers/ai.controller")];
const {
  chat,
  listAiRepositories,
  indexRepositoryRag,
  submitMessageFeedback,
} = require("../src/controllers/ai.controller");

test.after(() => {
  Repository.find = originals.repositoryFind;
  Repository.findOne = originals.repositoryFindOne;
  User.findById = originals.userFindById;
  activityService.analyzeRepositoryActivity =
    originals.analyzeRepositoryActivity;
  activityService.chatGeneralAssistant = originals.chatGeneralAssistant;
  ragService.retrieveRagContext = originals.retrieveRagContext;
  ragService.indexRepositoryForRag = originals.indexRepositoryForRag;
});

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("lists only repositories monitored by the signed-in Monitor user", async () => {
  const ownerId = "monitor-user-id";
  repositoryList = [
    {
      _id: "65f000000000000000000123",
      fullName: "owner/private",
      private: true,
      branchSyncStatus: "completed",
    },
    {
      _id: "65f000000000000000000456",
      fullName: "owner/public",
      private: false,
      branchSyncStatus: "never",
    },
  ];
  const response = createResponse();

  await listAiRepositories({ user: { user_id: ownerId } }, response);

  assert.deepEqual(listFilter, { userId: ownerId });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.repositories, [
    {
      repositoryId: "65f000000000000000000123",
      fullName: "owner/private",
      private: true,
      branchSyncStatus: "completed",
    },
    {
      repositoryId: "65f000000000000000000456",
      fullName: "owner/public",
      private: false,
      branchSyncStatus: "never",
    },
  ]);
});

test("answers general non-repo questions in OpenAI-style general chat mode without RAG or analytics", async () => {
  let ragCalled = false;
  const previousRag = ragImplementation;
  ragImplementation = async () => {
    ragCalled = true;
    return previousRag();
  };
  let generalOptions;
  generalChatImplementation = async (options) => {
    generalOptions = options;
    return {
      mode: "general",
      answer: "A REST API uses HTTP methods.",
      analytics: null,
      sources: [],
      analysisMode: "nvidia",
    };
  };
  const response = createResponse();

  await chat(
    {
      user: { user_id: "monitor-user-id" },
      body: {
        message: "What is a REST API?",
        history: [{ role: "user", content: "Hi" }],
      },
    },
    response
  );

  ragImplementation = previousRag;
  assert.equal(ragCalled, false);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.mode, "general");
  assert.equal(response.body.analytics, null);
  assert.deepEqual(response.body.sources, []);
  assert.equal(generalOptions.question, "What is a REST API?");
  assert.equal(generalOptions.history.length, 1);
});

test("prompts to select a repository when asking a repo/GitHub question with no repositoryId", async () => {
  const response = createResponse();

  await chat(
    {
      user: { user_id: "monitor-user-id" },
      body: {
        message: "When do commits usually happen?",
      },
    },
    response
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.mode, "rag");
  assert.equal(response.body.analytics, null);
  assert.match(response.body.answer, /Select a monitored repository/i);
});

test("retrieves RAG context and statistical analytics for repo/GitHub questions", async () => {
  const ownerId = "monitor-user-id";
  const repositoryId = "65f000000000000000000123";
  let analyzedOptions;
  repositoryResult = {
    _id: repositoryId,
    branchSyncStatus: "completed",
    owner: { username: "owner" },
    name: "private-repo",
    defaultBranch: "main",
    private: true,
  };
  analyzeImplementation = async (options) => {
    analyzedOptions = options;
    return {
      mode: "rag",
      answer: "Commit activity peaks midweek.",
      analytics: { eventCount: 6, commitCount: 4 },
      sources: [{ sourceType: "file", path: "README.md", startLine: 1, endLine: 10 }],
    };
  };
  const response = createResponse();

  await chat(
    {
      user: { user_id: ownerId },
      body: { repositoryId, message: "When do commits usually happen?" },
    },
    response
  );

  assert.deepEqual(chatFilter, { _id: repositoryId, userId: ownerId });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.mode, "rag");
  assert.equal(userFilter, ownerId);
  assert.equal(ragOptions.accessToken, "github-token");
  assert.equal(ragOptions.question, "When do commits usually happen?");
  assert.equal(analyzedOptions.repositoryId, repositoryId);
  assert.equal(analyzedOptions.question, "When do commits usually happen?");
  assert.equal(analyzedOptions.branchSyncStatus, "completed");
  assert.equal(analyzedOptions.ragChunks[0].path, "README.md");
  assert.equal(response.body.analytics.commitCount, 4);
  assert.equal(response.body.ragStats.indexedChunkCount, 1);
});

test("indexes repository for RAG on manual sync endpoint", async () => {
  const ownerId = "monitor-user-id";
  const repositoryId = "65f000000000000000000123";
  repositoryResult = {
    _id: repositoryId,
    owner: { username: "owner" },
    name: "private-repo",
    defaultBranch: "main",
    private: true,
  };
  const response = createResponse();

  await indexRepositoryRag(
    {
      user: { user_id: ownerId },
      params: { id: repositoryId },
      body: { force: true },
    },
    response
  );

  assert.equal(response.statusCode, 200);
  assert.equal(indexOptions.accessToken, "github-token");
  assert.equal(indexOptions.force, true);
  assert.equal(response.body.chunkCount, 5);
});

test("rejects repositories that are not owned by the signed-in Monitor user", async () => {
  repositoryResult = null;
  const response = createResponse();

  await chat(
    {
      user: { user_id: "monitor-user-id" },
      body: {
        repositoryId: "65f000000000000000000123",
        message: "Summarize repository activity",
      },
    },
    response
  );

  assert.equal(response.statusCode, 404);
  assert.equal(response.body.message, "Repository not found");
});

test("reports NVIDIA authentication failures distinctly", async () => {
  repositoryResult = {
    _id: "65f000000000000000000123",
    branchSyncStatus: "completed",
  };
  analyzeImplementation = async () => {
    throw Object.assign(new Error("Unauthorized"), {
      aiProvider: "nvidia",
      response: { status: 401 },
    });
  };
  const response = createResponse();

  await chat(
    {
      user: { user_id: "monitor-user-id" },
      body: {
        repositoryId: "65f000000000000000000123",
        message: "Summarize repository activity",
      },
    },
    response
  );

  assert.equal(response.statusCode, 502);
  assert.match(response.body.message, /NVIDIA rejected the API key/);
});

test("reports a missing GitHub repository or branch separately", async () => {
  const previousRagImplementation = ragImplementation;
  repositoryResult = {
    _id: "65f000000000000000000123",
    owner: { username: "owner" },
    name: "private-repo",
    defaultBranch: "main",
    private: true,
  };
  ragImplementation = async () => {
    throw Object.assign(new Error("Not Found"), {
      repositoryProvider: "github",
      response: { status: 404 },
      githubOperation: "tree",
    });
  };
  const response = createResponse();

  await chat(
    {
      user: { user_id: "monitor-user-id" },
      body: {
        repositoryId: "65f000000000000000000123",
        message: "Summarize the README",
      },
    },
    response
  );

  ragImplementation = previousRagImplementation;
  assert.equal(response.statusCode, 404);
  assert.match(response.body.message, /default branch/);
});

test("reports MongoDB connection failures distinctly", async () => {
  repositoryResult = { _id: "65f000000000000000000123" };
  analyzeImplementation = async () => {
    const error = new Error("database unavailable");
    error.name = "MongoServerSelectionError";
    throw error;
  };
  const response = createResponse();

  await chat(
    {
      user: { user_id: "monitor-user-id" },
      body: {
        repositoryId: "65f000000000000000000123",
        message: "How many branches are there?",
      },
    },
    response
  );

  assert.equal(response.statusCode, 503);
  assert.match(response.body.message, /MongoDB is unavailable/);
});

test("submitMessageFeedback stores positive confirmation and negative report details for AI training", async (t) => {
  const ChatSession = require("../src/models/ChatSession.model");
  const origFindOneAndUpdate = ChatSession.findOneAndUpdate;
  const capturedUpdates = [];

  ChatSession.findOneAndUpdate = async (_filter, update) => {
    capturedUpdates.push(update);
    return {
      _id: "65f000000000000000000789",
      repositoryId: "65f000000000000000000123",
      messages: [
        { _id: "65f000000000000000000701", role: "user", content: "How does auth work?" },
        { _id: "65f000000000000000000702", role: "assistant", content: "Auth uses JWT." },
      ],
    };
  };

  t.after(() => {
    ChatSession.findOneAndUpdate = origFindOneAndUpdate;
  });

  const upResponse = createResponse();
  await submitMessageFeedback(
    {
      user: { user_id: "65f000000000000000000001" },
      params: {
        sessionId: "65f000000000000000000789",
        messageId: "65f000000000000000000702",
      },
      body: { feedback: "up" },
    },
    upResponse
  );

  assert.equal(upResponse.statusCode, 200);
  assert.equal(upResponse.body.feedback, "up");
  assert.equal(upResponse.body.trained, true);
  assert.equal(capturedUpdates[0].$set["messages.$.feedback"], "up");

  const downResponse = createResponse();
  await submitMessageFeedback(
    {
      user: { user_id: "65f000000000000000000001" },
      params: {
        sessionId: "65f000000000000000000789",
        messageId: "65f000000000000000000702",
      },
      body: {
        feedback: "down",
        reason: "Missed README / code",
        report: "Should also explain GitHub OAuth flow.",
      },
    },
    downResponse
  );

  assert.equal(downResponse.statusCode, 200);
  assert.equal(downResponse.body.feedback, "down");
  assert.equal(downResponse.body.feedbackReason, "Missed README / code");
  assert.equal(downResponse.body.feedbackReport, "Should also explain GitHub OAuth flow.");
  assert.equal(downResponse.body.trained, true);
  assert.equal(capturedUpdates[1].$set["messages.$.feedbackReason"], "Missed README / code");
  assert.equal(
    capturedUpdates[1].$set["messages.$.feedbackReport"],
    "Should also explain GitHub OAuth flow."
  );
});
