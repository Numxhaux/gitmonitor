import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { LogOut, Moon, Palette, ShieldCheck, Sun, UserRound } from "lucide-react";
import { FaGithub } from "react-icons/fa";
import { useTheme } from "../../context/themeContext";
import { useAuth } from "../../context/authContext";
import "./Settings.css";

function Settings({ user, onUserUpdate }) {
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();
  const { clearAuthSession } = useAuth();

  const handleLogout = () => {
    clearAuthSession();
    onUserUpdate?.(null);
    toast.success("You have been signed out");
    navigate("/login", { replace: true });
  };

  return (
    <div className="settings-page">
      <header className="settings-header">
        <h1>Settings</h1>
        <p>Manage your Monitor account and GitHub connection.</p>
      </header>

      <section className="settings-card glass">
        <div className="settings-card-heading">
          <UserRound size={18} />
          <h2>Monitor account</h2>
        </div>
        <dl className="settings-details">
          <div><dt>Username</dt><dd>{user?.username || "Loading…"}</dd></div>
          <div><dt>Email</dt><dd>{user?.email || "Loading…"}</dd></div>
        </dl>
      </section>

      <section className="settings-card glass">
        <div className="settings-card-heading">
          <FaGithub size={18} />
          <h2>GitHub connection</h2>
        </div>
        {user?.githubId ? (
          <div className="settings-github">
            {user.avatarUrl ? <img src={user.avatarUrl} alt="" /> : <FaGithub size={24} />}
            <div>
              <strong>{user.githubUsername}</strong>
              <span>Connected to GitHub</span>
            </div>
            <button
              type="button"
              className="settings-github-action"
              onClick={() => navigate("/connect-github?reconnect=1")}
            >
              <FaGithub size={16} /> Reconnect GitHub
            </button>
          </div>
        ) : (
          <div className="settings-github settings-github--empty">
            <p>Connect GitHub to list repositories and configure webhooks.</p>
            <button type="button" onClick={() => navigate("/connect-github")}>
              <FaGithub size={16} /> Connect GitHub
            </button>
          </div>
        )}
      </section>

      <section className="settings-card glass">
        <div className="settings-card-heading">
          <Palette size={18} />
          <h2>Appearance</h2>
        </div>
        <p className="settings-session-note">
          Choose between dark and light theme across the entire application.
        </p>
        <div className="settings-theme-options" role="radiogroup" aria-label="Application theme">
          <button
            type="button"
            className={`settings-theme-btn ${theme === "dark" ? "is-active" : ""}`}
            onClick={() => setTheme("dark")}
            aria-pressed={theme === "dark"}
          >
            <Moon size={16} />
            <span>Dark Theme</span>
          </button>
          <button
            type="button"
            className={`settings-theme-btn ${theme === "light" ? "is-active" : ""}`}
            onClick={() => setTheme("light")}
            aria-pressed={theme === "light"}
          >
            <Sun size={16} />
            <span>Light Theme</span>
          </button>
        </div>
      </section>

      <section className="settings-card glass">
        <div className="settings-card-heading">
          <ShieldCheck size={18} />
          <h2>Session</h2>
        </div>
        <p className="settings-session-note">
          Signing out removes the current browser session. Your connected repositories remain configured.
        </p>
        <button type="button" className="settings-logout" onClick={handleLogout}>
          <LogOut size={16} /> Sign out
        </button>
      </section>
    </div>
  );
}

export default Settings;
