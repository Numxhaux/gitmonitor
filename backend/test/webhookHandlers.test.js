const test = require("node:test");
const assert = require("node:assert/strict");

const Event = require("../src/models/Events.models");
const GitHubActor = require("../src/models/GitHubActor.model");
const Repository = require("../src/models/Repository.model");
const pullHandler = require("../src/handlers/pull.Handler");
const issueHandler = require("../src/handlers/issue.Handler");

test("issue and pull request deliveries upsert by GitHub delivery ID", async (t) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        actorFindOneAndUpdate: GitHubActor.findOneAndUpdate,
        eventFindOneAndUpdate: Event.findOneAndUpdate,
    };

    t.after(() => {
        Repository.findOne = originals.repositoryFindOne;
        GitHubActor.findOneAndUpdate = originals.actorFindOneAndUpdate;
        Event.findOneAndUpdate = originals.eventFindOneAndUpdate;
    });

    const repository = { _id: "repository-id" };
    const actor = { _id: "actor-id" };
    const savedEvent = { _id: "event-id" };
    const deliveries = [];

    Repository.findOne = async () => repository;
    GitHubActor.findOneAndUpdate = async () => actor;
    Event.findOneAndUpdate = async (filter, update, options) => {
        deliveries.push({ filter, update, options });
        return savedEvent;
    };

    const cases = [
        {
            handler: pullHandler,
            eventType: "pull_request",
            payload: {
                repository: { id: 123, full_name: "owner/repo" },
                sender: { id: 77, login: "contributor" },
                action: "opened",
                pull_request: {
                    number: 42,
                    title: "Add feature",
                    body: "Closes #12",
                    state: "open",
                    user: { login: "pr-author" },
                    head: { ref: "contributor/feature" },
                    base: { ref: "main" },
                },
            },
        },
        {
            handler: issueHandler,
            eventType: "issues",
            payload: {
                repository: { id: 123, full_name: "owner/repo" },
                sender: { id: 77, login: "contributor" },
                action: "opened",
                issue: { number: 12, title: "Found a bug", state: "open" },
            },
        },
    ];

    for (const { handler, eventType, payload } of cases) {
        const first = await handler(payload, "delivery-id");
        const retry = await handler(payload, "delivery-id");

        assert.equal(first, savedEvent);
        assert.equal(retry, savedEvent);
        assert.deepEqual(deliveries.at(-1).filter, { deliveryId: "delivery-id" });
        assert.equal(deliveries.at(-1).update.$setOnInsert.eventType, eventType);
        assert.equal(deliveries.at(-1).options.upsert, true);
        assert.equal(deliveries.at(-1).options.new, true);
        if (eventType === "pull_request") {
            const pullRequestEvent = deliveries.at(-1).update.$setOnInsert;
            assert.equal(pullRequestEvent.branch, "contributor/feature");
            assert.equal(pullRequestEvent.baseBranch, "main");
            assert.equal(pullRequestEvent.pullRequestAuthor, "pr-author");
            assert.equal(pullRequestEvent.bodySnippet, "Closes #12");
        }
    }

    assert.equal(deliveries.length, 4);
});
