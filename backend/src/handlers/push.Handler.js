const Event = require("../models/Events.models");
const Commit = require("../models/Commit.model");
const {
    findMonitoredRepository,
    upsertGitHubActor,
} = require("../services/webhookIdentity.service");
const { enqueueRepositoryRagIndex } = require("../services/rag-queue.service");

const pushHandler = async (payload, deliveryId) => {
    console.log("Reached Push Handler");

    const repoData = payload.repository;
    const repo = await findMonitoredRepository(repoData);

    if (!repo) {
        console.warn(`Ignoring push for unmonitored repository: ${repoData.full_name || repoData.id}`);
        return null;
    }

    const actor = await upsertGitHubActor(payload.sender);
    const commits = payload.commits ?? [];

    if (!Array.isArray(commits)) {
        throw new Error("Push webhook commits must be an array");
    }

    const commitWrites = commits.map((commit) => {
        if (!commit || typeof commit.id !== "string" || !commit.id) {
            throw new Error("Push webhook contains a commit without a SHA");
        }

        const fields = {
            repositoryId: repo._id,
            sha: commit.id,
        };

        if (typeof commit.message === "string") fields.message = commit.message;
        if (typeof commit.tree_id === "string") fields.treeSha = commit.tree_id;
        if (typeof commit.url === "string") fields.url = commit.url;
        if (typeof commit.author?.name === "string") fields.authorName = commit.author.name;
        if (typeof commit.author?.username === "string") fields.authorUsername = commit.author.username;
        if (typeof commit.committer?.name === "string") fields.committerName = commit.committer.name;
        if (typeof commit.committer?.username === "string") fields.committerUsername = commit.committer.username;
        if (typeof commit.timestamp === "string") fields.committedAt = new Date(commit.timestamp);
        if (Array.isArray(commit.added)) fields.addedFiles = commit.added;
        if (Array.isArray(commit.removed)) fields.removedFiles = commit.removed;
        if (Array.isArray(commit.modified)) fields.modifiedFiles = commit.modified;

        return {
            filter: { sha: commit.id },
            fields,
        };
    });

    const eventData = {
        eventType: "push",
        repositoryId: repo._id,
        ref: payload.ref,
        branch: payload.ref?.replace("refs/heads/", ""),
        beforeSha: payload.before,
        afterSha: payload.after,
        forced: payload.forced,
        created: payload.created,
        deleted: payload.deleted,
        compareUrl: payload.compare,
        commitCount: commits.length,
        headCommitSha: payload.head_commit?.id,
        occurredAt: payload.head_commit?.timestamp,
        status: "received",
    };

    if (actor) {
        eventData.actorId = actor._id;
    }

    const event = await Event.findOneAndUpdate(
        { deliveryId },
        { $setOnInsert: { deliveryId, ...eventData } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    const operations = commitWrites.map(({ filter, fields }) => ({
        updateOne: {
            filter: { ...filter, eventId: event._id },
            update: {
                $set: { ...fields, eventId: event._id },
            },
            upsert: true,
        },
    }));

    if (operations.length > 0) {
        await Commit.bulkWrite(operations, { ordered: true });
    }

    const processedAt = new Date();
    await Event.updateOne(
        { _id: event._id },
        { $set: { status: "processed", processedAt } }
    );

    console.log("Push event saved:", event._id);

    const changedPaths = [];
    const removedPaths = [];
    for (const commit of commits) {
        if (Array.isArray(commit.added)) changedPaths.push(...commit.added);
        if (Array.isArray(commit.modified)) changedPaths.push(...commit.modified);
        if (Array.isArray(commit.removed)) removedPaths.push(...commit.removed);
    }
    enqueueRepositoryRagIndex(repo._id, {
        changedPaths,
        removedPaths,
        filesChanged: changedPaths.length > 0 || removedPaths.length > 0,
    });

    event.status = "processed";
    event.processedAt = processedAt;
    return event;
};

module.exports = pushHandler;