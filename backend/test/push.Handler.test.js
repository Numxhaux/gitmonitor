const test = require("node:test");
const assert = require("node:assert/strict");

const Commit = require("../src/models/Commit.model");
const Event = require("../src/models/Events.models");
const GitHubActor = require("../src/models/GitHubActor.model");
const Repository = require("../src/models/Repository.model");
const pushHandler = require("../src/handlers/push.Handler");

const restore = (target, key, original) => {
    target[key] = original;
};

test("stores push commits under the monitored repository and event", async (t) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        actorFindOneAndUpdate: GitHubActor.findOneAndUpdate,
        eventFindOneAndUpdate: Event.findOneAndUpdate,
        eventUpdateOne: Event.updateOne,
        commitBulkWrite: Commit.bulkWrite,
    };

    t.after(() => {
        restore(Repository, "findOne", originals.repositoryFindOne);
        restore(GitHubActor, "findOneAndUpdate", originals.actorFindOneAndUpdate);
        restore(Event, "findOneAndUpdate", originals.eventFindOneAndUpdate);
        restore(Event, "updateOne", originals.eventUpdateOne);
        restore(Commit, "bulkWrite", originals.commitBulkWrite);
    });

    const repositoryId = "repository-id";
    const eventId = "event-id";
    const actorId = "actor-id";
    const repository = { _id: repositoryId };
    const actor = { _id: actorId };
    let eventInsert;
    let commitOperations;
    let eventCompletion;

    Repository.findOne = async (filter) => {
        assert.deepEqual(filter, {
            githubId: 123,
            userId: { $exists: true, $ne: null },
            monitoringEnabled: { $ne: false },
        });
        return repository;
    };
    GitHubActor.findOneAndUpdate = async (filter, update) => {
        assert.deepEqual(filter, { githubId: 77 });
        assert.equal(update.$setOnInsert.githubId, 77);
        return actor;
    };
    Event.findOneAndUpdate = async (filter, update) => {
        assert.deepEqual(filter, { deliveryId: "delivery-id" });
        eventInsert = update.$setOnInsert;
        return { _id: eventId };
    };
    Event.updateOne = async (filter, update) => {
        eventCompletion = { filter, update };
    };
    Commit.bulkWrite = async (operations) => {
        commitOperations = operations;
    };

    const event = await pushHandler(
        {
            repository: { id: 123, full_name: "owner/repo" },
            sender: { id: 77, login: "contributor" },
            ref: "refs/heads/main",
            commits: [
                {
                    id: "commit-sha",
                    tree_id: "tree-sha",
                    message: "Add feature",
                    timestamp: "2026-01-02T03:04:05Z",
                    url: "https://github.com/owner/repo/commit/commit-sha",
                    author: { name: "Author", username: "author" },
                    committer: { name: "Committer", username: "committer" },
                    added: ["new.js"],
                    removed: [],
                    modified: ["existing.js"],
                },
            ],
            head_commit: { id: "commit-sha" },
        },
        "delivery-id"
    );

    assert.equal(eventInsert.repositoryId, repositoryId);
    assert.equal(eventInsert.actorId, actorId);
    assert.equal(eventInsert.commitCount, 1);
    assert.equal(eventInsert.status, "received");
    assert.equal(commitOperations.length, 1);
    assert.deepEqual(commitOperations[0].updateOne.filter, {
        sha: "commit-sha",
        eventId,
    });
    assert.deepEqual(commitOperations[0].updateOne.update.$set, {
        repositoryId,
        eventId,
        sha: "commit-sha",
        message: "Add feature",
        treeSha: "tree-sha",
        url: "https://github.com/owner/repo/commit/commit-sha",
        authorName: "Author",
        authorUsername: "author",
        committerName: "Committer",
        committerUsername: "committer",
        committedAt: new Date("2026-01-02T03:04:05Z"),
        addedFiles: ["new.js"],
        removedFiles: [],
        modifiedFiles: ["existing.js"],
    });
    assert.equal(eventCompletion.filter._id, eventId);
    assert.equal(eventCompletion.update.$set.status, "processed");
    assert.equal(event.status, "processed");
});

test("does not create repository ownership from an unmonitored webhook", async (t) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        actorFindOneAndUpdate: GitHubActor.findOneAndUpdate,
        eventFindOneAndUpdate: Event.findOneAndUpdate,
        commitBulkWrite: Commit.bulkWrite,
    };

    t.after(() => {
        restore(Repository, "findOne", originals.repositoryFindOne);
        restore(GitHubActor, "findOneAndUpdate", originals.actorFindOneAndUpdate);
        restore(Event, "findOneAndUpdate", originals.eventFindOneAndUpdate);
        restore(Commit, "bulkWrite", originals.commitBulkWrite);
    });

    Repository.findOne = async () => null;
    GitHubActor.findOneAndUpdate = async () => {
        throw new Error("Unmonitored sender must not be stored");
    };
    Event.findOneAndUpdate = async () => {
        throw new Error("Unmonitored event must not be stored");
    };
    Commit.bulkWrite = async () => {
        throw new Error("Unmonitored commits must not be stored");
    };

    const result = await pushHandler(
        {
            repository: { id: 123, full_name: "owner/repo" },
            sender: { id: 77, login: "contributor" },
            commits: [],
        },
        "delivery-id"
    );

    assert.equal(result, null);
});

test("GitHub actors do not require Monitor account fields", async () => {
    const actor = new GitHubActor({
        githubId: 77,
        username: "contributor",
    });

    await assert.doesNotReject(actor.validate());
    assert.equal(Event.schema.path("actorId").options.ref, "GitHubActor");
});
