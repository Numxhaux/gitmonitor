const mongoose = require("mongoose");
const User = require("../models/User.model");
const Repository = require("../models/Repository.model");
const Event = require("../models/Events.models");
const Commit = require("../models/Commit.model");
const Branch = require("../models/Branch.model");
const BranchCommit = require("../models/BranchCommit.model");
const RagChunk = require("../models/RagChunk.model");
const ChatSession = require("../models/ChatSession.model");
const {
  getGithubRepositories,
  getGithubRepositoryById,
  getGithubRepositoryByFullName,
  configureRepositoryWebhook,
  setRepositoryWebhookActive,
  deleteRepositoryWebhook,
} = require("../services/github.service");
const { syncRepositoryBranches } = require("../services/branchAnalytics.service");
const { enqueueRepositoryRagIndex } = require("../services/rag-queue.service");
const pgvector = require("../services/pgvector.service");
const {
  recoverMissedWebhooksForRepository,
  recoverMissedWebhooksForUser,
} = require("../services/webhookRecovery.service");

const allWebhookEvents = ["*"];
const branchSyncJobs = new Set();

const serializeBranchSync = (repository) => ({
  status: repository.branchSyncStatus || "never",
  startedAt: repository.branchSyncStartedAt || null,
  completedAt: repository.branchSyncCompletedAt || null,
  error: repository.branchSyncError || "",
  branchCount: repository.branchSyncBranchCount || 0,
  branchesProcessed: repository.branchSyncBranchesProcessed || 0,
  commitsProcessed: repository.branchSyncCommitCount || 0,
});

const getLinkedUser = async (userId) => {
  const user = await User.findById(userId).select("+githubAccessToken");
  if (!user?.githubAccessToken) {
    const error = new Error("Connect a GitHub account before managing repositories");
    error.statusCode = 409;
    throw error;
  }
  return user;
};

const getWebhookUrl = () => {
  if (!process.env.BACKEND_PUBLIC_URL) {
    const error = new Error("BACKEND_PUBLIC_URL is not configured");
    error.statusCode = 503;
    throw error;
  }
  if (!process.env.GITHUB_WEBHOOK_SECRET) {
    const error = new Error("GITHUB_WEBHOOK_SECRET is not configured");
    error.statusCode = 503;
    throw error;
  }

  const publicUrl = process.env.BACKEND_PUBLIC_URL.replace(/\/+$/, "");
  const parsedUrl = new URL(publicUrl);
  if (parsedUrl.protocol !== "https:" && parsedUrl.hostname !== "localhost") {
    const error = new Error("BACKEND_PUBLIC_URL must use HTTPS");
    error.statusCode = 503;
    throw error;
  }

  return `${publicUrl}/api/webhooks/github`;
};

const toRepositoryResponse = (repository, stats = {}) => ({
  id: repository._id,
  githubId: repository.githubId,
  name: repository.name,
  fullName: repository.fullName,
  owner: repository.owner?.username || "",
  defaultBranch: repository.defaultBranch || "",
  visibility: repository.visibility || (repository.private ? "private" : "public"),
  private: Boolean(repository.private),
  language: repository.language || "",
  description: repository.description || "",
  htmlUrl: repository.htmlUrl,
  stargazersCount: repository.stargazersCount || 0,
  forksCount: repository.forksCount || 0,
  webhookEvents: repository.webhookEvents || [],
  webhookConfigured: Boolean(repository.webhookId),
  webhookActive: Boolean(repository.webhookActive),
  monitoringEnabled: repository.monitoringEnabled !== false,
  eventCount: stats.eventCount || 0,
  lastActivity: stats.lastActivity || null,
});

