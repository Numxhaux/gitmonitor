const test = require("node:test");
const assert = require("node:assert/strict");

const Event = require("../src/models/Events.models");
const GitHubActor = require("../src/models/GitHubActor.model");
const Repository = require("../src/models/Repository.model");
const Branch = require("../src/models/Branch.model");
const { getEventFilters, getEvents } = require("../src/controllers/events.controller");

const createResponse = () => ({
    statusCode: null,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    },
});

const stubOwnedRepositories = (repositoryIds) => () => ({
    select() {
        return this;
    },
    lean: async () => repositoryIds.map((_id) => ({ _id })),
});

test("lists distinct head and base branches across owned repositories", async (t) => {
    const originals = {
        repositoryFind: Repository.find,
        eventDistinct: Event.distinct,
        branchDistinct: Branch.distinct,
        actorFind: GitHubActor.find,
    };
    t.after(() => {
        Repository.find = originals.repositoryFind;
        Event.distinct = originals.eventDistinct;
        Branch.distinct = originals.branchDistinct;
        GitHubActor.find = originals.actorFind;
    });

    const calls = [];
    Repository.find = stubOwnedRepositories(["repo-1"]);
    Event.distinct = async (field, filter) => {
        calls.push({ field, filter });
        if (field === "branch") return ["main", "contributor/feature"];
        if (field === "baseBranch") return ["main", "release"];
        if (field === "eventType") return ["push", "issues", "fork"];
        return ["actor-1"];
    };
    Branch.distinct = async (field, filter) => {
        assert.equal(field, "name");
        assert.deepEqual(filter, { repositoryId: { $in: ["repo-1"] } });
        return ["legacy/no-events"];
    };
    GitHubActor.find = (filter) => {
        assert.deepEqual(filter, { _id: { $in: ["actor-1"] } });
        return { distinct: async () => ["owner", "contributor"] };
    };

    const response = createResponse();
    await getEventFilters(
        { user: { user_id: "owner-id" }, query: {} },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, {
        branches: ["contributor/feature", "legacy/no-events", "main", "release"],
        eventTypes: ["fork", "issues", "push"],
        users: ["contributor", "owner"],
    });
    assert.deepEqual(calls.slice(0, 2), [
        { field: "branch", filter: { repositoryId: { $in: ["repo-1"] } } },
        { field: "baseBranch", filter: { repositoryId: { $in: ["repo-1"] } } },
    ]);
    assert.equal(calls.length, 4);
});

test("filters events by either contributor or base branch without dropping search", async (t) => {
    const originals = {
        repositoryFind: Repository.find,
        actorFind: GitHubActor.find,
        eventFind: Event.find,
        eventCountDocuments: Event.countDocuments,
    };
    t.after(() => {
        Repository.find = originals.repositoryFind;
        GitHubActor.find = originals.actorFind;
        Event.find = originals.eventFind;
        Event.countDocuments = originals.eventCountDocuments;
    });

    let capturedFilter;
    Repository.find = (filter) => {
        if (filter.userId) return stubOwnedRepositories(["repo-1"])();
        return { distinct: async () => [] };
    };
    GitHubActor.find = () => ({ distinct: async () => [] });
    Event.countDocuments = async (filter) => {
        capturedFilter = filter;
        return 0;
    };
    Event.find = (filter) => {
        capturedFilter = filter;
        return {
            populate() { return this; },
            sort() { return this; },
            skip() { return this; },
            limit() { return this; },
            lean: async () => [],
        };
    };

    const response = createResponse();
    await getEvents(
        {
            user: { user_id: "owner-id" },
            query: { branch: "contributor/feature", search: "feature", type: "fork" },
        },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(capturedFilter.eventType, "fork");
    assert.deepEqual(capturedFilter.$and[0], {
        $or: [
            { branch: "contributor/feature" },
            { baseBranch: "contributor/feature" },
        ],
    });
    assert.deepEqual(capturedFilter.$and[1].$or, [
        { title: /feature/i },
        { branch: /feature/i },
        { baseBranch: /feature/i },
        { actorId: { $in: [] } },
        { repositoryId: { $in: [] } },
    ]);
});
