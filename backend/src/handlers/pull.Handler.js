const Event = require("../models/Events.models");
const {
    findMonitoredRepository,
    upsertGitHubActor,
} = require("../services/webhookIdentity.service");
const { enqueueRepositoryRagIndex } = require("../services/rag-queue.service");

const pullHandler = async (payload, deliveryId) => {
    console.log("Reached Pull Request Handler");

    const repoData = payload.repository;
    const repo = await findMonitoredRepository(repoData);

    if (!repo) {
        console.warn(`Ignoring pull request for unmonitored repository: ${repoData.full_name || repoData.id}`);
        return null;
    }

    const actor = await upsertGitHubActor(payload.sender);
    const bodySnippet =
        typeof payload.pull_request?.body === "string" && payload.pull_request.body.trim()
            ? payload.pull_request.body.trim().slice(0, 1000)
            : undefined;

    // Event
    const event = await Event.findOneAndUpdate(
        { deliveryId },
        {
            $setOnInsert: {
                eventType: "pull_request",
                repositoryId: repo._id,
                actorId: actor?._id,
                action: payload.action,
                number: payload.pull_request?.number || payload.number,
                title: payload.pull_request?.title,
                pullRequestAuthor: payload.pull_request?.user?.login,
                ...(bodySnippet ? { bodySnippet } : {}),
                state: payload.pull_request?.state,
                url: payload.pull_request?.html_url,
                merged: payload.pull_request?.merged,
                occurredAt:
                    payload.pull_request?.updated_at ||
                    payload.pull_request?.created_at,
                branch: payload.pull_request?.head?.ref || payload.pull_request?.base?.ref,
                baseBranch: payload.pull_request?.base?.ref,
                status: "processed",
                processedAt: new Date(),
            },
        },
        {
            new: true,
            upsert: true,
            setDefaultsOnInsert: true,
        }
    );

    console.log("Pull Request event saved:", event._id);
    enqueueRepositoryRagIndex(repo._id);

    return event;
};

module.exports = pullHandler;