import { useId, useState } from "react";
import { manualDateBounds, recentDateBounds } from "./eventDateRange";

const presets = [
  { label: "Last 24h", hours: 24 },
  { label: "Last 7d", hours: 7 * 24 },
  { label: "Last 30d", hours: 30 * 24 },
];

function EventDateFilters({ bounds, onChange }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preset, setPreset] = useState(null);
  const [error, setError] = useState("");
  const hintId = useId();
  const errorId = useId();

  const update = (setter, value) => {
    setter(value);
    setError("");
  };

  const apply = (event) => {
    event.preventDefault();
    const { bounds: next, error: dateError } = manualDateBounds(from, to);
    if (dateError) {
      setError(dateError);
      return;
    }
    setError("");
    setPreset(null);
    onChange(next);
  };

  const applyPreset = (hours) => {
    setPreset(hours);
    setFrom("");
    setTo("");
    setError("");
    onChange(recentDateBounds(hours));
  };

  const clear = () => {
    setFrom("");
    setTo("");
    setPreset(null);
    setError("");
    onChange({});
  };

  return (
    <form className="events-date-filters" aria-label="Filter by date range" onSubmit={apply}>
      <div className="events-date-manual">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(event) => update(setFrom, event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            onChange={(event) => update(setTo, event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          />
        </label>
        <button type="submit" className="events-filter-btn" disabled={!from && !to}>
          Apply dates
        </button>
      </div>
      <div className="events-filter-group" role="group" aria-label="Quick date ranges">
        {presets.map(({ label, hours }) => (
          <button
            key={hours}
            type="button"
            className={`events-filter-btn ${preset === hours ? "events-filter-btn--active" : ""}`}
            aria-pressed={preset === hours}
            onClick={() => applyPreset(hours)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="events-filter-btn"
          disabled={!from && !to && !bounds.from && !bounds.to}
          onClick={clear}
        >
          Clear dates
        </button>
      </div>
      <p id={hintId} className="events-date-note">Manual dates include both days in your local time.</p>
      {error && <p id={errorId} className="events-date-error" role="alert">{error}</p>}
    </form>
  );
}

export default EventDateFilters;
