const test = require("node:test");
const assert = require("node:assert/strict");

const Repository = require("../src/models/Repository.model");
const Branch = require("../src/models/Branch.model");
const BranchCommit = require("../src/models/BranchCommit.model");
const Event = require("../src/models/Events.models");
const controllerPath = require.resolve("../src/controllers/repositories.controller");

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

test("returns all persisted branches and repository-wide commit and event analytics", async (t) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        branchFind: Branch.find,
        branchCommitAggregate: BranchCommit.aggregate,
        eventAggregate: Event.aggregate,
    };
    const repositoryId = "507f1f77bcf86cd799439011";
    const repository = {
        _id: repositoryId,
        userId: "owner-id",
        branchSyncStatus: "completed",
        branchSyncBranchCount: 2,
        branchSyncBranchesProcessed: 2,
        branchSyncCommitCount: 5,
    };

    Repository.findOne = (filter) => {
        assert.deepEqual(filter, { _id: repositoryId, userId: "owner-id" });
        return { lean: async () => repository };
    };
    Branch.find = (filter) => {
        assert.deepEqual(filter, { repositoryId });
        return {
            sort() { return this; },
            lean: async () => [
                { name: "contributor/feature", eventStats: { total: 0 }, commitCount: 3 },
                { name: "main", eventStats: { total: 2 }, commitCount: 2 },
            ],
        };
    };
    BranchCommit.aggregate = async () => [{
        commits: [{ count: 4 }],
        contributors: [{ count: 2 }],
    }];
    Event.aggregate = async () => [{
        totalEvents: 2,
        pushes: 1,
        pullRequests: 1,
        mergedPullRequests: 1,
        issues: 0,
    }];

    delete require.cache[controllerPath];
    const { getRepositoryBranches } = require(controllerPath);
    t.after(() => {
        Repository.findOne = originals.repositoryFindOne;
        Branch.find = originals.branchFind;
        BranchCommit.aggregate = originals.branchCommitAggregate;
        Event.aggregate = originals.eventAggregate;
        delete require.cache[controllerPath];
    });

    const response = createResponse();
    await getRepositoryBranches(
        { params: { id: repositoryId }, user: { user_id: "owner-id" } },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.branches.map((branch) => branch.name), [
        "contributor/feature",
        "main",
    ]);
    assert.deepEqual(response.body.analytics, {
        branchCount: 2,
        uniqueCommitCount: 4,
        uniqueContributorCount: 2,
        totalEvents: 2,
        pushes: 1,
        pullRequests: 1,
        mergedPullRequests: 1,
        issues: 0,
    });
    assert.equal(response.body.sync.status, "completed");
});

test("returns paginated branch contributor totals for the owned repository", async (t) => {
    const originals = {
        repositoryFindOne: Repository.findOne,
        branchFindOne: Branch.findOne,
        branchCommitAggregate: BranchCommit.aggregate,
    };
    const repositoryId = "507f1f77bcf86cd799439011";
    Repository.findOne = (filter) => {
        assert.deepEqual(filter, { _id: repositoryId, userId: "owner-id" });
        return { select: () => ({ _id: repositoryId }) };
    };
    Branch.findOne = (filter) => {
        assert.deepEqual(filter, { repositoryId, name: "contributor/feature" });
        return { select: () => ({ _id: "branch-id", contributorCount: 1 }) };
    };
    BranchCommit.aggregate = async (pipeline) => {
        assert.deepEqual(pipeline[0].$match, {
            repositoryId,
            branchName: "contributor/feature",
            authorKey: { $exists: true, $ne: null },
        });
        return [{
            contributors: [{
                _id: "user:contributor",
                username: "contributor",
                name: "Contributor",
                commitCount: 7,
            }],
            count: [{ total: 1 }],
        }];
    };

    delete require.cache[controllerPath];
    const { getRepositoryBranchContributors } = require(controllerPath);
    t.after(() => {
        Repository.findOne = originals.repositoryFindOne;
        Branch.findOne = originals.branchFindOne;
        BranchCommit.aggregate = originals.branchCommitAggregate;
        delete require.cache[controllerPath];
    });

    const response = createResponse();
    await getRepositoryBranchContributors(
        {
            params: { id: repositoryId },
            query: { branch: "contributor/feature", page: "1", limit: "25" },
            user: { user_id: "owner-id" },
        },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body.contributors, [{
        username: "contributor",
        name: "Contributor",
        commitCount: 7,
        id: "user:contributor",
    }]);
    assert.equal(response.body.total, 1);
    assert.equal(response.body.totalPages, 1);
});
