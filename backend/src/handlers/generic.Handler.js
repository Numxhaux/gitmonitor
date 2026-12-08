const Event = require("../models/Events.models");
const {
    findMonitoredRepository,
    upsertGitHubActor,
} = require("../services/webhookIdentity.service");
const { enqueueRepositoryRagIndex } = require("../services/rag-queue.service");

const genericHandler = async (eventType, payload, deliveryId) => {
    if (!payload?.repository) {
        console.warn(`Ignoring ${eventType} webhook without repository information`);
        return null;
    }

    const repo = await findMonitoredRepository(payload.repository);
    if (!repo) {
        console.warn(`Ignoring ${eventType} for unmonitored repository: ${payload.repository?.full_name || payload.repository?.id}`);
        return null;
    }

    const actor = await upsertGitHubActor(payload.sender);
    const pullRequest = payload.pull_request;
    const issue = payload.issue;
    const ref = typeof payload.ref === "string" ? payload.ref : undefined;
    const branch = pullRequest?.head?.ref
        || payload.workflow_run?.head_branch
        || payload.check_suite?.head_branch
        || payload.check_run?.check_suite?.head_branch
        || payload.deployment?.ref
        || (ref?.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : undefined)
        || (payload.ref_type === "branch" ? ref : undefined);
    const occurredAt = issue?.updated_at
        || pullRequest?.updated_at
        || payload.release?.published_at
        || payload.workflow_run?.updated_at
        || payload.check_run?.completed_at
        || payload.created_at
        || payload.updated_at;
    const eventData = {
        eventType,
        repositoryId: repo._id,
        action: payload.action,
        created: eventType === "create" && payload.ref_type === "branch",
        number: pullRequest?.number || issue?.number || payload.number,
        title: pullRequest?.title
            || issue?.title
            || payload.release?.name
            || payload.workflow?.name
            || payload.check_run?.name
            || payload.workflow_run?.name,
        state: pullRequest?.state
            || issue?.state
            || payload.workflow_run?.conclusion
            || payload.deployment_status?.state
            || payload.state,
        url: pullRequest?.html_url
            || issue?.html_url
            || payload.release?.html_url
            || payload.workflow_run?.html_url
            || payload.check_run?.html_url
            || payload.deployment_status?.target_url,
        merged: pullRequest?.merged,
        occurredAt,
        branch,
        baseBranch: pullRequest?.base?.ref,
        ref,
        status: "processed",
        processedAt: new Date(),
    };

    if (actor) {
        eventData.actorId = actor._id;
    }

    const saved = await Event.findOneAndUpdate(
        { deliveryId },
        { $setOnInsert: { deliveryId, ...eventData } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    enqueueRepositoryRagIndex(repo._id);
    return saved;
};

module.exports = genericHandler;
