const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const Event = require("../src/models/Events.models");
const Commit = require("../src/models/Commit.model");
const Branch = require("../src/models/Branch.model");
const BranchCommit = require("../src/models/BranchCommit.model");
const {
  analyzeRepositoryActivity,
  buildActivityAnalytics,
  chatGeneralAssistant,
  runAgenticToolChat,
} = require("../src/services/activity-analysis.service");

const originalMethods = {
  eventAggregate: Event.aggregate,
  commitAggregate: Commit.aggregate,
  branchAggregate: Branch.aggregate,
  branchCommitAggregate: BranchCommit.aggregate,
  axiosPost: axios.post,
};
const originalEnv = {
  apiKey: process.env.NVIDIA_API_KEY,
  apiBaseUrl: process.env.NVIDIA_API_BASE_URL,
  chatModel: process.env.NVIDIA_CHAT_MODEL,
};

test.after(() => {
  Event.aggregate = originalMethods.eventAggregate;
  Commit.aggregate = originalMethods.commitAggregate;
  Branch.aggregate = originalMethods.branchAggregate;
  BranchCommit.aggregate = originalMethods.branchCommitAggregate;
  axios.post = originalMethods.axiosPost;
  for (const [name, value] of Object.entries({
    NVIDIA_API_KEY: originalEnv.apiKey,
    NVIDIA_API_BASE_URL: originalEnv.apiBaseUrl,
    NVIDIA_CHAT_MODEL: originalEnv.chatModel,
  })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("builds activity metrics from grouped event and commit buckets", () => {
  const analytics = buildActivityAnalytics({
    startDate: new Date("2026-11-08T00:00:00.000Z"),
    endDate: new Date("2026-12-07T23:59:59.999Z"),
    eventBuckets: [
      {
        _id: { day: "2026-12-06", eventType: "push" },
        count: 2,
        pushReportedCommitCount: 5,
      },
      {
        _id: { day: "2026-12-07", eventType: "issues" },
        count: 1,
        pushReportedCommitCount: 0,
      },
    ],
    commitBuckets: [
      { _id: { day: "2026-12-06", weekday: 1, hour: 15 }, count: 3 },
      { _id: { day: "2026-12-07", weekday: 2, hour: 16 }, count: 1 },
    ],
    branchCountBuckets: [{ branchCount: 7 }],
    branchHistoryBuckets: [{
      uniqueCommits: [{ count: 24 }],
      branches: [{ branchName: "main", commitCount: 15 }],
      contributors: [{ username: "top-dev", name: "Top Dev", commitCount: 12 }],
      historicalCommitTiming: [
        { _id: { weekday: 3, hour: 10 }, count: 9 },
      ],
    }],
    branchSyncStatus: "completed",
  });

  assert.equal(analytics.eventCount, 3);
  assert.equal(analytics.commitCount, 4);
  assert.equal(analytics.pushReportedCommitCount, 5);
  assert.equal(analytics.eventsByDay.length, 30);
  assert.equal(analytics.peakCommitWeekday, "Sunday");
  assert.equal(analytics.peakCommitUtcHour, 15);
  assert.equal(analytics.branchCount, 7);
  assert.equal(analytics.historicalBranchCommitCount, 24);
  assert.equal(analytics.topBranches[0].branch, "main");
  assert.equal(analytics.topContributors[0].contributor, "top-dev");
  assert.equal(analytics.historicalPeakCommitWeekday, "Tuesday");
  assert.equal(analytics.historicalPeakCommitUtcHour, 10);
});

test("uses hosted NVIDIA for private-repository file context and activity analytics", async () => {
  const repositoryId = "65f000000000000000000123";
  const captured = {};
  let eventAggregateCalls = 0;
  Event.aggregate = async (pipeline) => {
    eventAggregateCalls += 1;
    if (eventAggregateCalls === 1) {
      captured.eventPipeline = pipeline;
      return [{
        _id: { day: "2026-12-06", eventType: "push" },
        count: 2,
        pushReportedCommitCount: 5,
      }];
    }
    captured.allTimeEventPipeline = pipeline;
    return [{
      _id: {
        eventType: "push",
        action: "unspecified",
        state: "unspecified",
        merged: false,
      },
      count: 4,
      pushReportedCommitCount: 8,
    }];
  };
  Commit.aggregate = async (pipeline) => {
    captured.commitPipeline = pipeline;
    return [
      { _id: { day: "2026-12-06", weekday: 1, hour: 15 }, count: 3 },
    ];
  };
  Branch.aggregate = async () => [{ branchCount: 7 }];
  BranchCommit.aggregate = async (pipeline) => {
    captured.branchCommitPipeline = pipeline;
    return [{
      uniqueCommits: [{ count: 24 }],
      branches: [{ branchName: "main", commitCount: 15 }],
      contributors: [
        { username: "top-dev", name: "Top Dev", commitCount: 12 },
      ],
    }];
  };
  axios.post = async (url, payload, options) => {
    captured.url = url;
    captured.payload = payload;
    captured.options = options;
    return { data: { choices: [{ message: { content: "Activity is concentrated on Sunday." } }] } };
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";
  process.env.NVIDIA_API_BASE_URL = "https://integrate.api.nvidia.com/v1";
  process.env.NVIDIA_CHAT_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";

  const result = await analyzeRepositoryActivity({
    repositoryId,
    question: "Analyze commit timing. api_key=sk-abcdefghijklmnopqrstuvwxyz012345",
    branchSyncStatus: "completed",
    repositoryContext: [
      { path: "README.md", content: "Project overview and setup instructions." },
      { path: "backend/test/ai.test.js", content: "Tests contributor analytics." },
    ],
    now: new Date("2026-12-07T12:00:00.000Z"),
  });
  const sentUserMessage = captured.payload.messages.find(
    (message) => message.role === "user"
  ).content;

  assert.equal(result.answer, "Activity is concentrated on Sunday.");
  assert.equal(result.analytics.eventCount, 2);
  assert.equal(result.analytics.allTimeEventCount, 4);
  assert.equal(result.analytics.commitCount, 3);
  assert.equal(result.analytics.branchCount, 7);
  assert.equal(result.analytics.historicalBranchCommitCount, 24);
  assert.equal(result.analytics.topBranches[0].branch, "main");
  assert.equal(result.analytics.topContributors[0].contributor, "top-dev");
  assert.equal(captured.url, "https://integrate.api.nvidia.com/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer test-nvidia-api-key");
  assert.match(sentUserMessage, /eventCountsByType/);
  assert.match(sentUserMessage, /allTimeEventBreakdown/);
  assert.match(sentUserMessage, /commitsByDay/);
  assert.match(sentUserMessage, /top-dev/);
  assert.match(sentUserMessage, /Project overview and setup instructions/);
  assert.match(sentUserMessage, /backend\/test\/ai\.test\.js/);
  assert.doesNotMatch(sentUserMessage, /sk-abcdefghijklmnopqrstuvwxyz/);
  assert.doesNotMatch(sentUserMessage, /private-repo|sha-[a-f0-9]+/i);
  assert.doesNotMatch(JSON.stringify(captured.eventPipeline), /actorId|title|branch|message|url/i);
  assert.doesNotMatch(JSON.stringify(captured.allTimeEventPipeline), /actorId|title|branch|message|url/i);
  assert.doesNotMatch(JSON.stringify(captured.commitPipeline), /sha|author|message|file|branch/i);
  assert.doesNotMatch(JSON.stringify(captured.branchCommitPipeline), /message|url|avatar|email/i);
});

test("does not call NVIDIA when there is no stored activity in the period", async () => {
  let providerCalled = false;
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [];
  BranchCommit.aggregate = async () => [{
    uniqueCommits: [],
    contributors: [],
  }];
  axios.post = async () => {
    providerCalled = true;
    throw new Error("NVIDIA should not be called");
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "Summarize activity",
    branchSyncStatus: "completed",
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(providerCalled, false);
  assert.equal(result.analytics.eventCount, 0);
  assert.equal(result.analytics.commitCount, 0);
  assert.match(result.answer, /no stored webhook events, commit timestamps, or branch records/i);
});

test("returns a labeled local summary when NVIDIA rejects the key", async () => {
  Event.aggregate = async () => [{
    _id: { day: "2026-12-06", eventType: "push" },
    count: 2,
    pushReportedCommitCount: 3,
  }];
  Commit.aggregate = async () => [
    { _id: { day: "2026-12-06", weekday: 1, hour: 15 }, count: 3 },
  ];
  Branch.aggregate = async () => [{ branchCount: 5 }];
  BranchCommit.aggregate = async () => [{
    uniqueCommits: [{ count: 12 }],
    branches: [{ branchName: "main", commitCount: 8 }],
    contributors: [{ username: "top-dev", commitCount: 7 }],
  }];
  axios.post = async () => {
    throw Object.assign(new Error("Unauthorized"), {
      response: { status: 401 },
    });
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "Summarize branch and contributor activity.",
    branchSyncStatus: "completed",
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(result.analysisMode, "local-fallback");
  assert.match(result.warning, /rejected the configured API key/i);
  assert.match(result.answer, /5 synced branches/);
  assert.match(result.answer, /main \(8\)/);
  assert.match(result.answer, /top-dev \(7\)/);
});

test("answers from stored analytics when no NVIDIA key is configured", async () => {
  let providerCalled = false;
  Event.aggregate = async () => [{
    _id: { day: "2026-12-06", eventType: "push" },
    count: 1,
    pushReportedCommitCount: 2,
  }];
  Commit.aggregate = async () => [
    { _id: { day: "2026-12-06", weekday: 1, hour: 15 }, count: 2 },
  ];
  Branch.aggregate = async () => [{ branchCount: 3 }];
  BranchCommit.aggregate = async () => [{
    uniqueCommits: [{ count: 5 }],
    branches: [{ branchName: "main", commitCount: 3 }],
    contributors: [{ username: "contributor", commitCount: 4 }],
  }];
  axios.post = async () => {
    providerCalled = true;
    throw new Error("NVIDIA should not be called without a key");
  };
  delete process.env.NVIDIA_API_KEY;

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "How many branches are there?",
    branchSyncStatus: "completed",
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(providerCalled, false);
  assert.equal(result.analysisMode, "local-fallback");
  assert.match(result.warning, /NVIDIA_API_KEY is not configured/);
  assert.match(result.answer, /3 synced branches/);
});

test("answers top contributor questions directly from synced commit totals", async () => {
  let providerCalled = false;
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [{ branchCount: 2 }];
  BranchCommit.aggregate = async () => [{
    uniqueCommits: [{ count: 8 }],
    branches: [],
    contributors: [
      { username: "top-dev", commitCount: 5 },
      { username: "other-dev", commitCount: 3 },
    ],
  }];
  axios.post = async () => {
    providerCalled = true;
    throw new Error("A ranking should use stored exact totals");
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "Who is the top contributor?",
    branchSyncStatus: "completed",
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(providerCalled, false);
  assert.equal(result.analysisMode, "local");
  assert.match(result.answer, /top-dev with 5 unique commits/);
});

test("uses retrieved repository files even when activity analytics are empty", async () => {
  let providerCalled = false;
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [];
  BranchCommit.aggregate = async () => [{ uniqueCommits: [], contributors: [] }];
  axios.post = async (_url, payload) => {
    providerCalled = true;
    const userMessage = payload.messages.find((message) => message.role === "user").content;
    assert.match(userMessage, /README setup details/);
    return { data: { choices: [{ message: { content: "The README describes setup." } }] } };
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "How do I set up this project?",
    branchSyncStatus: "completed",
    repositoryContext: [{ path: "README.md", content: "README setup details" }],
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(providerCalled, true);
  assert.equal(result.answer, "The README describes setup.");
});

test("handles general OpenAI-style chat with history and no repository analytics", async () => {
  let capturedPayload;
  axios.post = async (_url, payload) => {
    capturedPayload = payload;
    return {
      data: { choices: [{ message: { content: "A webhook is an HTTP callback." } }] },
    };
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await chatGeneralAssistant({
    question: "Explain it simply",
    history: [
      { role: "user", content: "What is a webhook?" },
      { role: "assistant", content: "A webhook sends HTTP POST notifications." },
    ],
  });

  assert.equal(result.mode, "general");
  assert.equal(result.analytics, null);
  assert.deepEqual(result.sources, []);
  assert.equal(result.answer, "A webhook is an HTTP callback.");
  assert.equal(capturedPayload.messages.length, 4);
  assert.equal(capturedPayload.messages[1].content, "What is a webhook?");
  assert.equal(capturedPayload.messages[3].content, "Explain it simply");
});

test("agentic tool chat answers general queries without calling tools and invokes stats tools when needed", async () => {
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  // Case 1: LLM answers directly without calling tools -> general mode.
  axios.post = async () => ({
    data: { choices: [{ message: { content: "Docker packages apps in containers." } }] },
  });
  const generalResult = await runAgenticToolChat({
    repository: { _id: "65f000000000000000000123", name: "gitmonitor", branchSyncStatus: "completed" },
    question: "What is Docker?",
  });
  assert.equal(generalResult.mode, "general");
  assert.equal(generalResult.usedTools, false);
  assert.equal(generalResult.analytics, null);

  // Case 2: LLM calls get_repository_statistics -> rag mode with analytics.
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [{ branchCount: 4 }];
  BranchCommit.aggregate = async () => [{ uniqueCommits: [{ count: 10 }], branches: [], contributors: [] }];

  let callCount = 0;
  axios.post = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        data: {
          choices: [{
            message: {
              role: "assistant",
              tool_calls: [{
                id: "call_1",
                type: "function",
                function: { name: "get_repository_statistics", arguments: "{}" },
              }],
            },
          }],
        },
      };
    }
    return {
      data: { choices: [{ message: { content: "The repository has 4 branches and 10 historical commits." } }] },
    };
  };

  const toolResult = await runAgenticToolChat({
    repository: { _id: "65f000000000000000000123", name: "gitmonitor", branchSyncStatus: "completed" },
    question: "How active has this been?",
  });
  assert.equal(toolResult.mode, "rag");
  assert.equal(toolResult.usedTools, true);
  assert.equal(toolResult.analytics.branchCount, 4);
  assert.match(toolResult.answer, /4 branches/);
});

test("returns insufficient repository knowledge when non-stats question has no repo context", async () => {
  let providerCalled = false;
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [{ branchCount: 2 }];
  BranchCommit.aggregate = async () => [{ uniqueCommits: [{ count: 5 }], branches: [], contributors: [] }];
  axios.post = async () => {
    providerCalled = true;
    throw new Error("Should not call NVIDIA when context is empty");
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "How does Stripe billing work?",
    branchSyncStatus: "completed",
    ragChunks: [],
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(providerCalled, false);
  assert.match(result.answer, /Not sufficient knowledge from your repository/i);
  assert.doesNotMatch(result.answer, /NVIDIA analysis is unavailable/i);
});

test("never exposes NVIDIA unavailable message when non-stats question falls back without matching docs", async () => {
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [{ branchCount: 1 }];
  BranchCommit.aggregate = async () => [{ uniqueCommits: [{ count: 1 }], branches: [], contributors: [] }];
  axios.post = async () => {
    throw Object.assign(new Error("Service unavailable"), { response: { status: 503 } });
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "How does Kubernetes billing work?",
    branchSyncStatus: "completed",
    ragChunks: [{ sourceType: "file", path: "README.md", content: "Monitors GitHub webhooks." }],
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.match(result.answer, /Not sufficient knowledge from your repository/i);
  assert.doesNotMatch(result.answer, /NVIDIA/i);
});

test("passes user feedback training corrections and verified examples into repository analysis", async () => {
  Event.aggregate = async () => [];
  Commit.aggregate = async () => [];
  Branch.aggregate = async () => [];
  BranchCommit.aggregate = async () => [{ uniqueCommits: [], contributors: [] }];

  let capturedPayload = null;
  axios.post = async (_url, payload) => {
    capturedPayload = payload;
    return { data: { choices: [{ message: { content: "Auth uses JWT and GitHub OAuth." } }] } };
  };
  process.env.NVIDIA_API_KEY = "test-nvidia-api-key";

  const result = await analyzeRepositoryActivity({
    repositoryId: "65f000000000000000000123",
    question: "How does auth work?",
    branchSyncStatus: "completed",
    ragChunks: [{ sourceType: "file", path: "README.md", content: "Auth uses JWT and GitHub OAuth." }],
    userMemories: [
      { memoryType: "feedback_up", content: "Confirmed helpful setup answer." },
      { memoryType: "feedback_correction", content: "Include GitHub OAuth callback details." },
    ],
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  const userMsg = capturedPayload.messages.find((m) => m.role === "user").content;
  assert.equal(result.answer, "Auth uses JWT and GitHub OAuth.");
  assert.match(userMsg, /userFeedbackTraining/);
  assert.match(userMsg, /verified_correct/);
  assert.match(userMsg, /user_correction/);
  assert.match(userMsg, /Include GitHub OAuth callback details/);
});
