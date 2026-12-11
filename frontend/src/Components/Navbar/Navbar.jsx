import { Search, Bell, ChevronDown, Menu, GitBranch } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { getEvents } from "../../api/event.api";
import ThemeToggle from "../ThemeToggle/ThemeToggle";
import "./Navbar.css";

const formatTime = (value) => {
  if (!value) return "Time unknown";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
};

function Navbar({
  repositories,
  selectedRepositoryId,
  setSelectedRepositoryId,
  user,
  onNavigate,
  onMobileMenu,
  mobileNavOpen,
  mobileMenuButtonRef,
}) {
  const [repoOpen, setRepoOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [notifications, setNotifications] = useState([]);
  const repoRef = useRef(null);
  const notifRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    function handleClick(event) {
      if (repoRef.current && !repoRef.current.contains(event.target)) setRepoOpen(false);
      if (notifRef.current && !notifRef.current.contains(event.target)) setNotifOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  useEffect(() => {
    if (!notifOpen) return undefined;

    let active = true;
    getEvents({ page: 1, limit: 3, repositoryId: selectedRepositoryId || undefined })
      .then((response) => {
        if (active) setNotifications(response.events);
      })
      .catch((error) => {
        if (active) {
          toast.error(error.response?.data?.message || "Unable to load recent activity");
        }
      });

    return () => {
      active = false;
    };
  }, [notifOpen, selectedRepositoryId]);

  const selectedRepository = repositories.find(
    (repository) => repository.id === selectedRepositoryId
  );
  const monitoringCount = repositories.filter(
    (repository) => repository.monitoringEnabled && repository.webhookActive
  ).length;
  const displayName = user?.githubUsername || user?.username || "Account";

  const submitSearch = (event) => {
    event.preventDefault();
    const query = search.trim();
    navigate(query ? `/events?search=${encodeURIComponent(query)}` : "/events");
    setSearch("");
  };

  return (
    <header className="navbar glass-strong">
      <button
        type="button"
        className="navbar-menu-btn"
        onClick={onMobileMenu}
        aria-label="Open menu"
        aria-expanded={mobileNavOpen}
        aria-controls="app-sidebar"
        ref={mobileMenuButtonRef}
      >
        <Menu size={20} />
      </button>

      <div className="navbar-repo-selector" ref={repoRef}>
        <button
          className="navbar-repo-btn"
          onClick={() => setRepoOpen(!repoOpen)}
          aria-expanded={repoOpen}
        >
          <GitBranch size={16} />
          <span className="navbar-repo-name">
            {selectedRepository?.name || "All repositories"}
          </span>
          <ChevronDown size={14} className={`navbar-chevron ${repoOpen ? "navbar-chevron--open" : ""}`} />
        </button>
        {repoOpen && (
          <div className="navbar-dropdown">
            <button
              className={`navbar-dropdown-item ${!selectedRepositoryId ? "navbar-dropdown-item--active" : ""}`}
              onClick={() => {
                setSelectedRepositoryId("");
                setRepoOpen(false);
              }}
            >
              <span className="navbar-dropdown-item-name">All repositories</span>
            </button>
            {repositories.map((repository) => (
              <button
                key={repository.id}
                className={`navbar-dropdown-item ${selectedRepositoryId === repository.id ? "navbar-dropdown-item--active" : ""}`}
                onClick={() => {
                  setSelectedRepositoryId(repository.id);
                  setRepoOpen(false);
                }}
              >
                <span className="navbar-dropdown-item-name">{repository.fullName}</span>
                <span className="navbar-dropdown-item-meta">
                  {repository.monitoringEnabled ? "Monitoring" : "Paused"}
                </span>
              </button>
            ))}
            {repositories.length === 0 && (
              <button className="navbar-dropdown-item" onClick={() => onNavigate("repositories")}>
                <span className="navbar-dropdown-item-name">Add a repository</span>
              </button>
            )}
          </div>
        )}
      </div>

      <form className="navbar-search" onSubmit={submitSearch}>
        <Search size={16} className="navbar-search-icon" />
        <input
          type="search"
          placeholder="Search events, repositories, users..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Search events"
        />
      </form>

      <div className="navbar-right">
        <ThemeToggle />

        <div className={`navbar-connection ${monitoringCount ? "" : "navbar-connection--inactive"}`}>
          <span className="navbar-connection-dot" />
          <span className="navbar-connection-text">
            {monitoringCount ? `${monitoringCount} monitored` : "Not monitoring"}
          </span>
        </div>

        <div className="navbar-notifications" ref={notifRef}>
          <button
            className="navbar-icon-btn"
            onClick={() => setNotifOpen(!notifOpen)}
            aria-label="Show recent activity"
            aria-expanded={notifOpen}
          >
            <Bell size={18} />
            {notifications.length > 0 && (
              <span className="navbar-notif-badge">{notifications.length}</span>
            )}
          </button>
          {notifOpen && (
            <div className="navbar-dropdown navbar-notif-dropdown">
              <div className="navbar-notif-header">Recent activity</div>
              {notifications.length ? notifications.map((event) => (
                <button
                  type="button"
                  key={event.id}
                  className="navbar-notif-item"
                  onClick={() => {
                    setNotifOpen(false);
                    onNavigate("events");
                  }}
                >
                  <span className="navbar-notif-item-dot" />
                  <span>
                    <span className="navbar-notif-item-title">{event.message}</span>
                    <span className="navbar-notif-item-time">{formatTime(event.timestamp)}</span>
                  </span>
                </button>
              )) : (
                <p className="navbar-notif-empty">No recent events.</p>
              )}
              <button
                type="button"
                className="navbar-notif-view-all"
                onClick={() => {
                  setNotifOpen(false);
                  onNavigate("events");
                }}
              >
                View all events
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className="navbar-profile"
          onClick={() => onNavigate("settings")}
          aria-label={`Open ${displayName} settings`}
        >
          {user?.avatarUrl ? (
            <img className="navbar-profile-avatar" src={user.avatarUrl} alt="" />
          ) : (
            <span className="navbar-profile-avatar">{displayName[0]?.toUpperCase() || "?"}</span>
          )}
          <span className="navbar-profile-info">
            <span className="navbar-profile-name">{displayName}</span>
            <span className="navbar-profile-role">{user?.email || "Monitor account"}</span>
          </span>
        </button>
      </div>
    </header>
  );
}

export default Navbar;
