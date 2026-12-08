const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Branch = require("../models/Branch.model");
const BranchCommit = require("../models/BranchCommit.model");
const Event = require("../models/Events.models");
const {
  getGithubRepositoryBranches,
  getGithubBranchCommitPage,
} = require("./github.service");

const getCommitData = (commit, repositoryId, branchName, syncRunId) => {
  if (!commit || typeof commit.sha !== "string" || !commit.sha) {
    throw new Error(`GitHub returned an invalid commit for branch ${branchName}`);
  }

  const author = commit.author;
  const committer = commit.committer;
  const commitAuthor = commit.commit?.author;
  const commitCommitter = commit.commit?.committer;
  const authorUsername = author?.login || undefined;
  const authorName = commitAuthor?.name || undefined;
  const authorEmail = commitAuthor?.email || undefined;
  const authorKey = authorUsername
    ? `user:${authorUsername.toLowerCase()}`
    : authorEmail
      ? `email:${crypto.createHash("sha256").update(authorEmail.toLowerCase()).digest("hex")}`
      : authorName
        ? `name:${authorName.toLowerCase()}`
        : undefined;

  return {
    repositoryId,
    branchName,
    sha: commit.sha,
    message: commit.commit?.message || "",
    authorName,
    authorUsername,
    authorAvatarUrl: author?.avatar_url,
    authorKey,
    committerName: commitCommitter?.name,
    authoredAt: commitAuthor?.date ? new Date(commitAuthor.date) : undefined,
    committedAt: commitCommitter?.date
      ? new Date(commitCommitter.date)
      : commitAuthor?.date
        ? new Date(commitAuthor.date)
        : undefined,
    url: commit.html_url,
    syncRunId,
  };
};

const getBranchEventStats = async (repositoryId, branchName) => {
  const [stats] = await Event.aggregate([
    {
      $match: {
        repositoryId,
        $or: [{ branch: branchName }, { baseBranch: branchName }],
      },
    },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        pushes: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$eventType", "push"] }, { $eq: ["$branch", branchName] }] },
              1,
              0,
            ],
          },
        },
        pushedCommits: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ["$eventType", "push"] }, { $eq: ["$branch", branchName] }] },
              "$commitCount",
              0,
            ],
          },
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
  ]);

  return {
    total: stats?.total || 0,
    pushes: stats?.pushes || 0,
    pushedCommits: stats?.pushedCommits || 0,
    pullRequests: stats?.pullRequests || 0,
    mergedPullRequests: stats?.mergedPullRequests || 0,
    issues: stats?.issues || 0,
  };
};

const getBranchCreationEvent = async (repositoryId, branchName) =>
  Event.findOne({
    repositoryId,
    eventType: "create",
    branch: branchName,
    created: true,
  })
    .sort({ occurredAt: 1, createdAt: 1 })
    .populate("actorId", "username")
    .lean();

const syncRepositoryBranches = async ({
  repository,
  accessToken,
  onProgress,
}) => {
  const repositoryId = repository._id;
  const syncRunId = new mongoose.Types.ObjectId().toString();
  const githubBranches = await getGithubRepositoryBranches({
    accessToken,
    owner: repository.owner.username,
    repository: repository.name,
  });
  const branchNames = githubBranches.map((branch) => branch.name);
  let processedBranches = 0;
  let processedCommits = 0;
  await onProgress?.({ totalBranches: githubBranches.length, processedBranches, processedCommits });

  for (const githubBranch of githubBranches) {
    const branchName = githubBranch.name;
    const headCommit = githubBranch.commit || {};
    const headDetails = headCommit.commit || {};
    const branch = await Branch.findOneAndUpdate(
      { repositoryId, name: branchName },
      {
        $set: {
          repositoryId,
          name: branchName,
          protected: Boolean(githubBranch.protected),
          headSha: headCommit.sha,
          headMessage: headDetails.message,
          headAuthorName: headDetails.author?.name,
          headAuthorUsername: headCommit.author?.login,
          headAuthorAvatarUrl: headCommit.author?.avatar_url,
          headCommittedAt: headDetails.committer?.date || headDetails.author?.date,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    let page = 1;
    let pageCommits = [];
    let commitCount = 0;
    const contributors = new Set();
    do {
      pageCommits = await getGithubBranchCommitPage({
        accessToken,
        owner: repository.owner.username,
        repository: repository.name,
        branch: branchName,
        page,
      });
      if (!Array.isArray(pageCommits)) {
        throw new Error(`GitHub returned an invalid commit page for branch ${branchName}`);
      }

      const operations = pageCommits.map((commit) => {
        const fields = getCommitData(commit, repositoryId, branchName, syncRunId);
        if (fields.authorKey) contributors.add(fields.authorKey);
        return {
          updateOne: {
            filter: {
              repositoryId,
              branchName,
              sha: fields.sha,
            },
            update: { $set: fields },
            upsert: true,
          },
        };
      });

      if (operations.length) {
        await BranchCommit.bulkWrite(operations, { ordered: true });
        commitCount += operations.length;
      }
      page += 1;
    } while (pageCommits.length === 100);

    await BranchCommit.deleteMany({
      repositoryId,
      branchName,
      syncRunId: { $ne: syncRunId },
    });

    const [eventStats, creationEvent] = await Promise.all([
      getBranchEventStats(repositoryId, branchName),
      getBranchCreationEvent(repositoryId, branchName),
    ]);
    const branchUpdate = {
      commitCount,
      contributorCount: contributors.size,
      eventStats,
      lastSyncedAt: new Date(),
    };
    if (creationEvent) {
      branchUpdate.branchCreatedAt = creationEvent.occurredAt || creationEvent.createdAt;
      branchUpdate.branchCreatedBy = creationEvent.actorId?.username || undefined;
    }

    await Branch.updateOne(
      { _id: branch._id },
      { $set: branchUpdate }
    );

    processedBranches += 1;
    processedCommits += commitCount;
    await onProgress?.({
      totalBranches: githubBranches.length,
      processedBranches,
      processedCommits,
    });
  }

  await Promise.all([
    Branch.deleteMany({ repositoryId, name: { $nin: branchNames } }),
    BranchCommit.deleteMany({ repositoryId, branchName: { $nin: branchNames } }),
  ]);

  return {
    branchCount: githubBranches.length,
    commitCount: processedCommits,
  };
};

module.exports = {
  syncRepositoryBranches,
};
