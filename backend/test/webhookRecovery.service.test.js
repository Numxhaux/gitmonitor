const test = require("node:test");
const assert = require("node:assert/strict");
const Event = require("../src/models/Events.models");
const githubService = require("../src/services/github.service");
const eventDispatcher = require("../src/services/eventdispatcher.service");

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

test("recoverMissedWebhooksForRepository fetches and dispatches missing deliveries directly into MongoDB", async (t) => {
  const origGetDeliveries = githubService.getGithubWebhookDeliveries;
  const origGetDeliveryDetails = githubService.getGithubWebhookDeliveryDetails;
  const origRedeliver = githubService.redeliverGithubWebhookDelivery;
  const origDispatch = eventDispatcher.dispatch;
  const origEventFind = Event.find;
  const dispatched = [];

  githubService.getGithubWebhookDeliveries = async () => [
    {
      id: 101,
      guid: "guid-already-stored",
      event: "push",
      status: "OK",
      status_code: 200,
      delivered_at: new Date().toISOString(),
    },
    {
      id: 102,
      guid: "guid-missed-issue",
      event: "issues",
      status: "timed_out",
      status_code: 0,
      delivered_at: new Date().toISOString(),
    },
    {
      id: 103,
      guid: "guid-old-url-ok",
      event: "push",
      status: "OK",
      status_code: 200,
      delivered_at: new Date().toISOString(),
    },
    {
      id: 104,
      guid: "guid-too-old",
      event: "issues",
      status: "502",
      status_code: 502,
      delivered_at: new Date(Date.now() - 200 * 60 * 60 * 1000).toISOString(),
    },
  ];

  githubService.getGithubWebhookDeliveryDetails = async ({ deliveryId }) => ({
    id: deliveryId,
    guid: deliveryId === 102 ? "guid-missed-issue" : "guid-old-url-ok",
    event: deliveryId === 102 ? "issues" : "push",
    request: { payload: { action: "opened", repository: { id: 1 } } },
  });

  githubService.redeliverGithubWebhookDelivery = async () => {
    throw new Error("Should not fall back to redelivery when payload is returned");
  };

  eventDispatcher.dispatch = async (eventName, payload, deliveryId) => {
    dispatched.push({ eventName, deliveryId, hasPayload: Boolean(payload) });
    return { _id: "evt" };
  };

  Event.find = () => ({
    select() {
      return this;
    },
    lean: async () => [{ deliveryId: "guid-already-stored" }],
  });

  const servicePath = require.resolve("../src/services/webhookRecovery.service");
  delete require.cache[servicePath];
  const { recoverMissedWebhooksForRepository } = require(servicePath);

  t.after(() => {
    githubService.getGithubWebhookDeliveries = origGetDeliveries;
    githubService.getGithubWebhookDeliveryDetails = origGetDeliveryDetails;
    githubService.redeliverGithubWebhookDelivery = origRedeliver;
    eventDispatcher.dispatch = origDispatch;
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
  assert.equal(result.missed, 2);
  assert.equal(result.recovered, 2);
  assert.equal(result.redelivered, 0);
  assert.deepEqual(
    dispatched.map((d) => ({ eventName: d.eventName, deliveryId: d.deliveryId })),
    [
      { eventName: "issues", deliveryId: "guid-missed-issue" },
      { eventName: "push", deliveryId: "guid-old-url-ok" },
    ]
  );
});
