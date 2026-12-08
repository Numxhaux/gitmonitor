const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const User = require("../src/models/User.model");
const githubService = require("../src/services/github.service");

const originalMethods = {
  userFindOne: User.findOne,
  userFindByIdAndUpdate: User.findByIdAndUpdate,
  getGithubAccessToken: githubService.getGithubAccessToken,
  getGithubUser: githubService.getGithubUser,
  getGithubEmail: githubService.getGithubEmail,
};
const originalEnv = {
  jwtSecret: process.env.JWT_SECRET_KEY,
  githubClientId: process.env.GITHUB_CLIENT_ID,
  githubCallbackUrl: process.env.GITHUB_CALLBACK_URL,
  frontendUrl: process.env.FRONTEND_URL,
};

process.env.JWT_SECRET_KEY = "test-jwt-secret";
process.env.GITHUB_CLIENT_ID = "test-github-client-id";
process.env.GITHUB_CALLBACK_URL =
  "https://api.example.com/api/auth/github/callback";
process.env.FRONTEND_URL = "https://app.example.com";

User.findOne = async () => null;
User.findByIdAndUpdate = async () => {};
githubService.getGithubAccessToken = async () => "github-access-token";
githubService.getGithubUser = async () => ({
  id: 123,
  login: "octocat",
  avatar_url: "https://github.com/images/error/octocat_happy.gif",
  html_url: "https://github.com/octocat",
});
githubService.getGithubEmail = async () => "octocat@example.com";
delete require.cache[require.resolve("../src/controllers/auth.controller")];
const { githubAuth, githubCallback } = require("../src/controllers/auth.controller");

test.after(() => {
  User.findOne = originalMethods.userFindOne;
  User.findByIdAndUpdate = originalMethods.userFindByIdAndUpdate;
  githubService.getGithubAccessToken = originalMethods.getGithubAccessToken;
  githubService.getGithubUser = originalMethods.getGithubUser;
  githubService.getGithubEmail = originalMethods.getGithubEmail;
  for (const [name, value] of Object.entries({
    JWT_SECRET_KEY: originalEnv.jwtSecret,
    GITHUB_CLIENT_ID: originalEnv.githubClientId,
    GITHUB_CALLBACK_URL: originalEnv.githubCallbackUrl,
    FRONTEND_URL: originalEnv.frontendUrl,
  })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  delete require.cache[require.resolve("../src/controllers/auth.controller")];
});

const createResponse = () => ({
  body: null,
  redirectUrl: null,
  json(body) {
    this.body = body;
    return this;
  },
  redirect(url) {
    this.redirectUrl = url;
    return this;
  },
});

test("uses signed OAuth state without relying on a cross-site cookie", async () => {
  const startResponse = createResponse();
  githubAuth({ user: { user_id: "monitor-user-id" } }, startResponse);

  const authorizationUrl = new URL(startResponse.body.url);
  const state = authorizationUrl.searchParams.get("state");
  const decodedState = jwt.verify(state, process.env.JWT_SECRET_KEY);
  assert.equal(authorizationUrl.searchParams.get("redirect_uri"), process.env.GITHUB_CALLBACK_URL);
  assert.equal(decodedState.user_id, "monitor-user-id");
  assert.equal(decodedState.purpose, "github_oauth");
  assert.ok(decodedState.nonce);

  let updatedUser;
  User.findByIdAndUpdate = async (userId, update) => {
    updatedUser = { userId, update };
  };
  const callbackResponse = createResponse();
  await githubCallback(
    { query: { code: "authorization-code", state } },
    callbackResponse
  );

  assert.equal(callbackResponse.redirectUrl, "https://app.example.com/dashboard");
  assert.equal(updatedUser.userId, "monitor-user-id");
  assert.equal(updatedUser.update.githubAccessToken, "github-access-token");
});

test("rejects expired or invalid OAuth state", async () => {
  const response = createResponse();

  await githubCallback({ query: { code: "authorization-code", state: "invalid" } }, response);

  assert.equal(
    response.redirectUrl,
    "https://app.example.com/connect-github?error=session_expired"
  );
});
