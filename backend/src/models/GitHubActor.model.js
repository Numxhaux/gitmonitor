const mongoose = require("mongoose");

const gitHubActorSchema = new mongoose.Schema(
    {
        githubId: {
            type: Number,
            required: true,
            unique: true,
            index: true,
        },

        username: {
            type: String,
            trim: true,
        },

        avatarUrl: String,

        profileUrl: String,
    },
    {
        timestamps: true,
    }
);

module.exports = mongoose.model("GitHubActor", gitHubActorSchema);
