const Repository = require("../models/Repository.model");
const GitHubActor = require("../models/GitHubActor.model");

const findMonitoredRepository = async (repositoryData) => {
    if (!Number.isSafeInteger(repositoryData?.id) || repositoryData.id <= 0) {
        throw new Error("Webhook payload has no valid repository ID");
    }

    return Repository.findOne({
        githubId: repositoryData.id,
        userId: { $exists: true, $ne: null },
        monitoringEnabled: { $ne: false },
    });
};

const upsertGitHubActor = async (sender) => {
    if (!Number.isSafeInteger(sender?.id) || sender.id <= 0) {
        return null;
    }

    const actorFields = {};

    if (typeof sender.login === "string") {
        actorFields.username = sender.login;
    }
    if (typeof sender.avatar_url === "string") {
        actorFields.avatarUrl = sender.avatar_url;
    }
    if (typeof sender.html_url === "string") {
        actorFields.profileUrl = sender.html_url;
    }

    return GitHubActor.findOneAndUpdate(
        { githubId: sender.id },
        {
            $set: actorFields,
            $setOnInsert: { githubId: sender.id },
        },
        {
            new: true,
            upsert: true,
        }
    );
};

module.exports = {
    findMonitoredRepository,
    upsertGitHubActor,
};
