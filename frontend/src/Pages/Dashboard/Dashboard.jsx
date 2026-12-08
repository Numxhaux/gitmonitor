import { useRef, useEffect, useState } from "react";
import { gsap } from "gsap";
import {
  Activity,
  GitCommit,
  GitPullRequest,
  CircleDot,
  GitFork as Github,
  Calendar,
  TrendingUp,
  ChevronRight,
  Plus,
  Tag,
} from "lucide-react";
import StatCard from "../../Components/StatCard/StatCard";
import ActivityItem from "../../Components/ActivityItem/ActivityItem";
import { getDashboard } from "../../api/event.api";
import "./Dashboard.css";

const relativeTime = (value) => {
  if (!value) return "Time unknown";
  const difference = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(difference / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
};

function DashboardSkeleton() {
  return (
    <div
      className="dashboard dashboard-skeleton"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="dashboard-skeleton-status">
        <span className="dashboard-skeleton-spinner" aria-hidden="true" />
        <span>Loading dashboard</span>
      </div>

      <div className="dash-repo-card glass" aria-hidden="true">
        <div className="dash-repo-left">
          <span className="dashboard-skeleton-block dashboard-skeleton-repo-icon" />
          <div className="dashboard-skeleton-repo-copy">
            <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--wide" />
            <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--medium" />
          </div>
        </div>
        <span className="dashboard-skeleton-block dashboard-skeleton-pill" />
      </div>

      <div className="dash-stats" aria-hidden="true">
        {["events", "main-events", "sub-events", "pushes", "pull-requests", "issues"].map((item) => (
          <div className="stat-card dashboard-skeleton-stat" key={item}>
            <span className="dashboard-skeleton-block dashboard-skeleton-stat-icon" />
            <span className="dashboard-skeleton-stat-copy">
              <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--number" />
              <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--label" />
            </span>
          </div>
        ))}
      </div>

      <div className="dash-grid" aria-hidden="true">
        <section className="dash-activity-panel glass dashboard-skeleton-panel">
          <div className="dash-panel-header">
            <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--heading" />
            <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--link" />
          </div>
          <div className="dash-activity-list">
            {[0, 1, 2, 3].map((item) => (
              <div className="dashboard-skeleton-activity" key={item}>
                <span className="dashboard-skeleton-block dashboard-skeleton-activity-icon" />
                <span className="dashboard-skeleton-activity-copy">
                  <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--wide" />
                  <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--medium" />
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="dash-chart-panel glass dashboard-skeleton-panel">
          <div className="dash-panel-header">
            <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--heading" />
            <span className="dashboard-skeleton-block dashboard-skeleton-line dashboard-skeleton-line--link" />
          </div>
          <div className="dashboard-skeleton-chart">
            {[36, 66, 48, 82, 56, 72, 42].map((height, index) => (
              <div className="dashboard-skeleton-chart-column" key={index}>
                <span
                  className="dashboard-skeleton-block dashboard-skeleton-chart-bar"
                  style={{ height: `${height}%` }}
                />
                <span className="dashboard-skeleton-block dashboard-skeleton-chart-label" />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Dashboard({
  selectedRepositoryId,
  selectedRepository,
  onNavigate,
}) {
  const containerRef = useRef(null);
  const [dashboard, setDashboard] = useState(null);
  const [activityCategory, setActivityCategory] = useState("main");
  const [error, setError] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const requestKey = JSON.stringify([selectedRepositoryId || "", activityCategory, refreshKey]);
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let active = true;
    getDashboard({
      repositoryId: selectedRepositoryId || undefined,
      category: activityCategory,
    })
      .then((response) => {
        if (active) {
          setDashboard(response);
          setError("");
          setLoadedKey(requestKey);
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.message || "Unable to load dashboard data");
          setLoadedKey(requestKey);
        }
      });

    return () => {
      active = false;
    };
  }, [requestKey, selectedRepositoryId, activityCategory]);

  useEffect(() => {
    if (loading || error || !dashboard || !containerRef.current) return undefined;
    const ctx = gsap.context(() => {
      const animateFromToIfPresent = (selector, fromVars, toVars) => {
        const targets = gsap.utils.toArray(selector, containerRef.current);
        if (targets.length) gsap.fromTo(targets, fromVars, toVars);
      };

      animateFromToIfPresent(
        ".dash-repo-card",
        { opacity: 0, y: 20 },
        { opacity: 1, y: 0, duration: 0.45, ease: "power2.out", clearProps: "transform,opacity" }
      );
      animateFromToIfPresent(
        ".stat-card",
        { opacity: 0, y: 20 },
        { opacity: 1, y: 0, duration: 0.45, stagger: 0.08, delay: 0.08, ease: "power2.out", clearProps: "transform,opacity" }
      );
      animateFromToIfPresent(
        ".dash-activity-item",
        { opacity: 0, x: -20 },
        { opacity: 1, x: 0, duration: 0.4, stagger: 0.06, delay: 0.16, ease: "power2.out", clearProps: "transform,opacity" }
      );
      animateFromToIfPresent(
        ".dash-chart-bar",
        { scaleY: 0, transformOrigin: "bottom" },
        { scaleY: 1, duration: 0.5, stagger: 0.06, delay: 0.2, ease: "power2.out", clearProps: "transform" }
      );
    }, containerRef);
    return () => ctx.revert();
  }, [dashboard, loading, error]);

  const stats = dashboard?.stats || {
    totalEvents: 0,
    mainEvents: 0,
    subEvents: 0,
    pushes: 0,
    pullRequests: 0,
    issues: 0,
  };
  const weeklyActivity = dashboard?.weeklyActivity || [];
  const recentActivity = dashboard?.recentActivity || [];
  const maxActivity = Math.max(1, ...weeklyActivity.map((day) => day.value));
  const activeRepositories = !selectedRepositoryId;
  const dateRange = weeklyActivity.length
    ? `${weeklyActivity[0].date} – ${weeklyActivity[weeklyActivity.length - 1].date}`
    : "No activity recorded";

  if (loading) {
    return <DashboardSkeleton />;
  }

  if (error) {
    return (
      <div className="dashboard-state glass" role="alert">
        <p>{error}</p>
        <button type="button" onClick={() => setRefreshKey((current) => current + 1)}>Retry</button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="dashboard">
      <div className="dash-repo-card glass">
        <div className="dash-repo-left">
          <div className="dash-repo-icon"><Github size={24} /></div>
          <div className="dash-repo-info">
            <h2 className="dash-repo-name">
              {selectedRepository?.fullName || "All connected repositories"}
            </h2>
            <div className="dash-repo-meta">
              {selectedRepository ? (
                <>
                  <span>{selectedRepository.visibility}</span>
                  <span className="dash-repo-sep">/</span>
                  <span className="dash-repo-branch">{selectedRepository.defaultBranch || "No default branch"}</span>
                  <span className="dash-repo-sep">/</span>
                  <span className="dash-repo-lang">{selectedRepository.language || "No language"}</span>
                </>
              ) : (
                <span>Activity from every repository connected to your account</span>
              )}
            </div>
          </div>
        </div>
        <div className="dash-repo-right">
          <div className="dash-repo-activity-badge">
            <Activity size={14} />
            <span>{selectedRepository?.webhookActive ? "Webhook active" : "Live data from your account"}</span>
          </div>
          <button className="dash-repo-link" onClick={() => onNavigate("events")}>
            View Events <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {stats.totalEvents === 0 && (
        <div className="dashboard-empty glass">
          <p>
            {activeRepositories
              ? "No events have arrived yet. Connect a repository to start monitoring activity."
              : "No events have arrived for this repository yet."}
          </p>
          <button type="button" onClick={() => onNavigate("repositories")}>
            <Plus size={16} /> Manage repositories
          </button>
        </div>
      )}

      <div className="dash-stats">
        <StatCard icon={Activity} label="Total Events" value={stats.totalEvents} accent="blue" />
        <StatCard icon={Activity} label="Main Events" value={stats.mainEvents} accent="green" />
        <StatCard icon={Tag} label="Sub-events" value={stats.subEvents} accent="warning" />
        <StatCard icon={GitCommit} label="Pushes" value={stats.pushes} accent="green" />
        <StatCard icon={GitPullRequest} label="Pull Requests" value={stats.pullRequests} accent="purple" />
        <StatCard icon={CircleDot} label="Issues" value={stats.issues} accent="warning" />
      </div>

      <div className="dash-grid">
        <div className="dash-activity-panel glass">
          <div className="dash-panel-header">
            <h3 className="dash-panel-title"><Activity size={18} /> Recent Activity</h3>
            <div className="dash-activity-controls">
              <select
                className="dash-activity-category"
                value={activityCategory}
                onChange={(event) => setActivityCategory(event.target.value)}
                aria-label="Filter dashboard activity"
              >
                <option value="main">Main events</option>
                <option value="all">All events</option>
                <option value="sub">Sub-events</option>
              </select>
              <button className="dash-panel-link" onClick={() => onNavigate("events")}>
                View all <ChevronRight size={14} />
              </button>
            </div>
          </div>
          <div className="dash-activity-list">
            {recentActivity.length ? recentActivity.map((item) => (
              <div key={item.id} className="dash-activity-item">
                <ActivityItem activity={{ ...item, timestamp: relativeTime(item.timestamp) }} />
              </div>
            )) : (
              <p className="dashboard-panel-empty">
                {stats.totalEvents === 0
                  ? "Activity will appear here after GitHub sends an event."
                  : `No ${activityCategory === "sub" ? "sub-events" : "main events"} yet. Try another activity filter.`}
              </p>
            )}
          </div>
        </div>

        <div className="dash-chart-panel glass">
          <div className="dash-panel-header">
            <h3 className="dash-panel-title"><TrendingUp size={18} /> 7-Day Activity</h3>
            <span className="dash-chart-total">{stats.totalEvents} events total</span>
          </div>
          <div className="dash-chart">
            {weeklyActivity.map((day) => (
              <div key={day.date} className="dash-chart-col">
                <div className="dash-chart-bar-wrap">
                  <div
                    className="dash-chart-bar"
                    style={{ height: `${day.value ? Math.max(8, (day.value / maxActivity) * 100) : 0}%` }}
                    title={`${day.value} events`}
                  >
                    {day.value > 0 && <span className="dash-chart-value">{day.value}</span>}
                  </div>
                </div>
                <span className="dash-chart-day">{day.day}</span>
              </div>
            ))}
          </div>
          <div className="dash-chart-footer">
            <Calendar size={14} />
            <span>{dateRange}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
