const test = require("node:test");
const assert = require("node:assert/strict");

const User = require("../src/models/User.model");
const Repository = require("../src/models/Repository.model");
const githubService = require("../src/services/github.service");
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

test("updates an existing repository webhook to all event types", async (t) => {
    const originals = {
        userFindById: User.findById,
        repositoryFindOne: Repository.findOne,
        configureRepositoryWebhook: githubService.configureRepositoryWebhook,
        setRepositoryWebhookActive: githubService.setRepositoryWebhookActive,
        deleteRepositoryWebhook: githubService.deleteRepositoryWebhook,
        publicUrl: process.env.BACKEND_PUBLIC_URL,
        webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
    };
    const configureCalls = [];
    const activeCalls = [];
    const deleteCalls = [];
    const repository = {
        _id: "507f1f77bcf86cd799439011",
        userId: "owner-id",
        name: "repo",
        owner: { username: "owner" },
        webhookEvents: ["push"],
        save: async () => {},
    };
    const hook = { id: 123, active: true };

    User.findById = () => ({
        select: async () => ({ githubAccessToken: "test-access-token" }),
    });
    Repository.findOne = async (filter) => {
        assert.deepEqual(filter, {
            _id: repository._id,
            userId: "owner-id",
        });
        return repository;
    };
    githubService.configureRepositoryWebhook = async (options) => {
        configureCalls.push(options);
        return { hook, created: false };
    };
    githubService.setRepositoryWebhookActive = async (options) => {
        activeCalls.push(options);
        return { ...hook, active: options.active };
    };
    githubService.deleteRepositoryWebhook = async (options) => {
        deleteCalls.push(options);
    };
    process.env.BACKEND_PUBLIC_URL = "https://monitor.example";
    process.env.GITHUB_WEBHOOK_SECRET = "test-webhook-secret";

    delete require.cache[controllerPath];
    const {
        updateRepositoryWebhook,
        pauseRepositoryMonitoring,
        removeRepositoryWebhook,
    } = require(controllerPath);
    t.after(() => {
        User.findById = originals.userFindById;
        Repository.findOne = originals.repositoryFindOne;
        githubService.configureRepositoryWebhook = originals.configureRepositoryWebhook;
        githubService.setRepositoryWebhookActive = originals.setRepositoryWebhookActive;
        githubService.deleteRepositoryWebhook = originals.deleteRepositoryWebhook;
        if (originals.publicUrl === undefined) delete process.env.BACKEND_PUBLIC_URL;
        else process.env.BACKEND_PUBLIC_URL = originals.publicUrl;
        if (originals.webhookSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
        else process.env.GITHUB_WEBHOOK_SECRET = originals.webhookSecret;
        delete require.cache[controllerPath];
    });

    const response = createResponse();
    await updateRepositoryWebhook(
        {
            params: { id: repository._id },
            user: { user_id: "owner-id" },
        },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.deepEqual(configureCalls[0].events, ["*"]);
    assert.deepEqual(repository.webhookEvents, ["*"]);
    assert.equal(repository.webhookActive, true);
    assert.equal(repository.monitoringEnabled, true);
    assert.deepEqual(response.body.repository.webhookEvents, ["*"]);

    const pauseResponse = createResponse();
    await pauseRepositoryMonitoring(
        {
            params: { id: repository._id },
            user: { user_id: "owner-id" },
        },
        pauseResponse
    );

    assert.equal(pauseResponse.statusCode, 200);
    assert.deepEqual(activeCalls, [{
        accessToken: "test-access-token",
        owner: "owner",
        repository: "repo",
        webhookId: 123,
        active: false,
    }]);
    assert.equal(repository.webhookId, 123);
    assert.deepEqual(repository.webhookEvents, ["*"]);
    assert.equal(pauseResponse.body.repository.webhookConfigured, true);
    assert.equal(repository.webhookActive, false);
    assert.equal(repository.monitoringEnabled, false);

    const deleteResponse = createResponse();
    await removeRepositoryWebhook(
        {
            params: { id: repository._id },
            user: { user_id: "owner-id" },
        },
        deleteResponse
    );

    assert.equal(deleteResponse.statusCode, 200);
    assert.deepEqual(deleteCalls, [{
        accessToken: "test-access-token",
        owner: "owner",
        repository: "repo",
        webhookId: 123,
    }]);
    assert.equal(repository.webhookId, undefined);
    assert.deepEqual(repository.webhookEvents, []);
    assert.equal(deleteResponse.body.repository.webhookConfigured, false);
    assert.equal(repository.webhookActive, false);
    assert.equal(repository.monitoringEnabled, false);
});

test("connects a private fork or collaborator repository by owner/repo in read-only mode when webhook admin permission is denied", async (t) => {
    const originals = {
        userFindById: User.findById,
        repositoryFindOne: Repository.findOne,
        repositoryFindOneAndUpdate: Repository.findOneAndUpdate,
        getGithubRepositoryByFullName: githubService.getGithubRepositoryByFullName,
        configureRepositoryWebhook: githubService.configureRepositoryWebhook,
        publicUrl: process.env.BACKEND_PUBLIC_URL,
        webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
    };

    User.findById = () => ({
        select: async () => ({ githubAccessToken: "test-access-token" }),
    });
    Repository.findOne = async () => null;
    let savedUpdate;
    Repository.findOneAndUpdate = async (_filter, update) => {
        savedUpdate = update.$set;
        return {
            _id: "507f1f77bcf86cd799439022",
            githubId: 999,
            name: "forked-private",
            fullName: "user/forked-private",
            owner: { username: "user" },
            defaultBranch: "main",
            private: true,
            visibility: "private",
            webhookEvents: update.$set.webhookEvents,
            webhookActive: update.$set.webhookActive,
            monitoringEnabled: update.$set.monitoringEnabled,
        };
    };
    githubService.getGithubRepositoryByFullName = async (_token, owner, repo) => {
        assert.equal(owner, "user");
        assert.equal(repo, "forked-private");
        return {
            id: 999,
            name: "forked-private",
            full_name: "user/forked-private",
            owner: { id: 55, login: "user" },
            default_branch: "main",
            private: true,
            visibility: "private",
            permissions: { pull: true, push: true, admin: false },
        };
    };
    githubService.configureRepositoryWebhook = async () => {
        throw Object.assign(new Error("Forbidden"), { response: { status: 403 } });
    };
    process.env.BACKEND_PUBLIC_URL = "https://monitor.example";
    process.env.GITHUB_WEBHOOK_SECRET = "test-webhook-secret";

    delete require.cache[controllerPath];
    const { connectRepository } = require(controllerPath);

    t.after(() => {
        User.findById = originals.userFindById;
        Repository.findOne = originals.repositoryFindOne;
        Repository.findOneAndUpdate = originals.repositoryFindOneAndUpdate;
        githubService.getGithubRepositoryByFullName = originals.getGithubRepositoryByFullName;
        githubService.configureRepositoryWebhook = originals.configureRepositoryWebhook;
        if (originals.publicUrl === undefined) delete process.env.BACKEND_PUBLIC_URL;
        else process.env.BACKEND_PUBLIC_URL = originals.publicUrl;
        if (originals.webhookSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
        else process.env.GITHUB_WEBHOOK_SECRET = originals.webhookSecret;
        delete require.cache[controllerPath];
    });

    const response = createResponse();
    await connectRepository(
        {
            user: { user_id: "owner-id" },
            body: { fullName: "https://github.com/user/forked-private" },
        },
        response
    );

    assert.equal(response.statusCode, 201);
    assert.equal(response.body.repository.fullName, "user/forked-private");
    assert.equal(response.body.repository.webhookConfigured, false);
    assert.equal(savedUpdate.monitoringEnabled, false);
    assert.match(response.body.warning, /read-only mode/i);
});

test("deleteRepository removes repository from Repository table and cleans up related records", async (t) => {
    const Event = require("../src/models/Events.models");
    const Commit = require("../src/models/Commit.model");
    const Branch = require("../src/models/Branch.model");
    const BranchCommit = require("../src/models/BranchCommit.model");
    const RagChunk = require("../src/models/RagChunk.model");
    const ChatSession = require("../src/models/ChatSession.model");

    const originals = {
        userFindById: User.findById,
        repositoryFindOne: Repository.findOne,
        repositoryDeleteOne: Repository.deleteOne,
        eventDeleteMany: Event.deleteMany,
        commitDeleteMany: Commit.deleteMany,
        branchDeleteMany: Branch.deleteMany,
        branchCommitDeleteMany: BranchCommit.deleteMany,
        ragChunkDeleteMany: RagChunk.deleteMany,
        chatSessionUpdateMany: ChatSession.updateMany,
        deleteRepositoryWebhook: githubService.deleteRepositoryWebhook,
    };

    const deleted = [];
    const repoDoc = {
        _id: "507f1f77bcf86cd799439033",
        userId: "owner-id",
        name: "repo",
        owner: { username: "owner" },
        webhookId: 456,
    };

    Repository.findOne = async () => repoDoc;
    User.findById = () => ({
        select: async () => ({ githubAccessToken: "test-access-token" }),
    });
    githubService.deleteRepositoryWebhook = async (opts) => {
        deleted.push({ webhook: opts.webhookId });
    };
    Repository.deleteOne = async (filter) => {
        deleted.push({ repository: filter._id });
    };
    Event.deleteMany = async (filter) => deleted.push({ events: filter.repositoryId });
    Commit.deleteMany = async (filter) => deleted.push({ commits: filter.repositoryId });
    Branch.deleteMany = async (filter) => deleted.push({ branches: filter.repositoryId });
    BranchCommit.deleteMany = async (filter) => deleted.push({ branchCommits: filter.repositoryId });
    RagChunk.deleteMany = async (filter) => deleted.push({ ragChunks: filter.repositoryId });
    ChatSession.updateMany = async () => deleted.push({ chatSessionsUnlinked: true });

    delete require.cache[controllerPath];
    const { deleteRepository } = require(controllerPath);

    t.after(() => {
        User.findById = originals.userFindById;
        Repository.findOne = originals.repositoryFindOne;
        Repository.deleteOne = originals.repositoryDeleteOne;
        Event.deleteMany = originals.eventDeleteMany;
        Commit.deleteMany = originals.commitDeleteMany;
        Branch.deleteMany = originals.branchDeleteMany;
        BranchCommit.deleteMany = originals.branchCommitDeleteMany;
        RagChunk.deleteMany = originals.ragChunkDeleteMany;
        ChatSession.updateMany = originals.chatSessionUpdateMany;
        githubService.deleteRepositoryWebhook = originals.deleteRepositoryWebhook;
        delete require.cache[controllerPath];
    });

    const response = createResponse();
    await deleteRepository(
        {
            params: { id: repoDoc._id },
            user: { user_id: "owner-id" },
        },
        response
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.deletedRepositoryId, repoDoc._id);
    assert.ok(deleted.some((entry) => entry.webhook === 456));
    assert.ok(deleted.some((entry) => entry.repository === repoDoc._id));
    assert.ok(deleted.some((entry) => entry.ragChunks === repoDoc._id));
    assert.ok(deleted.some((entry) => entry.events === repoDoc._id));
    assert.ok(deleted.some((entry) => entry.commits === repoDoc._id));
    assert.ok(deleted.some((entry) => entry.branches === repoDoc._id));
    assert.ok(deleted.some((entry) => entry.branchCommits === repoDoc._id));
    assert.ok(deleted.some((entry) => entry.chatSessionsUnlinked === true));
});
