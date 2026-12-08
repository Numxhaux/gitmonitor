const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const axios = require("axios");
const { streamNvidiaCompletion } = require("../src/services/activity-analysis.service");

const originalPost = axios.post;

test.after(() => {
  axios.post = originalPost;
});

const createStreamRequest = (responseText, onDelta = () => {}) => {
  const stream = new PassThrough();
  axios.post = async () => ({ data: stream });
  const result = streamNvidiaCompletion({
    url: "https://provider.test/chat/completions",
    payload: {},
    apiKey: "test-key",
    onDelta,
  });
  stream.end(responseText);
  return result;
};

test("keeps the final SSE data line when the provider omits its trailing newline", async () => {
  const deltas = [];
  const answer = await createStreamRequest(
    [
      'data: {"choices":[{"delta":{"content":"Retrieval-Augment"},"finish_reason":null}]}',
      'data: {"choices":[{"delta":{"content":"ed Generation."},"finish_reason":"stop"}]}',
    ].join("\n"),
    (delta) => deltas.push(delta)
  );

  assert.equal(answer, "Retrieval-Augmented Generation.");
  assert.deepEqual(deltas, ["Retrieval-Augment", "ed Generation."]);
});

test("rejects provider streams that end without a completion marker", async () => {
  await assert.rejects(
    createStreamRequest('data: {"choices":[{"delta":{"content":"partial"},"finish_reason":null}]}'),
    { code: "AI_STREAM_INCOMPLETE" }
  );
});

test("rejects provider answers stopped by the output limit", async () => {
  await assert.rejects(
    createStreamRequest('data: {"choices":[{"delta":{},"finish_reason":"length"}]}'),
    { code: "AI_OUTPUT_INCOMPLETE" }
  );
});
