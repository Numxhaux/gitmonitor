const mongoose = require("mongoose");
const Event = require("../models/Events.models");
const Repository = require("../models/Repository.model");
const Branch = require("../models/Branch.model");
const GitHubActor = require("../models/GitHubActor.model");
const Commit = require("../models/Commit.model");

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MAIN_EVENT_ACTIONS = [
  "opened",
  "assigned",
  "unassigned",
  "closed",
  "reopened",
  "transferred",
  "deleted",
  "converted_to_draft",
  "ready_for_review",
];
const SUB_EVENT_TYPES = [
  "issue_comment",
  "pull_request_review",
  "pull_request_review_comment",
  "commit_comment",
  "check_run",
  "check_suite",
  "workflow_run",
  "workflow_job",
  "status",
  "deployment_status",
];

const getEventTypeLabel = (eventType) => {
  const labels = {
    issues: "Issue",
    pull_request: "Pull request",
  };
  return labels[eventType]
    || eventType.replace(/[_-]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
};

const getActionLabel = (eventType, action) => {
  if (!action) return "";
  if (eventType === "issues" && action === "opened") return "created";
  if (eventType === "issues" && action === "edited") return "updated";
  return action.replace(/_/g, " ");
};

const getActivityLabel = (eventType, action) => {
  const typeLabel = getEventTypeLabel(eventType);
  const actionLabel = getActionLabel(eventType, action);
  return actionLabel ? `${typeLabel} ${actionLabel}` : typeLabel;
};

const getEventCategory = (event) => {
  if (["issues", "pull_request"].includes(event.eventType)) {
    return MAIN_EVENT_ACTIONS.includes(event.action) ? "main" : "sub";
  }
  return SUB_EVENT_TYPES.includes(event.eventType) ? "sub" : "main";
};

const getCategoryFilter = (category) => {
  if (category === "sub") {
    return {
      $or: [
        { eventType: { $in: SUB_EVENT_TYPES } },
        {
          eventType: { $in: ["issues", "pull_request"] },
          action: { $nin: MAIN_EVENT_ACTIONS },
        },
      ],
    };
  }
  return {
    $and: [
      { eventType: { $nin: SUB_EVENT_TYPES } },
      {
        $or: [
          { eventType: { $nin: ["issues", "pull_request"] } },
          {
            eventType: { $in: ["issues", "pull_request"] },
            action: { $in: MAIN_EVENT_ACTIONS },
          },
        ],
      },
    ],
  };
};

const getOwnedRepositoryIds = async (userId, repositoryId) => {
  const filter = { userId };
  if (repositoryId) {
    if (!mongoose.isValidObjectId(repositoryId)) {
      const error = new Error("Invalid repository ID");
      error.statusCode = 400;
      throw error;
    }
    filter._id = repositoryId;
  }

  const repositories = await Repository.find(filter).select("_id").lean();
  if (repositoryId && repositories.length === 0) {
    const error = new Error("Repository not found");
    error.statusCode = 404;
    throw error;
  }
  return repositories.map((repository) => repository._id);
};

const buildEventMessage = (event) => {
  const actor = event.actorId?.username || "A GitHub user";
  if (event.eventType === "push") {
    const count = event.commitCount || 0;
    return `${actor} pushed ${count} commit${count === 1 ? "" : "s"} to ${event.branch || "the repository"}`;
  }

  if (event.eventType === "pull_request" || event.eventType === "issues") {
    const label = event.eventType === "pull_request" ? "pull request" : "issue";
    const number = event.number ? ` #${event.number}` : "";
    const action = event.action ? ` ${getActionLabel(event.eventType, event.action)}` : " updated";
    const title = event.title ? `: ${event.title}` : "";
    return `${actor}${action} ${label}${number}${title}`;
  }

  const label = ["create", "delete"].includes(event.eventType) && event.branch
    ? "branch"
    : event.eventType.replace(/_/g, " ");
  const action = event.action ? `${event.action.replace(/_/g, " ")} ` : "";
  const branch = event.branch
    ? `${["create", "delete"].includes(event.eventType) ? " " : " on "}${event.branch}`
    : "";
  const title = event.title ? `: ${event.title}` : "";
  return `${actor} ${action}${label}${branch}${title}`;
};

const getDisplayStatus = (event) => {
  if (event.eventType === "push") return "success";
  if (event.eventType === "pull_request" && event.merged) return "merged";
  if (["pull_request", "issues"].includes(event.eventType)) return event.state || "open";
  return event.state || event.action || "received";
};

const serializeEvent = (event) => ({
  ...event,
  id: event._id,
  type: event.eventType === "issues" ? "issue" : event.eventType,
  actionLabel: getActionLabel(event.eventType, event.action),
  activityLabel: getActivityLabel(event.eventType, event.action),
  category: getEventCategory(event),
  repository: event.repositoryId?.fullName || event.repositoryId?.name || "",
  user: event.actorId?.username || "Unknown actor",
  avatar: event.actorId?.username?.charAt(0).toUpperCase() || "?",
  message: buildEventMessage(event),
  status: getDisplayStatus(event),
  timestamp: event.occurredAt || event.createdAt,
});

const populateEventQuery = (query) =>
  query
    .populate("repositoryId", "name fullName htmlUrl")
    .populate("actorId", "username avatarUrl profileUrl")
    .lean();

const getEvents = async (req, res) => {
  try {
    const repositoryIds = await getOwnedRepositoryIds(
      req.user.user_id,
      req.query.repositoryId
    );
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 25, 1), 100);
    const filter = { repositoryId: { $in: repositoryIds } };

    if (req.query.type && req.query.type !== "all") {
      const eventType = req.query.type === "issue" ? "issues" : req.query.type;
      if (!/^[a-z][a-z0-9_]*$/.test(eventType)) {
        return res.status(400).json({ message: "Unsupported event type" });
      }
      filter.eventType = eventType;
    }
    if (req.query.actionFilter && req.query.actionFilter !== "all") {
      if (typeof req.query.actionFilter !== "string") {
        return res.status(400).json({ message: "Unsupported event action" });
      }
      const [actionEventType, action, ...extra] = req.query.actionFilter.split(":");
      if (
        extra.length > 0
        ||
        !/^[a-z][a-z0-9_]*$/.test(actionEventType || "")
        || !/^[a-z][a-z0-9_]*$/.test(action || "")
      ) {
        return res.status(400).json({ message: "Unsupported event action" });
      }
      filter.$and = [
        ...(filter.$and || []),
        { eventType: actionEventType, action },
      ];
    }
    if (req.query.category && req.query.category !== "all") {
      if (!["main", "sub"].includes(req.query.category)) {
        return res.status(400).json({ message: "Unsupported event category" });
      }
      filter.$and = [
        ...(filter.$and || []),
        getCategoryFilter(req.query.category),
      ];
    }
    if (req.query.branch && req.query.branch !== "all") {
      filter.$and = [
        ...(filter.$and || []),
        {
          $or: [
            { branch: req.query.branch },
            { baseBranch: req.query.branch },
          ],
        },
      ];
    }
    if (req.query.actor && req.query.actor !== "all") {
      const actorIds = await GitHubActor.find({
        username: new RegExp(`^${escapeRegex(req.query.actor)}$`, "i"),
      }).distinct("_id");
      filter.actorId = { $in: actorIds };
    }
    if (req.query.search) {
      const search = new RegExp(escapeRegex(req.query.search), "i");
      const matchingActors = await GitHubActor.find({ username: search }).distinct("_id");
      const matchingRepositories = await Repository.find({
        _id: { $in: repositoryIds },
        fullName: search,
      }).distinct("_id");
      const searchFilter = {
        $or: [
          { title: search },
          { branch: search },
          { baseBranch: search },
          { actorId: { $in: matchingActors } },
          { repositoryId: { $in: matchingRepositories } },
        ],
      };
      filter.$and = [...(filter.$and || []), searchFilter];
    }
    if (req.query.from || req.query.to) {
      filter.occurredAt = {};
      if (req.query.from) {
        const from = new Date(req.query.from);
        if (Number.isNaN(from.getTime())) {
          return res.status(400).json({ message: "Invalid from date" });
        }
        filter.occurredAt.$gte = from;
      }
      if (req.query.to) {
        const to = new Date(req.query.to);
        if (Number.isNaN(to.getTime())) {
          return res.status(400).json({ message: "Invalid to date" });
        }
        filter.occurredAt.$lte = to;
      }
    }

    const [total, events] = await Promise.all([
      Event.countDocuments(filter),
      populateEventQuery(
        Event.find(filter)
          .sort({ occurredAt: -1, createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
      ),
    ]);

    return res.status(200).json({
      events: events.map(serializeEvent),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error("Event listing failed:", error);
    return res.status(500).json({ message: "Unable to load events" });
  }
};

const getEventFilters = async (req, res) => {
  try {
    const repositoryIds = await getOwnedRepositoryIds(
      req.user.user_id,
      req.query.repositoryId
    );
    const repositoryFilter = { repositoryId: { $in: repositoryIds } };
    const [branches, baseBranches, storedBranches, eventTypes, actorIds, actionPairs] = await Promise.all([
      Event.distinct("branch", repositoryFilter),
      Event.distinct("baseBranch", repositoryFilter),
      Branch.distinct("name", { repositoryId: { $in: repositoryIds } }),
      Event.distinct("eventType", repositoryFilter),
      Event.distinct("actorId", {
        ...repositoryFilter,
        actorId: { $exists: true },
      }),
      Event.aggregate([
        {
          $match: {
            ...repositoryFilter,
            action: { $type: "string", $ne: "" },
          },
        },
        { $group: { _id: { eventType: "$eventType", action: "$action" } } },
        { $sort: { "_id.eventType": 1, "_id.action": 1 } },
      ]),
    ]);
    const uniqueBranches = [...new Set([...branches, ...baseBranches, ...storedBranches])]
      .filter((branch) => typeof branch === "string" && branch.trim())
      .sort((left, right) => left.localeCompare(right));
    const users = actorIds.length
      ? await GitHubActor.find({ _id: { $in: actorIds } }).distinct("username")
      : [];

    return res.status(200).json({
      branches: uniqueBranches,
      eventTypes: eventTypes.filter((eventType) => typeof eventType === "string").sort(),
      actions: actionPairs.map(({ _id: { eventType, action } }) => ({
        value: `${eventType}:${action}`,
        label: getActivityLabel(eventType, action),
      })),
      users: users.filter((username) => typeof username === "string").sort(),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error("Event filter listing failed:", error);
    return res.status(500).json({ message: "Unable to load event filters" });
  }
};

const getEvent = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid event ID" });
    }

    const repositoryIds = await getOwnedRepositoryIds(req.user.user_id);
    const event = await populateEventQuery(
      Event.findOne({
        _id: req.params.id,
        repositoryId: { $in: repositoryIds },
      })
    );
    if (!event) {
      return res.status(404).json({ message: "Event not found" });
    }

    const commits = await Commit.find({ eventId: event._id })
      .sort({ committedAt: 1, sha: 1 })
      .lean();

    return res.status(200).json({
      event: {
        ...serializeEvent(event),
        commits,
        changedFiles: [
          ...new Set(
            commits.flatMap((commit) => [
              ...(commit.addedFiles || []),
              ...(commit.modifiedFiles || []),
              ...(commit.removedFiles || []),
            ])
          ),
        ],
      },
    });
  } catch (error) {
    console.error("Event lookup failed:", error);
    return res.status(500).json({ message: "Unable to load event" });
  }
};

const getDashboard = async (req, res) => {
  try {
    const category = req.query.category || "main";
    if (!["main", "sub", "all"].includes(category)) {
      return res.status(400).json({ message: "Unsupported event category" });
    }
    const repositoryIds = await getOwnedRepositoryIds(
      req.user.user_id,
      req.query.repositoryId
    );
    const match = { repositoryId: { $in: repositoryIds } };
    const recentMatch = category === "all"
      ? match
      : { $and: [match, getCategoryFilter(category)] };
    const weekStart = new Date();
    weekStart.setUTCHours(0, 0, 0, 0);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);

    const [counts, dailyCounts, recentEvents] = await Promise.all([
      Event.aggregate([
        { $match: match },
        {
          $group: {
            _id: { eventType: "$eventType", action: "$action" },
            count: { $sum: 1 },
          },
        },
      ]),
      Event.aggregate([
        { $match: match },
        {
          $addFields: {
            activityAt: { $ifNull: ["$occurredAt", "$createdAt"] },
          },
        },
        { $match: { activityAt: { $gte: weekStart } } },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m-%d", date: "$activityAt" },
            },
            value: { $sum: 1 },
          },
        },
      ]),
      populateEventQuery(
        Event.find(recentMatch)
          .sort({ occurredAt: -1, createdAt: -1 })
          .limit(6)
      ),
    ]);

    const countByType = new Map();
    let mainEvents = 0;
    let subEvents = 0;
    for (const { _id: { eventType, action }, count } of counts) {
      countByType.set(eventType, (countByType.get(eventType) || 0) + count);
      if (getEventCategory({ eventType, action }) === "main") mainEvents += count;
      else subEvents += count;
    }
    const dailyByDate = new Map(dailyCounts.map((item) => [item._id, item.value]));
    const weeklyActivity = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(weekStart);
      date.setUTCDate(weekStart.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      return {
        date: key,
        day: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(date),
        value: dailyByDate.get(key) || 0,
      };
    });

    return res.status(200).json({
      stats: {
        totalEvents: [...countByType.values()].reduce((sum, count) => sum + count, 0),
        mainEvents,
        subEvents,
        pushes: countByType.get("push") || 0,
        pullRequests: countByType.get("pull_request") || 0,
        issues: countByType.get("issues") || 0,
      },
      weeklyActivity,
      recentActivity: recentEvents.map(serializeEvent),
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error("Dashboard summary failed:", error);
    return res.status(500).json({ message: "Unable to load dashboard" });
  }
};

module.exports = {
  getEvents,
  getEventFilters,
  getEvent,
  getDashboard,
};
