import { GitBranch as Github, Star, GitFork, Activity, Pause, Trash2, Play, RefreshCw } from 'lucide-react';
import './RepositoryCard.css';

const languageColors = {
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Go: '#00add0',
  Python: '#3572A5',
  MDX: '#fcb32c',
};

function RepositoryCard({ repo, onViewEvents }) {
  const active = repo.monitoringEnabled && repo.webhookActive;
  const hasWebhook = repo.webhookConfigured;
  const needsWebhookUpdate = active && !repo.webhookEvents?.includes('*');
  const lastActivity = repo.lastActivity
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(repo.lastActivity))
    : 'No activity yet';

  return (
    <article className="repo-card">
      <div className="repo-card-header">
        <div className="repo-card-icon">
          <Github size={18} />
        </div>
        <div className="repo-card-badges">
          <span className={`repo-card-visibility repo-card-visibility--${repo.visibility}`}>
            {repo.visibility}
          </span>
          <span className={`repo-card-monitoring ${active ? 'repo-card-monitoring--active' : ''}`}>
            {active ? 'Monitoring' : 'Paused'}
          </span>
        </div>
      </div>
      <h3 className="repo-card-name">{repo.name}</h3>
      <p className="repo-card-owner">{repo.owner}</p>
      <p className="repo-card-desc">{repo.description || 'No description provided.'}</p>
      <div className="repo-card-meta">
        <span className="repo-card-lang">
          <span className="repo-card-lang-dot" style={{ background: languageColors[repo.language] || '#ccc' }} />
          {repo.language || 'No language'}
        </span>
        <span className="repo-card-branch">{repo.defaultBranch || 'No default branch'}</span>
      </div>
      <div className="repo-card-footer">
        <div className="repo-card-stats">
          <span className="repo-card-stat">
            <Activity size={13} />
            {repo.eventCount} events
          </span>
          <span className="repo-card-stat">
            <Star size={13} />
            {repo.stargazersCount}
          </span>
          <span className="repo-card-stat">
            <GitFork size={13} />
            {repo.forksCount}
          </span>
        </div>
        <span className="repo-card-activity">{lastActivity}</span>
      </div>
      <button type="button" className="repo-card-view" onClick={onViewEvents}>
        <Activity size={14} /> View activity
      </button>
      <button
        type="button"
        className="repo-card-toggle"
        onClick={(event) => {
          event.stopPropagation();
          repo.onWebhookAction?.();
        }}
        aria-label={`${active ? 'Pause monitoring for' : 'Resume monitoring for'} ${repo.fullName}`}
      >
        {active ? <Pause size={14} /> : <Play size={14} />}
        {active ? 'Pause monitoring' : 'Resume monitoring'}
      </button>
      {hasWebhook && (
        <button
          type="button"
          className="repo-card-delete-webhook"
          onClick={(event) => {
            event.stopPropagation();
            repo.onDeleteWebhook?.();
          }}
        >
          <Trash2 size={14} /> Delete webhook
        </button>
      )}
      {repo.onDeleteRepository && (
        <button
          type="button"
          className="repo-card-delete-webhook"
          onClick={(event) => {
            event.stopPropagation();
            repo.onDeleteRepository();
          }}
          aria-label={`Delete repository ${repo.fullName}`}
        >
          <Trash2 size={14} /> Delete repo
        </button>
      )}
      {needsWebhookUpdate && (
        <button
          type="button"
          className="repo-card-update-webhook"
          onClick={(event) => {
            event.stopPropagation();
            repo.onConfigureWebhook?.();
          }}
        >
          <RefreshCw size={14} /> Enable all events
        </button>
      )}
    </article>
  );
}

export default RepositoryCard;
