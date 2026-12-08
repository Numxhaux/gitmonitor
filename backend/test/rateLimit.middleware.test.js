const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("../src/middleware/rateLimit.middleware");

const createMockRes = () => {
  const headers = {};
  return {
    statusCode: 200,
    body: null,
    headers,
    setHeader(name, value) {
      headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
};

test("enforces per-user rate limit and returns 429 with Retry-After", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2 });
  let nextCalls = 0;

  for (let i = 0; i < 2; i += 1) {
    const res = createMockRes();
    limiter({ user: { user_id: "user-1" } }, res, () => {
      nextCalls += 1;
    });
    assert.equal(res.statusCode, 200);
  }
  assert.equal(nextCalls, 2);

  const blockedRes = createMockRes();
  limiter({ user: { user_id: "user-1" } }, blockedRes, () => {
    nextCalls += 1;
  });
  assert.equal(blockedRes.statusCode, 429);
  assert.equal(blockedRes.headers["X-RateLimit-Remaining"], "0");
  assert.ok(Number(blockedRes.headers["Retry-After"]) >= 1);
  assert.equal(nextCalls, 2);

  // Separate user has an independent bucket.
  const otherRes = createMockRes();
  limiter({ user: { user_id: "user-2" } }, otherRes, () => {
    nextCalls += 1;
  });
  assert.equal(otherRes.statusCode, 200);
  assert.equal(nextCalls, 3);
});
