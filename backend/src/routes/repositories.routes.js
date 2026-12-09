const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const {
  listRepositories,
  listAvailableRepositories,
  connectRepository,
  updateRepositoryWebhook,
  pauseRepositoryMonitoring,
  removeRepositoryWebhook,
  deleteRepository,
  getRepositoryBranches,
  getRepositoryBranchSyncStatus,
  getRepositoryBranchCommits,
  getRepositoryBranchContributors,
  startRepositoryBranchSync,
  recoverRepositoryWebhooks,
  recoverAllRepositoryWebhooks,
} = require("../controllers/repositories.controller");

const router = express.Router();

router.use(authMiddleware);
router.get("/", listRepositories);
router.get("/available", listAvailableRepositories);
router.post("/", connectRepository);
router.post("/webhooks/recover-all", recoverAllRepositoryWebhooks);
router.post("/:id/webhook", updateRepositoryWebhook);
router.get("/:id/branches", getRepositoryBranches);
router.get("/:id/branches/sync", getRepositoryBranchSyncStatus);
router.get("/:id/branch-commits", getRepositoryBranchCommits);
router.get("/:id/branch-contributors", getRepositoryBranchContributors);
router.post("/:id/branches/sync", startRepositoryBranchSync);
router.post("/:id/webhooks/recover", recoverRepositoryWebhooks);
router.patch("/:id/pause", pauseRepositoryMonitoring);
router.delete("/:id/webhook", removeRepositoryWebhook);
router.delete("/:id", deleteRepository);

module.exports = router;
