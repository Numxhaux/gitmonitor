const test = require("node:test");
const assert = require("node:assert/strict");
const githubService = require("../src/services/github.service");

const originalMethods = {
  getGithubRepositoryTree: githubService.getGithubRepositoryTree,
  getGithubFileContent: githubService.getGithubFileContent,
};

const tree = [
  { type: "blob", path: "README.md", size: 100 },
  { type: "blob", path: "backend/test/ai.test.js", size: 200 },
  { type: "blob", path: "backend/src/activity.js", size: 300 },
  { type: "blob", path: ".env", size: 30 },
  { type: "blob", path: "package-lock.json", size: 1000 },
  { type: "blob", path: "node_modules/example/README.md", size: 100 },
];

test.after(() => {
  githubService.getGithubRepositoryTree = originalMethods.getGithubRepositoryTree;
  githubService.getGithubFileContent = originalMethods.getGithubFileContent;
});

test("retrieves README, tests, and query-relevant files while excluding secrets", async () => {
  const requestedPaths = [];
  githubService.getGithubRepositoryTree = async (options) => {
    assert.deepEqual(options, {
      accessToken: "github-token",
      owner: "owner",
      repository: "private-repo",
      ref: "main",
    });
    return { tree };
  };
  githubService.getGithubFileContent = async ({ path }) => {
    requestedPaths.push(path);
    if (path === "README.md") {
      return '{"NVIDIA_API_KEY":"sk-abcdefghijklmnopqrstuvwxyz012345"}';
    }
    return `Contents of ${path}`;
  };
  delete require.cache[require.resolve("../src/services/repository-context.service")];
  const { getRepositoryContext } = require("../src/services/repository-context.service");

  const context = await getRepositoryContext({
    accessToken: "github-token",
    owner: "owner",
    repository: "private-repo",
    ref: "main",
    question: "How is activity analyzed?",
  });

  assert.deepEqual(requestedPaths, [
    "README.md",
    "backend/test/ai.test.js",
    "backend/src/activity.js",
  ]);
  assert.doesNotMatch(context[0].content, /sk-abcdefghijklmnopqrstuvwxyz/);
  assert.match(context[0].content, /\[REDACTED\]/);
  assert.equal(context.length, 3);
});

test("selects only bounded text files and avoids credential or generated paths", () => {
  const { selectFiles } = require("../src/services/repository-context.service");
  const files = Array.from({ length: 20 }, (_, index) => ({
    type: "blob",
    path: `src/contributor-${index}.js`,
    size: 100,
  }));
  files.push(
    { type: "blob", path: ".env.production", size: 40 },
    { type: "blob", path: ".npmrc", size: 40 },
    { type: "blob", path: "credentials.json", size: 50 },
    { type: "blob", path: "dist/README.md", size: 100 },
    { type: "blob", path: "image.png", size: 100 },
    { type: "blob", path: "package-lock.json", size: 1000 }
  );

  const selected = selectFiles(files, "Who is contributor package?");

  assert.equal(selected.length, 10);
  assert.ok(selected.every((file) => file.path.startsWith("src/contributor-")));
  assert.ok(!selected.some((file) => /\.env|\.npmrc|credentials|dist\/|\.png|lock/i.test(file.path)));
});

test("requires a GitHub token before attempting private repository access", async () => {
  const { getRepositoryContext } = require("../src/services/repository-context.service");

  await assert.rejects(
    getRepositoryContext({
      owner: "owner",
      repository: "private-repo",
      ref: "main",
      private: true,
      question: "Summarize the README",
    }),
    {
      statusCode: 409,
      message: "Connect or reconnect GitHub to grant access to this private repository.",
    }
  );
});
