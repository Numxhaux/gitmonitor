const test = require("node:test");
const assert = require("node:assert/strict");

const Event = require("../src/models/Events.models");
const GitHubActor = require("../src/models/GitHubActor.model");
const Repository = require("../src/models/Repository.model");
const Branch = require("../src/models/Branch.model");
const {
    getDashboard,
    getEventFilters,
    getEvents,
} = require("../src/controllers/events.controller");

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
        eventAggregate: Event.aggregate,
        branchDistinct: Branch.distinct,
        actorFind: GitHubActor.find,
    };
    t.after(() => {
        Repository.find = originals.repositoryFind;
        Event.distinct = originals.eventDistinct;
        Event.aggregate = originals.eventAggregate;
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
    Event.aggregate = async (pipeline) => {
        assert.deepEqual(pipeline[0].$match, {
            repositoryId: { $in: ["repo-1"] },
            action: { $type: "string", $ne: "" },
        });
        return [
            { _id: { eventType: "issues", action: "labeled" } },
            { _id: { eventType: "issues", action: "opened" } },
        ];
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
        actions: [
            { value: "issues:labeled", label: "Issue labeled" },
            { value: "issues:opened", label: "Issue created" },
        ],
        users: ["contributor", "owner"],
    });
    assert.deepEqual(calls.slice(0, 2), [
        { field: "branch", filter: { repositoryId: { $in: ["repo-1"] } } },
        { field: "baseBranch", filter: { repositoryId: { $in: ["repo-1"] } } },
    ]);
    assert.equal(calls.length, 4);
});

test("filters events by action, branch, and search while labeling issue creation clearly", async (t) => {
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
    let listedAction = "opened";
    Repository.find = (filter) => {
        if (filter.userId) return stubOwnedRepositories(["repo-1"])();
        return { distinct: async () => [] };
    };
    GitHubActor.find = () => ({ distinct: async () => [] });
    Event.countDocuments = async (filter) => {
        capturedFilter = filter;
        return 1;
    };
    Event.find = (filter) => {
        capturedFilter = filter;
        return {
            populate() { return this; },
            sort() { return this; },
            skip() { return this; },
            limit() { return this; },
            lean: async () => [{
                _id: "event-id",
                eventType: "issues",
                action: listedAction,
                repositoryId: { fullName: "owner/repo" },
            }],
        };
    };

    const response = createResponse();
    await getEvents(
        {
            user: { user_id: "owner-id" },
            query: {
                branch: "contributor/feature",
                search: "feature",
                type: "issue",
                actionFilter: "issues:opened",
                category: "main",
            },
        },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(capturedFilter.eventType, "issues");
    assert.deepEqual(capturedFilter.$and[0], {
        eventType: "issues",
        action: "opened",
    });
    assert.deepEqual(capturedFilter.$and[1], {
        $and: [
            { eventType: { $nin: ["issue_comment", "pull_request_review", "pull_request_review_comment", "commit_comment", "check_run", "check_suite", "workflow_run", "workflow_job", "status", "deployment_status"] } },
            {
                $or: [
                    { eventType: { $nin: ["issues", "pull_request"] } },
                    {
                        eventType: { $in: ["issues", "pull_request"] },
                        action: { $in: ["opened", "assigned", "unassigned", "closed", "reopened", "transferred", "deleted", "converted_to_draft", "ready_for_review"] },
                    },
                ],
            },
        ],
    });
    assert.deepEqual(capturedFilter.$and[2], {
        $or: [
            { branch: "contributor/feature" },
            { baseBranch: "contributor/feature" },
        ],
    });
    assert.deepEqual(capturedFilter.$and[3].$or, [
        { title: /feature/i },
        { branch: /feature/i },
        { baseBranch: /feature/i },
        { actorId: { $in: [] } },
        { repositoryId: { $in: [] } },
    ]);
    assert.equal(response.body.events[0].activityLabel, "Issue created");
    assert.equal(response.body.events[0].category, "main");

    listedAction = "labeled";
    const subEventResponse = createResponse();
    await getEvents(
        {
            user: { user_id: "owner-id" },
            query: {
                type: "issue",
                actionFilter: "issues:labeled",
                category: "sub",
            },
        },
        subEventResponse
    );

    assert.ok(capturedFilter.$and.some((condition) =>
        condition.$or?.[1]?.eventType?.$in?.includes("issues")
        && condition.$or[1].action?.$nin
    ));
    assert.equal(subEventResponse.body.events[0].activityLabel, "Issue labeled");
    assert.equal(subEventResponse.body.events[0].category, "sub");
});

test("dashboard counts main and sub-events and filters recent activity by category", async (t) => {
    const originals = {
        repositoryFind: Repository.find,
        eventAggregate: Event.aggregate,
        eventFind: Event.find,
    };
    t.after(() => {
        Repository.find = originals.repositoryFind;
        Event.aggregate = originals.eventAggregate;
        Event.find = originals.eventFind;
    });

    let recentFilter;
    let recentAction = "opened";
    Repository.find = stubOwnedRepositories(["repo-1"]);
    Event.aggregate = async (pipeline) => {
        if (pipeline.some((stage) => stage.$group?._id?.eventType)) {
            return [
                { _id: { eventType: "issues", action: "opened" }, count: 2 },
                { _id: { eventType: "issues", action: "labeled" }, count: 3 },
                { _id: { eventType: "push", action: null }, count: 5 },
            ];
        }
        return [];
    };
    Event.find = (filter) => {
        recentFilter = filter;
        return {
            sort() { return this; },
            limit() { return this; },
            populate() { return this; },
            lean: async () => [{
                _id: "event-id",
                eventType: "issues",
                action: recentAction,
                repositoryId: { fullName: "owner/repo" },
            }],
        };
    };

    const response = createResponse();
    await getDashboard(
        {
            user: { user_id: "owner-id" },
            query: { category: "main" },
        },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.stats, {
        totalEvents: 10,
        mainEvents: 7,
        subEvents: 3,
        pushes: 5,
        pullRequests: 0,
        issues: 5,
    });
    assert.deepEqual(recentFilter.$and[0], { repositoryId: { $in: ["repo-1"] } });
    assert.ok(recentFilter.$and[1].$and[1].$or[1].action.$in.includes("assigned"));
    assert.equal(response.body.recentActivity[0].category, "main");

    recentAction = "labeled";
    const subResponse = createResponse();
    await getDashboard(
        {
            user: { user_id: "owner-id" },
            query: { category: "sub" },
        },
        subResponse
    );

    assert.ok(recentFilter.$and[1].$or[1].action.$nin.includes("assigned"));
    assert.equal(subResponse.body.recentActivity[0].category, "sub");
});
