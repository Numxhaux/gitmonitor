  const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const webhookRoutes = require("./routes/webhook.routes");
const authRoutes = require("./routes/auth.routes");
const eventsRoutes = require("./routes/events.routes");
const repositoryRoutes = require("./routes/repositories.routes");
const aiRoutes = require("./routes/ai.routes");

const app = express();

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  })
);

app.use(express.json({
  verify: (req, res, buffer) => {
    req.rawBody = Buffer.from(buffer);
  },
}));

app.use(cookieParser());

app.use("/api/webhooks", webhookRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/repositories", repositoryRoutes);
app.use("/api/events", eventsRoutes);
app.use("/api/ai", aiRoutes);

app.get("/", (req, res) => {
  res.status(200).json({
    message: "App is Running",
  });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    ok: true,
    status: "healthy",
    uptimeSeconds: Math.round(process.uptime()),
  });
});

module.exports = app;