const sendGithubError = (res, error, action) => {
  const githubStatus = error.response?.status;
  console.error(`${action} failed:`, error.response?.data || error.message);

  if (error.statusCode) {
    return res.status(error.statusCode).json({ message: error.message });
  }

  if (githubStatus === 401) {
    return res.status(401).json({ message: "GitHub authorization expired; reconnect your account" });
  }
  if (githubStatus === 403) {
    return res.status(403).json({ message: "GitHub denied this action; check repository permissions and OAuth access" });
  }
  if (githubStatus === 404) {
    return res.status(404).json({ message: "The repository was not found or is not accessible to this GitHub account" });
  }
  if (error.code === 11000) {
    return res.status(409).json({ message: "This repository is already connected to another Monitor account" });
  }
  return res.status(502).json({ message: "GitHub repository operation failed" });
};

const listRepositories = async (req, res) => {
  try {
    const repositories = await Repository.find({ userId: req.user.user_id })
      .sort({ fullName: 1 })
      .lean();
    const repositoryIds = repositories.map((repository) => repository._id);
    const eventStats = repositoryIds.length
      ? await Event.aggregate([
          { $match: { repositoryId: { $in: repositoryIds } } },
          {
            $group: {
              _id: "$repositoryId",
              eventCount: { $sum: 1 },
              lastActivity: {
                $max: { $ifNull: ["$occurredAt", "$createdAt"] },
              },
            },
          },
        ])
      : [];
    const statsByRepository = new Map(
      eventStats.map((stats) => [stats._id.toString(), stats])
    );

    if (mongoose.connection.readyState === 1 && repositories.some((r) => r.monitoringEnabled && r.webhookId)) {
      setImmediate(() => {
        void recoverMissedWebhooksForUser(req.user.user_id).catch(() => {});
      });
    }

    return res.status(200).json({
      repositories: repositories.map((repository) =>
        toRepositoryResponse(
          repository,
          statsByRepository.get(repository._id.toString())
        )
      ),
    });
  } catch (error) {
    console.error("Repository listing failed:", error);
    return res.status(500).json({ message: "Unable to load repositories" });
  }
};

const listAvailableRepositories = async (req, res) => {
  try {
    const user = await getLinkedUser(req.user.user_id);
    const [githubRepositories, connectedRepositories] = await Promise.all([
      getGithubRepositories(user.githubAccessToken),
      Repository.find({
        userId: req.user.user_id,
      }).select("githubId").lean(),
    ]);
    const connectedIds = new Set(
      connectedRepositories.map((repository) => repository.githubId)
    );

    return res.status(200).json({
      repositories: githubRepositories
        .filter((repository) => !connectedIds.has(repository.id))
        .map((repository) => ({
          githubId: repository.id,
          name: repository.name,
          fullName: repository.full_name,
          owner: repository.owner?.login || "",
          defaultBranch: repository.default_branch || "",
          visibility: repository.visibility || (repository.private ? "private" : "public"),
          private: Boolean(repository.private),
          fork: Boolean(repository.fork),
          canAdmin: Boolean(repository.permissions?.admin ?? true),
          language: repository.language || "",
          description: repository.description || "",
          htmlUrl: repository.html_url,
          stargazersCount: repository.stargazers_count || 0,
          forksCount: repository.forks_count || 0,
        })),
    });
  } catch (error) {
    return sendGithubError(res, error, "Available repository listing");
  }
};

const parseFullNameInput = (rawInput) => {
  if (typeof rawInput !== "string") return null;
  const trimmed = rawInput.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  return { owner: parts[0], repo: parts[1] };
};

