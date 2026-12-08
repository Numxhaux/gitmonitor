import { get } from "./api";

const getRelativeTime = (value) => {
  if (!value) return "Time unknown";
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "Time unknown";
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
};

const normalizeEvent = (event) => {
  const commits = (event.commits || []).map((commit) => ({
    ...commit,
    author: commit.authorName || commit.authorUsername || "Unknown author",
    added: commit.addedFiles?.length || 0,
    modified: commit.modifiedFiles?.length || 0,
    removed: commit.removedFiles?.length || 0,
  }));
  const timestamp = event.timestamp || event.occurredAt || event.createdAt;

  return {
    ...event,
    id: String(event.id || event._id),
    type: event.type || (event.eventType === "issues" ? "issue" : event.eventType),
    repository: typeof event.repository === "string"
      ? event.repository
      : event.repositoryId?.fullName || event.repositoryId?.name || "",
    user: event.user || event.actorId?.username || "Unknown actor",
    avatar: event.avatar || event.actorId?.username?.charAt(0).toUpperCase() || "?",
    branch: event.branch || "—",
    timestamp,
    timeAgo: getRelativeTime(timestamp),
    commits,
    changedFiles: event.changedFiles || [
      ...new Set(commits.flatMap((commit) => [
        ...(commit.addedFiles || []),
        ...(commit.modifiedFiles || []),
        ...(commit.removedFiles || []),
      ])),
    ],
  };
};

const getEvents = async (params = {}) => {
  const response = await get("/events", { params });
  return { ...response, events: response.events.map(normalizeEvent) };
};

const getEventFilters = async (params = {}) => get("/events/filters", { params });

const getEvent = async (id) => {
  const response = await get(`/events/${id}`);
  return { ...response, event: normalizeEvent(response.event) };
};

const getDashboard = async (params = {}) => {
  const response = await get("/events/dashboard", { params });
  return {
    ...response,
    recentActivity: response.recentActivity.map(normalizeEvent),
  };
};

export {
  getEvents,
  getEventFilters,
  getEvent,
  getDashboard,
};
