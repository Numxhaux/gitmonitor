const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const {
    getEvents,
    getEventFilters,
    getEvent,
    getDashboard,
} = require("../controllers/events.controller");

const router = express.Router();

router.use(authMiddleware);
router.get("/dashboard", getDashboard);
router.get("/filters", getEventFilters);
router.get("/", getEvents);
router.get("/:id", getEvent);

module.exports = router;