const connectRepository = async (req, res) => {
  const { githubId, fullName } = req.body;
  const parsedFullName = parseFullNameInput(fullName);
  const hasValidGithubId = Number.isSafeInteger(Number(githubId)) && Number(githubId) > 0;

  if (!hasValidGithubId && !parsedFullName) {
    return res.status(400).json({ message: "A valid GitHub repository ID or owner/repo is required" });
  }

  let hook;
  let existingRepository;
  let githubRepository;
  let user;
  let warning = "";

  try {
    user = await getLinkedUser(req.user.user_id);
    githubRepository = parsedFullName
      ? await getGithubRepositoryByFullName(
          user.githubAccessToken,
          parsedFullName.owner,
          parsedFullName.repo
        )
      : await getGithubRepositoryById(
          user.githubAccessToken,
          Number(githubId)
        );

    existingRepository = await Repository.findOne({
      githubId: githubRepository.id,
    });
    if (
      existingRepository &&
      existingRepository.userId.toString() !== req.user.user_id
    ) {
      return res.status(409).json({
        message: "This repository is already connected to another Monitor account",
      });
    }

    try {
      const configuredWebhook = await configureRepositoryWebhook({
        accessToken: user.githubAccessToken,
        owner: githubRepository.owner.login,
        repository: githubRepository.name,
        webhookUrl: getWebhookUrl(),
        secret: process.env.GITHUB_WEBHOOK_SECRET,
        events: allWebhookEvents,
      });
      hook = configuredWebhook;
    } catch (webhookError) {
      const status = webhookError?.response?.status;
      if (
        githubRepository.permissions?.admin === false ||
        status === 403 ||
        status === 404 ||
        webhookError?.statusCode === 503
      ) {
        warning =
          "Connected in read-only mode (RAG and branch sync enabled). Webhook setup was skipped because this account lacks webhook admin permission or BACKEND_PUBLIC_URL is unconfigured.";
      } else {
        throw webhookError;
      }
    }

    const repository = await Repository.findOneAndUpdate(
      { githubId: githubRepository.id },
      {
        $set: {
          userId: req.user.user_id,
          name: githubRepository.name,
          fullName: githubRepository.full_name,
          owner: {
            githubId: githubRepository.owner.id,
            username: githubRepository.owner.login,
          },
          defaultBranch: githubRepository.default_branch,
          private: githubRepository.private,
          visibility: githubRepository.visibility,
          language: githubRepository.language,
          url: githubRepository.url,
          htmlUrl: githubRepository.html_url,
          description: githubRepository.description,
          stargazersCount: githubRepository.stargazers_count,
          forksCount: githubRepository.forks_count,
          ...(hook
            ? {
                webhookId: hook.hook.id,
                webhookEvents: allWebhookEvents,
                webhookActive: hook.hook.active,
                monitoringEnabled: true,
              }
            : {
                webhookEvents: [],
                webhookActive: false,
                monitoringEnabled: false,
              }),
        },
        $setOnInsert: { githubId: githubRepository.id },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
      }
    );

    return res.status(existingRepository ? 200 : 201).json({
      repository: toRepositoryResponse(repository),
      ...(warning ? { warning } : {}),
    });
  } catch (error) {
    if (hook?.created && user && githubRepository) {
      try {
        await deleteRepositoryWebhook({
          accessToken: user.githubAccessToken,
          owner: githubRepository.owner.login,
          repository: githubRepository.name,
          webhookId: hook.hook.id,
        });
      } catch (cleanupError) {
        console.error("Failed to remove orphaned GitHub webhook:", cleanupError);
      }
    }
    return sendGithubError(res, error, "Repository connection");
  }
};

const updateRepositoryWebhook = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    });
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    const user = await getLinkedUser(req.user.user_id);
    const configuredWebhook = await configureRepositoryWebhook({
      accessToken: user.githubAccessToken,
      owner: repository.owner.username,
      repository: repository.name,
      webhookUrl: getWebhookUrl(),
      secret: process.env.GITHUB_WEBHOOK_SECRET,
      events: allWebhookEvents,
    });

    repository.webhookId = configuredWebhook.hook.id;
    repository.webhookEvents = allWebhookEvents;
    repository.webhookActive = configuredWebhook.hook.active;
    repository.monitoringEnabled = true;
    await repository.save();

    return res.status(200).json({
      repository: toRepositoryResponse(repository),
    });
  } catch (error) {
    return sendGithubError(res, error, "Repository webhook update");
  }
};

const pauseRepositoryMonitoring = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    });
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    if (repository.webhookId) {
      const user = await getLinkedUser(req.user.user_id);
      await setRepositoryWebhookActive({
        accessToken: user.githubAccessToken,
        owner: repository.owner.username,
        repository: repository.name,
        webhookId: repository.webhookId,
        active: false,
      });
    }

    repository.monitoringEnabled = false;
    repository.webhookActive = false;
    await repository.save();

    return res.status(200).json({
      repository: toRepositoryResponse(repository),
    });
  } catch (error) {
    return sendGithubError(res, error, "Pausing repository monitoring");
  }
};

