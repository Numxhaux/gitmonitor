const test = require("node:test");
const assert = require("node:assert/strict");

const Branch = require("../src/models/Branch.model");
const BranchCommit = require("../src/models/BranchCommit.model");
const Event = require("../src/models/Events.models");
const githubService = require("../src/services/github.service");
const servicePath = require.resolve("../src/services/branchAnalytics.service");

test("syncs every branch and stores its complete paginated commit history", async (t) => {
    const originals = {
        getGithubRepositoryBranches: githubService.getGithubRepositoryBranches,
        getGithubBranchCommitPage: githubService.getGithubBranchCommitPage,
        branchFindOneAndUpdate: Branch.findOneAndUpdate,
        branchUpdateOne: Branch.updateOne,
        branchDeleteMany: Branch.deleteMany,
        branchCommitBulkWrite: BranchCommit.bulkWrite,
        branchCommitDeleteMany: BranchCommit.deleteMany,
        eventAggregate: Event.aggregate,
        eventFindOne: Event.findOne,
    };
    const storedBranches = [];
    const storedCommitOperations = [];
    const branchProgress = [];

    githubService.getGithubRepositoryBranches = async () => [
        {
            name: "main",
            protected: true,
            commit: {
                sha: "main-head",
                commit: {
                    message: "main head",
                    author: { name: "Alice", date: "2026-01-02T00:00:00Z" },
                    committer: { date: "2026-01-02T00:00:00Z" },
                },
                author: { login: "alice" },
            },
        },
        {
            name: "contributor/feature",
            protected: false,
            commit: { sha: "feature-head" },
        },
    ];
    githubService.getGithubBranchCommitPage = async ({ branch, page }) => {
        if (page > 1) return [];
        return branch === "main"
            ? [
                {
                    sha: "commit-main-1",
                    commit: {
                        message: "main work",
                        author: { name: "Alice", email: "private@example.test", date: "2026-01-02T00:00:00Z" },
                    },
                    author: { login: "alice" },
                },
                {
                    sha: "commit-main-2",
                    commit: {
                        message: "main follow-up",
                        author: { name: "Alice", date: "2026-01-03T00:00:00Z" },
                    },
                    author: { login: "alice" },
                },
            ]
            : [{
                sha: "commit-feature-1",
                commit: {
                    message: "feature work",
                    author: { name: "Bob", date: "2026-01-04T00:00:00Z" },
                },
                author: { login: "bob" },
            }];
    };
    Branch.findOneAndUpdate = async (filter) => {
        storedBranches.push(filter.name);
        return { _id: `branch-${filter.name}` };
    };
    Branch.updateOne = async () => {};
    Branch.deleteMany = async () => {};
    BranchCommit.bulkWrite = async (operations) => {
        storedCommitOperations.push(...operations);
    };
    BranchCommit.deleteMany = async () => {};
    Event.aggregate = async () => [];
    Event.findOne = () => ({
        sort() { return this; },
        populate() { return this; },
        lean: async () => null,
    });

    delete require.cache[servicePath];
    const { syncRepositoryBranches } = require(servicePath);
    t.after(() => {
        githubService.getGithubRepositoryBranches = originals.getGithubRepositoryBranches;
        githubService.getGithubBranchCommitPage = originals.getGithubBranchCommitPage;
        Branch.findOneAndUpdate = originals.branchFindOneAndUpdate;
        Branch.updateOne = originals.branchUpdateOne;
        Branch.deleteMany = originals.branchDeleteMany;
        BranchCommit.bulkWrite = originals.branchCommitBulkWrite;
        BranchCommit.deleteMany = originals.branchCommitDeleteMany;
        Event.aggregate = originals.eventAggregate;
        Event.findOne = originals.eventFindOne;
        delete require.cache[servicePath];
    });

    const result = await syncRepositoryBranches({
        repository: {
            _id: "repository-id",
            owner: { username: "owner" },
            name: "repo",
        },
        accessToken: "test-token",
        onProgress: async (progress) => branchProgress.push(progress),
    });

    assert.deepEqual(storedBranches, ["main", "contributor/feature"]);
    assert.equal(result.branchCount, 2);
    assert.equal(result.commitCount, 3);
    assert.equal(storedCommitOperations.length, 3);
    assert.deepEqual(
        storedCommitOperations.map((operation) => operation.updateOne.filter.branchName),
        ["main", "main", "contributor/feature"]
    );
    assert.equal(
        storedCommitOperations[0].updateOne.update.$set.authorKey,
        "user:alice"
    );
    assert.equal(
        storedCommitOperations[0].updateOne.update.$set.authorEmail,
        undefined
    );
    assert.deepEqual(branchProgress.at(-1), {
        totalBranches: 2,
        processedBranches: 2,
        processedCommits: 3,
    });
});
