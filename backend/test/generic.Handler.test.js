const test = require("node:test");
const assert = require("node:assert/strict");

const Event = require("../src/models/Events.models");
const GitHubActor = require("../src/models/GitHubActor.model");
const Repository = require("../src/models/Repository.model");
const eventDispatcher = require("../src/services/eventdispatcher.service");

test("stores repository webhook events outside push, pull request, and issue types", async (t) => {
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
    let eventInsert;
    Repository.findOne = async () => repository;
    GitHubActor.findOneAndUpdate = async () => actor;
    Event.findOneAndUpdate = async (filter, update) => {
        eventInsert = { filter, data: update.$setOnInsert };
        return { _id: "event-id" };
    };

    const event = await eventDispatcher.dispatch(
        "create",
        {
            repository: { id: 123, full_name: "owner/repo" },
            sender: { id: 77, login: "contributor" },
            ref_type: "branch",
            ref: "contributor/feature",
            action: "created",
        },
        "delivery-id"
    );

    assert.equal(event._id, "event-id");
    assert.deepEqual(eventInsert.filter, { deliveryId: "delivery-id" });
    assert.equal(eventInsert.data.eventType, "create");
    assert.equal(eventInsert.data.repositoryId, repository._id);
    assert.equal(eventInsert.data.actorId, actor._id);
    assert.equal(eventInsert.data.branch, "contributor/feature");
    assert.equal(eventInsert.data.created, true);

    const ignoredPing = await eventDispatcher.dispatch(
        "ping",
        { repository: { id: 123 } },
        "ping-delivery"
    );
    assert.equal(ignoredPing, null);
});