const removeRepositoryWebhook = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    });
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    if (repository.webhookId) {
      const user = await getLinkedUser(req.user.user_id);
      await deleteRepositoryWebhook({
        accessToken: user.githubAccessToken,
        owner: repository.owner.username,
        repository: repository.name,
        webhookId: repository.webhookId,
      });
    }

    repository.monitoringEnabled = false;
    repository.webhookActive = false;
    repository.webhookId = undefined;
    repository.webhookEvents = [];
    await repository.save();

    return res.status(200).json({
      repository: toRepositoryResponse(repository),
    });
  } catch (error) {
    return sendGithubError(res, error, "Repository webhook deletion");
  }
};

const deleteRepository = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    });
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    if (repository.webhookId) {
      try {
        const user = await User.findById(req.user.user_id).select("+githubAccessToken");
        if (user?.githubAccessToken) {
          await deleteRepositoryWebhook({
            accessToken: user.githubAccessToken,
            owner: repository.owner?.username,
            repository: repository.name,
            webhookId: repository.webhookId,
          });
        }
      } catch (webhookError) {
        console.warn(
          "Could not remove GitHub webhook during repository deletion:",
          webhookError.response?.status || webhookError.message
        );
      }
    }

    await Promise.all([
      Repository.deleteOne({ _id: repository._id, userId: req.user.user_id }),
      Event.deleteMany({ repositoryId: repository._id }),
      Commit.deleteMany({ repositoryId: repository._id }),
      Branch.deleteMany({ repositoryId: repository._id }),
      BranchCommit.deleteMany({ repositoryId: repository._id }),
      RagChunk.deleteMany({ repositoryId: repository._id }),
      pgvector.isPgVectorEnabled()
        ? pgvector.deleteRagChunks({ repositoryId: repository._id })
        : Promise.resolve(0),
      ChatSession.updateMany(
        { userId: req.user.user_id, repositoryId: repository._id },
        { $set: { repositoryId: null } }
      ),
    ]);

    return res.status(200).json({
      message: "Repository deleted",
      deletedRepositoryId: String(repository._id),
    });
  } catch (error) {
    return sendGithubError(res, error, "Repository deletion");
  }
};

