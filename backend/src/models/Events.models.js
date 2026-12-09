const mongoose = require("mongoose");

const eventSchema = new mongoose.Schema(
    {
        deliveryId: {
            type: String,
            required:true, 
            unique: true,
            index: true,
        },

        eventType: {
            type: String,
            required: true,
            index: true,
        },

        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
            index:true,
        },

        actorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "GitHubActor",
        },

        action: String,

        number: Number,

        title: String,

        bodySnippet: String,

        pullRequestAuthor: String,

        state: String,

        url: String,

        merged: Boolean,

        occurredAt: Date,

        branch: String,

        baseBranch: String,

        ref: String,

        beforeSha: String,

        afterSha: String,

        forced: Boolean,

        created: Boolean,

        deleted: Boolean,

        compareUrl: String,

        commitCount: {
            type: Number,
            default: 0,
        },

        headCommitSha: String,

        status: {
            type: String,
            enum: ["received", "processed", "failed"],
            default: "received",
        },

        receivedAt: {
            type: Date,
            default: Date.now,
        },

        processedAt: Date,
    },
    {
        timestamps: true,
    }
);

module.exports = mongoose.model("Event", eventSchema);