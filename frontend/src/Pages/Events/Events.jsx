import { useRef, useEffect, useState } from "react";
import { gsap } from "gsap";
import { Search, Activity, GitCommit, GitPullRequest, CircleDot, X, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import EventDetails from "../../Components/EventDetails/EventDetails";
import { getEvent, getEventFilters, getEvents } from "../../api/event.api";
import { recoverAllWebhooks } from "../../api/repository.api";
import EventDateFilters from "./EventDateFilters";
import "./Events.css";

const defaultEventTypes = [
  { value: "all", label: "All Events" },
  { value: "push", label: "Push" },
  { value: "pull_request", label: "Pull Request" },
  { value: "issue", label: "Issue" },
];

const getEventTypeLabel = (value) => {
  const knownType = defaultEventTypes.find((type) => type.value === value);
  if (knownType) return knownType.label;
  return value
    .split(/[_-]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
};

const typeIcons = {
  push: GitCommit,
  pull_request: GitPullRequest,
  issue: CircleDot,
};

const statusStyles = {
  success: "green",
  open: "warning",
  merged: "purple",
  closed: "red",
};

function Events({ selectedRepositoryId }) {
  const containerRef = useRef(null);
  const detailRequestRef = useRef(0);
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("search") || "";
  const [categoryFilter, setCategoryFilter] = useState("main");
  const [typeFilter, setTypeFilter] = useState("all");
  const [eventTypeOptions, setEventTypeOptions] = useState(defaultEventTypes);
  const [actionFilter, setActionFilter] = useState("all");
  const [actionOptions, setActionOptions] = useState([]);
  const [branchFilter, setBranchFilter] = useState("all");
  const [userFilter, setUserFilter] = useState("all");
  const [dateBounds, setDateBounds] = useState({});
  const [events, setEvents] = useState([]);
  const [branches, setBranches] = useState(["all"]);
  const [users, setUsers] = useState(["all"]);
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 0, limit: 25 });
  const [error, setError] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const requestKey = JSON.stringify({
    page,
    limit: pagination.limit,
    repositoryId: selectedRepositoryId || undefined,
    category: categoryFilter,
    type: typeFilter,
    actionFilter: actionFilter === "all" ? undefined : actionFilter,
    branch: branchFilter,
    actor: userFilter,
    search: search.trim() || undefined,
    ...dateBounds,
    refreshKey,
  });
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let active = true;

    getEventFilters({ repositoryId: selectedRepositoryId || undefined })
      .then((response) => {
        if (active) {
          setBranches(["all", ...response.branches]);
          setUsers(["all", ...response.users]);
          setActionOptions(response.actions || []);
          const availableTypes = [...new Set([
            "push",
            "pull_request",
            "issue",
            ...response.eventTypes.map((type) => type === "issues" ? "issue" : type),
          ])];
          setEventTypeOptions([
            defaultEventTypes[0],
            ...availableTypes.map((value) => ({
              value,
              label: getEventTypeLabel(value),
            })),
          ]);
          setBranchFilter("all");
          setTypeFilter("all");
          setActionFilter("all");
          setUserFilter("all");
          setPage(1);
        }
      })
      .catch((requestError) => {
        if (active) {
          toast.error(requestError.response?.data?.message || "Unable to load event filters");
        }
      });

    return () => {
      active = false;
    };
  }, [selectedRepositoryId]);

  useEffect(() => {
    let active = true;
    const params = JSON.parse(requestKey);
    delete params.refreshKey;
    getEvents(params)
      .then((response) => {
        if (!active) return;
        setEvents(response.events);
        setError("");
        setLoadedKey(requestKey);
        setPagination({
          total: response.total,
          totalPages: response.totalPages,
          limit: response.limit,
        });
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.message || "Unable to load events");
          setLoadedKey(requestKey);
        }
      });

    return () => {
      active = false;
    };
  }, [requestKey, branchFilter, userFilter]);

  useEffect(() => {
    if (!containerRef.current) return undefined;
    const rows = gsap.utils.toArray(".events-row", containerRef.current);
    if (!rows.length) return undefined;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        rows,
        { opacity: 0, y: 15 },
        { opacity: 1, y: 0, duration: 0.4, stagger: 0.04, ease: "power2.out", clearProps: "transform,opacity" }
      );
    }, containerRef);
    return () => ctx.revert();
  }, [events]);

  const updateFilter = (setter, value) => {
    setter(value);
    setPage(1);
  };

  const updateTypeFilter = (value) => {
    setTypeFilter(value);
    setActionFilter("all");
    setPage(1);
  };

  const updateActionFilter = (value) => {
    setActionFilter(value);
    if (value !== "all") setCategoryFilter("all");
    setPage(1);
  };

  const handleSearch = (value) => {
    setPage(1);
    const next = new URLSearchParams(searchParams);
    if (value) next.set("search", value);
    else next.delete("search");
    setSearchParams(next, { replace: true });
  };

  const openEvent = async (event) => {
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    setDetailsLoading(true);
    setSelectedEvent(event);
    try {
      const response = await getEvent(event.id);
      if (requestId === detailRequestRef.current) {
        setSelectedEvent(response.event);
      }
    } catch (requestError) {
      if (requestId === detailRequestRef.current) {
        toast.error(requestError.response?.data?.message || "Unable to load event details");
        setSelectedEvent(null);
      }
    } finally {
      if (requestId === detailRequestRef.current) {
        setDetailsLoading(false);
      }
    }
  };

  const handleRecoverMissed = async () => {
    if (recovering) return;
    setRecovering(true);
    try {
      const result = await recoverAllWebhooks();
      const restoredCount = (result.recovered || 0) + (result.redelivered || 0);
      if (restoredCount > 0) {
        toast.success(`Recovered ${restoredCount} missed webhook ${restoredCount === 1 ? "event" : "events"}.`);
        setRefreshKey((value) => value + 1);
      } else {
        toast.info("All recent webhook events are already synced.");
      }
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Unable to recover missed webhook events.");
    } finally {
      setRecovering(false);
    }
  };

  return (
    <div ref={containerRef} className="events-page">
      <div className="events-header">
        <div>
          <h1 className="events-title">Events</h1>
          <p className="events-subtitle">
            {pagination.total} stored webhook {pagination.total === 1 ? "event" : "events"}
          </p>
        </div>
        <button
          type="button"
          className="events-recover-btn"
          onClick={handleRecoverMissed}
          disabled={recovering}
          title="Fetch and restore missed GitHub webhook deliveries from the last 7 days"
        >
          <RefreshCw size={14} className={recovering ? "events-spin" : ""} />
          {recovering ? "Recovering…" : "Recover Missed"}
        </button>
      </div>

      <div className="events-filters glass">
        <div className="events-search">
          <Search size={16} />
          <input
            type="search"
            placeholder="Search events..."
            value={search}
            onChange={(event) => handleSearch(event.target.value)}
            aria-label="Search events"
          />
          {search && (
            <button className="events-search-clear" onClick={() => handleSearch("")} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </div>

        <div className="events-category-filter" role="group" aria-label="Filter by event category">
          {[
            { value: "main", label: "Main Events" },
            { value: "all", label: "All Events" },
            { value: "sub", label: "Sub-events" },
          ].map((category) => (
            <button
              key={category.value}
              className={`events-filter-btn ${categoryFilter === category.value ? "events-filter-btn--active" : ""}`}
              onClick={() => updateFilter(setCategoryFilter, category.value)}
            >
              {category.label}
            </button>
          ))}
          <span className="events-category-help">
            Labels, edits, comments, and reviews are sub-events.
          </span>
        </div>

        <div className="events-filter-group">
          {eventTypeOptions.map((type) => (
            <button
              key={type.value}
              className={`events-filter-btn ${typeFilter === type.value ? "events-filter-btn--active" : ""}`}
              onClick={() => updateTypeFilter(type.value)}
            >
              {type.label}
            </button>
          ))}
        </div>

        <div className="events-selects">
          <select
            value={actionFilter}
            onChange={(event) => updateActionFilter(event.target.value)}
            aria-label="Filter by event action"
          >
            <option value="all">All Actions</option>
            {actionOptions.map((action) => (
              <option key={action.value} value={action.value}>{action.label}</option>
            ))}
          </select>
          <select value={branchFilter} onChange={(event) => updateFilter(setBranchFilter, event.target.value)}>
            {branches.map((branch) => (
              <option key={branch} value={branch}>{branch === "all" ? "All Branches" : branch}</option>
            ))}
          </select>
          <select value={userFilter} onChange={(event) => updateFilter(setUserFilter, event.target.value)}>
            {users.map((user) => (
              <option key={user} value={user}>{user === "all" ? "All Users" : user}</option>
            ))}
          </select>
        </div>

        <EventDateFilters bounds={dateBounds} onChange={(bounds) => updateFilter(setDateBounds, bounds)} />
      </div>

      <div className="events-table glass" aria-busy={loading}>
        <div className="events-table-header">
          <span>Event</span>
          <span>User</span>
          <span>Repository</span>
          <span>Branch</span>
          <span>Time</span>
          <span>Status</span>
        </div>
        {loading ? (
          <div className="events-skeleton" role="status" aria-live="polite">
            <span className="events-skeleton-announcement">Loading events…</span>
            <div className="events-skeleton-rows" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => (
                <div className="events-skeleton-row" key={index}>
                  <span className="events-skeleton-cell events-skeleton-event">
                    <span className="events-skeleton-block events-skeleton-icon" />
                    <span className="events-skeleton-block events-skeleton-line events-skeleton-line--event" />
                  </span>
                  <span className="events-skeleton-cell events-skeleton-user">
                    <span className="events-skeleton-block events-skeleton-avatar" />
                    <span className="events-skeleton-block events-skeleton-line events-skeleton-line--user" />
                  </span>
                  <span className="events-skeleton-block events-skeleton-line events-skeleton-line--repository" />
                  <span className="events-skeleton-block events-skeleton-line events-skeleton-line--branch" />
                  <span className="events-skeleton-block events-skeleton-line events-skeleton-line--time" />
                  <span className="events-skeleton-block events-skeleton-state" />
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="events-empty events-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button>
          </div>
        ) : events.length === 0 ? (
          <div className="events-empty">
            <p>No events match your filters.</p>
            <span>Connect a repository and enable webhook events to begin collecting activity.</span>
          </div>
        ) : (
          events.map((event) => {
            const Icon = typeIcons[event.type] || Activity;
            return (
              <button
                type="button"
                key={event.id}
                className={`events-row ${event.category === "sub" ? "events-row--sub" : ""}`}
                onClick={() => openEvent(event)}
              >
                <span className="events-row-event">
                  <span className={`events-row-icon events-row-icon--${event.type === "push" ? "blue" : event.type === "pull_request" ? "purple" : "warning"}`}>
                    <Icon size={14} />
                  </span>
                  {event.activityLabel || getEventTypeLabel(event.type)}
                  <span className={`events-row-category events-row-category--${event.category || "main"}`}>
                    {event.category === "sub" ? "Sub-event" : "Main"}
                  </span>
                </span>
                <span className="events-row-user">
                  <span className="events-row-avatar">{event.avatar}</span>
                  {event.user}
                </span>
                <span className="events-row-repo">{event.repository}</span>
                <span className="events-row-branch">{event.branch}</span>
                <span className="events-row-time">{event.timeAgo}</span>
                <span className={`events-row-status events-row-status--${statusStyles[event.status] || "warning"}`}>
                  {event.status || "received"}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="events-pagination">
        <span>Page {page} of {Math.max(pagination.totalPages, 1)}</span>
        <div>
          <button type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>
            <ChevronLeft size={16} /> Previous
          </button>
          <button
            type="button"
            disabled={page >= pagination.totalPages || loading}
            onClick={() => setPage((current) => current + 1)}
          >
            Next <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {selectedEvent && (
        <>
          {detailsLoading && <div className="events-details-loading">Loading event details…</div>}
          {!detailsLoading && (
            <EventDetails event={selectedEvent} onClose={() => setSelectedEvent(null)} />
          )}
        </>
      )}
    </div>
  );
}

export default Events;