const getRepositoryBranches = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    }).lean();
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    const [branches, commitStats, eventStats] = await Promise.all([
      Branch.find({ repositoryId: repository._id })
        .sort({ name: 1 })
        .lean(),
      BranchCommit.aggregate([
        { $match: { repositoryId: repository._id } },
        {
          $facet: {
            commits: [{ $group: { _id: "$sha" } }, { $count: "count" }],
            contributors: [
              { $match: { authorKey: { $exists: true, $ne: null } } },
              { $group: { _id: "$authorKey" } },
              { $count: "count" },
            ],
          },
        },
      ]),
      Event.aggregate([
        { $match: { repositoryId: repository._id } },
        {
          $group: {
            _id: null,
            totalEvents: { $sum: 1 },
            pushes: {
              $sum: { $cond: [{ $eq: ["$eventType", "push"] }, 1, 0] },
            },
            pullRequests: {
              $sum: { $cond: [{ $eq: ["$eventType", "pull_request"] }, 1, 0] },
            },
            mergedPullRequests: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$eventType", "pull_request"] }, { $eq: ["$merged", true] }] },
                  1,
                  0,
                ],
              },
            },
            issues: {
              $sum: { $cond: [{ $eq: ["$eventType", "issues"] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    const commitSummary = commitStats[0] || {};
    const repositoryEvents = eventStats[0] || {};
    return res.status(200).json({
      branches,
      sync: serializeBranchSync(repository),
      analytics: {
        branchCount: branches.length,
        uniqueCommitCount: commitSummary.commits?.[0]?.count || 0,
        uniqueContributorCount: commitSummary.contributors?.[0]?.count || 0,
        totalEvents: repositoryEvents.totalEvents || 0,
        pushes: repositoryEvents.pushes || 0,
        pullRequests: repositoryEvents.pullRequests || 0,
        mergedPullRequests: repositoryEvents.mergedPullRequests || 0,
        issues: repositoryEvents.issues || 0,
      },
    });
  } catch (error) {
    console.error("Repository branch listing failed:", error);
    return res.status(500).json({ message: "Unable to load repository branches" });
  }
};

const getRepositoryBranchSyncStatus = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    })
      .select("branchSyncStatus branchSyncStartedAt branchSyncCompletedAt branchSyncError branchSyncBranchCount branchSyncBranchesProcessed branchSyncCommitCount")
      .lean();
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    return res.status(200).json({ sync: serializeBranchSync(repository) });
  } catch (error) {
    console.error("Repository branch sync status lookup failed:", error);
    return res.status(500).json({ message: "Unable to load branch sync status" });
  }
};

const getRepositoryBranchCommits = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }
  const branchName = req.query.branch;
  if (typeof branchName !== "string" || !branchName.trim()) {
    return res.status(400).json({ message: "A branch name is required" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    }).select("_id");
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    const branch = await Branch.findOne({
      repositoryId: repository._id,
      name: branchName,
    }).select("_id commitCount");
    if (!branch) {
      return res.status(404).json({ message: "Branch not found; sync branch analytics first" });
    }

    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 25, 1), 100);
    const filter = { repositoryId: repository._id, branchName };
    const [total, commits] = await Promise.all([
      BranchCommit.countDocuments(filter),
      BranchCommit.find(filter)
        .select("sha message authorName authorUsername authorAvatarUrl committerName committedAt authoredAt url")
        .sort({ committedAt: -1, sha: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    return res.status(200).json({
      branch: branchName,
      commits,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Repository branch commit listing failed:", error);
    return res.status(500).json({ message: "Unable to load branch commit history" });
  }
};

const getRepositoryBranchContributors = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }
  const branchName = req.query.branch;
  if (typeof branchName !== "string" || !branchName.trim()) {
    return res.status(400).json({ message: "A branch name is required" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    }).select("_id");
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    const branch = await Branch.findOne({
      repositoryId: repository._id,
      name: branchName,
    }).select("_id contributorCount");
    if (!branch) {
      return res.status(404).json({ message: "Branch not found; sync branch analytics first" });
    }

    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 25, 1), 100);
    const [result = { contributors: [], count: [] }] = await BranchCommit.aggregate([
      {
        $match: {
          repositoryId: repository._id,
          branchName,
          authorKey: { $exists: true, $ne: null },
        },
      },
      {
        $group: {
          _id: "$authorKey",
          username: { $first: "$authorUsername" },
          name: { $first: "$authorName" },
          avatarUrl: { $first: "$authorAvatarUrl" },
          commitCount: { $sum: 1 },
          latestCommitAt: { $max: "$committedAt" },
        },
      },
      { $sort: { commitCount: -1, username: 1, name: 1 } },
      {
        $facet: {
          contributors: [{ $skip: (page - 1) * limit }, { $limit: limit }],
          count: [{ $count: "total" }],
        },
      },
    ]);

    const total = result.count[0]?.total || 0;
    return res.status(200).json({
      contributors: result.contributors.map(({ _id, ...contributor }) => ({
        ...contributor,
        id: _id,
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Repository branch contributor listing failed:", error);
    return res.status(500).json({ message: "Unable to load branch contributors" });
  }
};

const startRepositoryBranchSync = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    });
    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }

    const repositoryId = repository._id.toString();
    if (branchSyncJobs.has(repositoryId)) {
      return res.status(202).json({ sync: serializeBranchSync(repository) });
    }
    const user = await getLinkedUser(req.user.user_id);
    if (branchSyncJobs.has(repositoryId)) {
      return res.status(202).json({ sync: serializeBranchSync(repository) });
    }

    branchSyncJobs.add(repositoryId);
    repository.branchSyncStatus = "syncing";
    repository.branchSyncStartedAt = new Date();
    repository.branchSyncCompletedAt = undefined;
    repository.branchSyncError = undefined;
    repository.branchSyncBranchCount = 0;
    repository.branchSyncBranchesProcessed = 0;
    repository.branchSyncCommitCount = 0;

    try {
      await repository.save();
    } catch (error) {
      branchSyncJobs.delete(repositoryId);
      throw error;
    }

    const updateProgress = async ({ totalBranches, processedBranches, processedCommits }) => {
      await Repository.updateOne(
        { _id: repository._id, userId: req.user.user_id },
        {
          $set: {
            branchSyncBranchCount: totalBranches,
            branchSyncBranchesProcessed: processedBranches,
            branchSyncCommitCount: processedCommits,
          },
        }
      );
    };

    const runSync = async () => {
      try {
        const result = await syncRepositoryBranches({
          repository,
          accessToken: user.githubAccessToken,
          onProgress: updateProgress,
        });
        await Repository.updateOne(
          { _id: repository._id, userId: req.user.user_id },
          {
            $set: {
              branchSyncStatus: "completed",
              branchSyncCompletedAt: new Date(),
              branchSyncBranchCount: result.branchCount,
              branchSyncBranchesProcessed: result.branchCount,
              branchSyncCommitCount: result.commitCount,
              branchSyncError: "",
            },
          }
        );
        enqueueRepositoryRagIndex(repository._id);
      } catch (error) {
        const message = String(error.response?.data?.message || error.message || "Branch history sync failed")
          .slice(0, 500);
        console.error("Repository branch sync failed:", error.response?.data || error.message);
        try {
          await Repository.updateOne(
            { _id: repository._id, userId: req.user.user_id },
            {
              $set: {
                branchSyncStatus: "failed",
                branchSyncCompletedAt: new Date(),
                branchSyncError: message,
              },
            }
          );
        } catch (statusError) {
          console.error("Failed to persist repository branch sync error:", statusError);
        }
      } finally {
        branchSyncJobs.delete(repositoryId);
      }
    };

    setImmediate(() => {
      void runSync();
    });

    return res.status(202).json({ sync: serializeBranchSync(repository) });
  } catch (error) {
    return sendGithubError(res, error, "Repository branch sync");
  }
};

