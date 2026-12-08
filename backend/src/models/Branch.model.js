const mongoose = require("mongoose");

const branchSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
            index: true,
        },

        name: {
            type: String,
            required: true,
        },

        protected: {
            type: Boolean,
            default: false,
        },

        headSha: String,

        headMessage: String,

        headAuthorName: String,

        headAuthorUsername: String,

        headAuthorAvatarUrl: String,

        headCommittedAt: Date,

        branchCreatedBy: String,

        branchCreatedAt: Date,

        commitCount: {
            type: Number,
            default: 0,
        },

        contributorCount: {
            type: Number,
            default: 0,
        },

        eventStats: {
            total: { type: Number, default: 0 },
            pushes: { type: Number, default: 0 },
            pushedCommits: { type: Number, default: 0 },
            pullRequests: { type: Number, default: 0 },
            mergedPullRequests: { type: Number, default: 0 },
            issues: { type: Number, default: 0 },
        },

        lastSyncedAt: Date,
    },
    {
        timestamps: true,
    }
);

branchSchema.index({ repositoryId: 1, name: 1 }, { unique: true });
branchSchema.index({ repositoryId: 1, headCommittedAt: -1 });

module.exports = mongoose.model("Branch", branchSchema);
