const test = require("node:test");
const assert = require("node:assert/strict");
const Event = require("../src/models/Events.models");
const githubService = require("../src/services/github.service");

test("isFailedDelivery and isWithinMaxAge filter missed webhook candidates accurately", () => {
  const {
    isFailedDelivery,
    isWithinMaxAge,
  } = require("../src/services/webhookRecovery.service");

  assert.equal(isFailedDelivery({ id: 1, event: "ping", status: "OK", status_code: 200 }), false);
  assert.equal(isFailedDelivery({ id: 2, event: "push", status: "OK", status_code: 200 }), false);
  assert.equal(isFailedDelivery({ id: 3, event: "push", status: "timed_out", status_code: 0 }), true);
  assert.equal(isFailedDelivery({ id: 4, event: "pull_request", status: "Internal Server Error", status_code: 502 }), true);

  const now = Date.now();
  assert.equal(isWithinMaxAge(new Date(now - 2 * 60 * 60 * 1000).toISOString(), 48, now), true);
  assert.equal(isWithinMaxAge(new Date(now - 72 * 60 * 60 * 1000).toISOString(), 48, now), false);
});

test("recoverMissedWebhooksForRepository redelivers only missed failed deliveries not in MongoDB", async (t) => {
  const origGetDeliveries = githubService.getGithubWebhookDeliveries;
  const origRedeliver = githubService.redeliverGithubWebhookDelivery;
  const origEventFind = Event.find;
  const redeliveredIds = [];

  githubService.getGithubWebhookDeliveries = async () => [
    {
      id: 101,
      guid: "guid-already-ok",
      event: "push",
      status: "OK",
      status_code: 200,
      delivered_at: new Date().toISOString(),
    },
    {
      id: 102,
      guid: "guid-already-recovered",
      event: "push",
      status: "timed_out",
      status_code: 0,
      delivered_at: new Date().toISOString(),
    },
    {
      id: 103,
      guid: "guid-missed-sleep",
      event: "push",
      status: "timed_out",
      status_code: 0,
      delivered_at: new Date().toISOString(),
    },
    {
      id: 104,
      guid: "guid-too-old",
      event: "issues",
      status: "502",
      status_code: 502,
      delivered_at: new Date(Date.now() - 96 * 60 * 60 * 1000).toISOString(),
    },
  ];

  githubService.redeliverGithubWebhookDelivery = async ({ deliveryId }) => {
    redeliveredIds.push(deliveryId);
  };

  Event.find = () => ({
    select() {
      return this;
    },
    lean: async () => [{ deliveryId: "guid-already-recovered" }],
  });

  const servicePath = require.resolve("../src/services/webhookRecovery.service");
  delete require.cache[servicePath];
  const { recoverMissedWebhooksForRepository } = require(servicePath);

  t.after(() => {
    githubService.getGithubWebhookDeliveries = origGetDeliveries;
    githubService.redeliverGithubWebhookDelivery = origRedeliver;
    Event.find = origEventFind;
    delete require.cache[servicePath];
  });

  const result = await recoverMissedWebhooksForRepository({
    repository: {
      _id: "65f000000000000000000123",
      owner: { username: "ragul023" },
      name: "gitmonitor",
      webhookId: 999,
      monitoringEnabled: true,
    },
    accessToken: "github-token",
  });

  assert.equal(result.checked, 4);
  assert.equal(result.missed, 1);
  assert.equal(result.redelivered, 1);
  assert.deepEqual(redeliveredIds, [103]);
});
