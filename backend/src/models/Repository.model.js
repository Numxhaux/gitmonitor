const mongoose = require("mongoose");

const repoSchema = new mongoose.Schema(
    {
        githubId: {
            type: Number,
            required: true,
            unique: true,
            index: true
        },

        // Monitor user who explicitly connected this repository.
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },

        name: {
            type: String,
            required: true,
        },

        fullName: {
            type: String,
            required: true,
            unique: true,
        },

        owner: {
            githubId: Number,
            username: String,
        },

        defaultBranch: String,

        private: Boolean,

        visibility: String,

        language: String,

        url: String,

        htmlUrl: String,

        description: String,

        stargazersCount: Number,

        forksCount: Number,

        webhookId: Number,

        webhookEvents: {
            type: [String],
            default: [],
        },

        webhookActive: {
            type: Boolean,
            default: false,
        },

        monitoringEnabled: {
            type: Boolean,
            default: true,
        },

        branchSyncStatus: {
            type: String,
            enum: ["never", "syncing", "completed", "failed"],
            default: "never",
        },

        branchSyncStartedAt: Date,

        branchSyncCompletedAt: Date,

        branchSyncError: String,

        branchSyncBranchCount: {
            type: Number,
            default: 0,
        },

        branchSyncBranchesProcessed: {
            type: Number,
            default: 0,
        },

        branchSyncCommitCount: {
            type: Number,
            default: 0,
        },

        ragIndexedAt: Date,

        ragTreeSha: String,

        ragChunkCount: {
            type: Number,
            default: 0,
        },

        ragIndexVersion: {
            type: Number,
            default: 1,
        },

        ragSyncStatus: {
            type: String,
            enum: ["never", "queued", "indexing", "completed", "failed"],
            default: "never",
        },

        ragSyncError: String,
    },
    {
        timestamps: true,
    }
);

module.exports = mongoose.model("Repository", repoSchema);