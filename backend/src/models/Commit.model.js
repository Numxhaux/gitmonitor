const mongoose = require("mongoose");

const commitSchema = new mongoose.Schema(
    {
        sha: {
            type: String,
            required: true,
            index: true,
        },

        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
        },

        eventId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Event",
            required: true,
        },

        authorName: String,

        authorUsername: String,

        committerName: String,

        committerUsername: String,

        message: String,

        treeSha: String,

        committedAt: Date,

        url: String,

        addedFiles: [String],

        removedFiles: [String],

        modifiedFiles: [String],
    },
    {
        timestamps: true,
    }
);

commitSchema.index({ eventId: 1, sha: 1 }, { unique: true });

module.exports = mongoose.model("Commit", commitSchema);