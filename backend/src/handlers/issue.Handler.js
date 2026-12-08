const Event = require("../models/Events.models");
const {
    findMonitoredRepository,
    upsertGitHubActor,
} = require("../services/webhookIdentity.service");
const { enqueueRepositoryRagIndex } = require("../services/rag-queue.service");

const issuesHandler = async (payload, deliveryId) => {
    console.log("Reached Issues Handler");

    const repoData = payload.repository;
    const repo = await findMonitoredRepository(repoData);

    if (!repo) {
        console.warn(`Ignoring issue for unmonitored repository: ${repoData.full_name || repoData.id}`);
        return null;
    }

    const actor = await upsertGitHubActor(payload.sender);
    const bodySnippet =
        typeof payload.issue?.body === "string" && payload.issue.body.trim()
            ? payload.issue.body.trim().slice(0, 1000)
            : undefined;

    // Event
    const event = await Event.findOneAndUpdate(
        { deliveryId },
        {
            $setOnInsert: {
                eventType: "issues",
                repositoryId: repo._id,
                actorId: actor?._id,
                action: payload.action,
                number: payload.issue?.number,
                title: payload.issue?.title,
                ...(bodySnippet ? { bodySnippet } : {}),
                state: payload.issue?.state,
                url: payload.issue?.html_url,
                occurredAt: payload.issue?.updated_at || payload.issue?.created_at,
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

    console.log("Issue event saved:", event._id);
    enqueueRepositoryRagIndex(repo._id);

    return event;
};

module.exports = issuesHandler;