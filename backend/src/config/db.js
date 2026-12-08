const mongoose = require("mongoose");

const connectDb = async () => {
    if (!process.env.MONGODB_URI) {
        throw new Error("MONGODB_URI is not configured");
    }

    await mongoose.connect(process.env.MONGODB_URI);
    console.log("Db is connected successfully");
};

module.exports = connectDb;