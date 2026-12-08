require("dotenv").config();

const app = require("./app");
const connectDB = require("./config/db.js");
const pgvector = require("./services/pgvector.service");

const PORT = process.env.PORT || 3000;

const startServer = async () => {
    await connectDB();

    if (pgvector.isPgVectorEnabled()) {
        try {
            await pgvector.ensureSchema();
            console.log("pgvector schema is ready");
        } catch (pgError) {
            console.warn("pgvector initialization deferred:", pgError.message);
        }
    }

    app.listen(PORT, () => {
        console.log(`Server is running on ${PORT}`);
    });
};

startServer().catch((error) => {
    console.error("Server startup failed; HTTP server was not started:", error);
    process.exit(1);
});