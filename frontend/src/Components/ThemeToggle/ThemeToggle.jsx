import { Moon, Sun } from "lucide-react";
import { useTheme } from "../../context/themeContext";
import "./ThemeToggle.css";

function ThemeToggle({ showLabel = false, className = "" }) {
  const { theme, toggleTheme } = useTheme();
  const isLight = theme === "light";
  const nextLabel = isLight ? "Switch to dark theme" : "Switch to light theme";

  return (
    <button
      type="button"
      className={`theme-toggle-btn ${showLabel ? "theme-toggle-btn--labeled" : ""} ${className}`}
      onClick={toggleTheme}
      title={nextLabel}
      aria-label={nextLabel}
      aria-pressed={isLight}
    >
      <span className="theme-toggle-icon">
        {isLight ? <Moon size={16} /> : <Sun size={16} />}
      </span>
      {showLabel && (
        <span className="theme-toggle-label">
          {isLight ? "Dark" : "Light"}
        </span>
      )}
    </button>
  );
}

export default ThemeToggle;