const recoverRepositoryWebhooks = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid repository ID" });
  }

  try {
    const user = await getLinkedUser(req.user.user_id);
    const repository = await Repository.findOne({
      _id: req.params.id,
      userId: req.user.user_id,
    }).lean();

    if (!repository) {
      return res.status(404).json({ message: "Repository not found" });
    }
    if (!repository.webhookId || !repository.monitoringEnabled) {
      return res.status(409).json({
        message: "Webhook monitoring is not active for this repository.",
      });
    }

    const result = await recoverMissedWebhooksForRepository({
      repository,
      accessToken: user.githubAccessToken,
    });

    return res.status(200).json(result);
  } catch (error) {
    return sendGithubError(res, error, "Missed webhook recovery");
  }
};

const recoverAllRepositoryWebhooks = async (req, res) => {
  try {
    const result = await recoverMissedWebhooksForUser(req.user.user_id, { force: true });
    if (result.authExpired) {
      return res.status(409).json({
        message: "GitHub rejected the saved authorization (401). Open Settings, choose Reconnect GitHub, then retry.",
      });
    }
    return res.status(200).json(result);
  } catch (error) {
    return sendGithubError(res, error, "Missed webhook recovery");
  }
};

module.exports = {
  listRepositories,
  listAvailableRepositories,
  connectRepository,
  updateRepositoryWebhook,
  pauseRepositoryMonitoring,
  removeRepositoryWebhook,
  deleteRepository,
  getRepositoryBranches,
  getRepositoryBranchSyncStatus,
  getRepositoryBranchCommits,
  getRepositoryBranchContributors,
  startRepositoryBranchSync,
  recoverRepositoryWebhooks,
  recoverAllRepositoryWebhooks,
  stopMonitoring: deleteRepository,
};
