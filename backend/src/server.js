require("dotenv").config();

const app = require("./app");
const connectDB = require("./config/db.js");

const PORT = process.env.PORT || 3000;

const startServer = async () => {
    await connectDB();

    app.listen(PORT, () => {
        console.log(`Server is running on ${PORT}`);
    });
};

startServer().catch((error) => {
    console.error("Server startup failed; HTTP server was not started:", error);
    process.exit(1);
});