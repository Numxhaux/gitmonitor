const mongoose = require("mongoose");

const branchCommitSchema = new mongoose.Schema(
    {
        repositoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Repository",
            required: true,
            index: true,
        },

        branchName: {
            type: String,
            required: true,
        },

        sha: {
            type: String,
            required: true,
        },

        message: String,

        authorName: String,

        authorUsername: String,

        authorAvatarUrl: String,

        authorKey: String,

        committerName: String,

        committedAt: Date,

        authoredAt: Date,

        url: String,

        syncRunId: String,
    },
    {
        timestamps: true,
    }
);

branchCommitSchema.index(
    { repositoryId: 1, branchName: 1, sha: 1 },
    { unique: true }
);
branchCommitSchema.index({ repositoryId: 1, branchName: 1, committedAt: -1 });
branchCommitSchema.index({ repositoryId: 1, authorKey: 1 });

module.exports = mongoose.model("BranchCommit", branchCommitSchema);
