import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  X, Activity, GitCommit, GitPullRequest, CircleDot, FileCode, FileJson, FileImage,
  FileText, FileSpreadsheet, FileArchive, Clock, User, Hash, GitBranch, Box, Search,
} from 'lucide-react';
import {
  DiGo, DiRust, DiJava, DiJavascript, DiRuby, DiSwift, DiDart, DiErlang,
  DiHaskell, DiPerl, DiScala, DiClojure, DiFsharp, DiHtml5, DiCss3, DiMysql,
} from 'react-icons/di';
import {
  SiPython, SiTypescript, SiC, SiCplusplus, SiDotnet, SiPhp, SiKotlin,
  SiElixir, SiLua, SiFortran, SiJulia, SiR, SiReact, SiSass, SiVuedotjs,
  SiSvelte, SiAstro, SiYaml, SiToml, SiJupyter,
} from 'react-icons/si';
import { useModalDialog } from '../../hooks/useModalDialog';
import './EventDetails.css';

const typeConfig = {
  push: { icon: GitCommit, label: 'Push Event', color: 'blue' },
  pull_request: { icon: GitPullRequest, label: 'Pull Request', color: 'purple' },
  issue: { icon: CircleDot, label: 'Issue Event', color: 'warning' },
};

const languageFileIcons = {
  py: SiPython, pyi: SiPython, pyx: SiPython,
  go: DiGo,
  rs: DiRust,
  java: DiJava,
  js: DiJavascript, mjs: DiJavascript, cjs: DiJavascript,
  ts: SiTypescript, mts: SiTypescript, cts: SiTypescript,
  jsx: SiReact, tsx: SiTypescript,
  c: SiC, h: SiC,
  cc: SiCplusplus, cpp: SiCplusplus, cxx: SiCplusplus, hpp: SiCplusplus,
  cs: SiDotnet,
  php: SiPhp,
  rb: DiRuby,
  kt: SiKotlin, kts: SiKotlin,
  swift: DiSwift,
  dart: DiDart,
  ex: SiElixir, exs: SiElixir,
  erl: DiErlang,
  hs: DiHaskell,
  lua: SiLua,
  pl: DiPerl,
  scala: DiScala,
  clj: DiClojure, cljs: DiClojure, cljc: DiClojure,
  fs: DiFsharp, fsi: DiFsharp, fsx: DiFsharp,
  f: SiFortran, for: SiFortran, f90: SiFortran, f95: SiFortran,
  jl: SiJulia,
  r: SiR,
  ipynb: SiJupyter,
  html: DiHtml5, htm: DiHtml5,
  css: DiCss3, scss: SiSass, sass: SiSass,
  vue: SiVuedotjs,
  svelte: SiSvelte,
  astro: SiAstro,
  sql: DiMysql,
};

const fileIconFor = (file) => {
  const filename = file.split(/[\\/]/).pop() || '';
  const dotIndex = filename.lastIndexOf('.');
  const extension = dotIndex > 0 ? filename.slice(dotIndex + 1).toLowerCase() : '';
  if (languageFileIcons[extension]) return languageFileIcons[extension];
  if (['json', 'jsonc'].includes(extension)) return FileJson;
  if (['yaml', 'yml'].includes(extension)) return SiYaml;
  if (extension === 'toml') return SiToml;
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico'].includes(extension)) return FileImage;
  if (['md', 'mdx', 'txt', 'log', 'rst'].includes(extension)) return FileText;
  if (['csv', 'tsv', 'xls', 'xlsx'].includes(extension)) return FileSpreadsheet;
  if (['zip', 'gz', 'tar', 'rar', '7z'].includes(extension)) return FileArchive;
  return FileCode;
};

function EventDetails({ event, onClose }) {
  const [fileSearch, setFileSearch] = useState({ eventId: null, query: '' });
  const { dialogProps, titleProps } = useModalDialog(Boolean(event), onClose);
  if (!event) return null;
  const type = typeConfig[event.type] || {
    icon: Activity,
    label: `${event.type.replace(/_/g, ' ')} Event`,
    color: 'blue',
  };
  const TypeIcon = type.icon;
  const commits = event.commits || [];
  const changedFiles = event.changedFiles || [];
  const fileSearchQuery = fileSearch.eventId === event.id ? fileSearch.query : '';
  const filteredFiles = changedFiles.filter((file) =>
    file.toLowerCase().includes(fileSearchQuery.trim().toLowerCase()),
  );

  return (
    <>
      <div className="event-details-overlay" onClick={onClose} />
      <aside {...dialogProps} className="event-details">
        <div className="event-details-header">
          <div className="event-details-title">
            <div className={`event-details-type-icon event-details-type-icon--${type.color}`}>
              <TypeIcon size={18} />
            </div>
            <div>
              <h2 {...titleProps} className="event-details-heading">{event.activityLabel || type.label}</h2>
              <span className="event-details-id">{event.id}</span>
            </div>
          </div>
          <button className="event-details-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="event-details-body">
          <div className="event-details-section">
            <div className="event-details-info-grid">
              <div className="event-details-info-item">
                <Hash size={14} />
                <div>
                  <span className="event-details-info-label">Delivery ID</span>
                  <span className="event-details-info-value event-details-info-value--mono">{event.deliveryId}</span>
                </div>
              </div>
              <div className="event-details-info-item">
                <Box size={14} />
                <div>
                  <span className="event-details-info-label">Repository</span>
                  <span className="event-details-info-value">{event.repository}</span>
                </div>
              </div>
              <div className="event-details-info-item">
                <User size={14} />
                <div>
                  <span className="event-details-info-label">User</span>
                  <span className="event-details-info-value">{event.user}</span>
                </div>
              </div>
              <div className="event-details-info-item">
                <GitBranch size={14} />
                <div>
                  <span className="event-details-info-label">{event.baseBranch ? 'Head Branch' : 'Branch'}</span>
                  <span className="event-details-info-value event-details-info-value--mono">{event.branch || '—'}</span>
                </div>
              </div>
              {event.baseBranch && (
                <div className="event-details-info-item">
                  <GitBranch size={14} />
                  <div>
                    <span className="event-details-info-label">Base Branch</span>
                    <span className="event-details-info-value event-details-info-value--mono">{event.baseBranch}</span>
                  </div>
                </div>
              )}
              <div className="event-details-info-item">
                <Clock size={14} />
                <div>
                  <span className="event-details-info-label">Timestamp</span>
                  <span className="event-details-info-value">{event.timeAgo}</span>
                </div>
              </div>
            </div>
          </div>

          {event.number && (
            <div className="event-details-section">
              <h3 className="event-details-section-title">
                {event.type === 'issue' ? 'Issue' : 'Pull request'} #{event.number}
                {event.actionLabel || event.state ? ` · ${event.actionLabel || event.state}` : ''}
              </h3>
              {event.title && <p className="event-details-info-value">{event.title}</p>}
              {event.type === 'pull_request' && (
                <p className="event-details-info-value">
                  PR created by: {event.pullRequestAuthor || 'Unknown'}
                </p>
              )}
              {event.url && (
                <a className="event-details-github-link" href={event.url} target="_blank" rel="noreferrer">
                  Open on GitHub
                </a>
              )}
            </div>
          )}

          {event.type === 'pull_request' && (
            <div className="event-details-section">
              <h3 className="event-details-section-title">Issue / purpose</h3>
              <div className="event-details-info-value event-details-markdown">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    a: ({ href, children, ...props }) => (
                      <a href={href} target="_blank" rel="noreferrer" {...props}>
                        {children}
                      </a>
                    ),
                    table: ({ children, ...props }) => (
                      <div className="event-details-markdown-table-wrap">
                        <table {...props}>{children}</table>
                      </div>
                    ),
                  }}
                >
                  {event.bodySnippet || 'No description or linked issue details were provided.'}
                </ReactMarkdown>
              </div>
            </div>
          )}

          {!typeConfig[event.type] && (event.action || event.title) && (
            <div className="event-details-section">
              <h3 className="event-details-section-title">Event details</h3>
              {event.action && <p className="event-details-info-value">{event.action.replace(/_/g, ' ')}</p>}
              {event.title && <p className="event-details-info-value">{event.title}</p>}
              {event.url && (
                <a className="event-details-github-link" href={event.url} target="_blank" rel="noreferrer">
                  Open on GitHub
                </a>
              )}
            </div>
          )}

          {commits.length > 0 && (
            <div className="event-details-section">
              <h3 className="event-details-section-title">
                <GitCommit size={16} />
                Commits ({commits.length})
              </h3>
              <div className="event-details-commits">
                {commits.map((commit) => (
                  <div key={commit.sha} className="event-details-commit">
                    <div className="event-details-commit-sha">{commit.sha}</div>
                    <div className="event-details-commit-body">
                      <p className="event-details-commit-msg">{commit.message}</p>
                      <div className="event-details-commit-meta">
                        <span>by {commit.author}</span>
                        <span className="event-details-commit-changes">
                          <span className="event-details-commit-add">+{commit.added}</span>
                          <span className="event-details-commit-mod">~{commit.modified}</span>
                          <span className="event-details-commit-del">-{commit.removed}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {changedFiles.length > 0 && (
            <div className="event-details-section">
              <h3 className="event-details-section-title">
                <FileCode size={16} />
                Changed Files ({changedFiles.length})
              </h3>
              <div className="event-details-files-search">
                <Search size={16} />
                <input
                  type="search"
                  placeholder="Search changed files..."
                  value={fileSearchQuery}
                  onChange={(inputEvent) => setFileSearch({ eventId: event.id, query: inputEvent.target.value })}
                  aria-label="Search changed files"
                />
                {fileSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setFileSearch({ eventId: event.id, query: '' })}
                    aria-label="Clear changed files search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="event-details-files">
                {filteredFiles.map((file) => {
                  const FileIcon = fileIconFor(file);
                  return (
                    <div key={file} className="event-details-file">
                      <FileIcon className="event-details-file-icon" size={14} aria-hidden="true" />
                      <span>{file}</span>
                    </div>
                  );
                })}
                {filteredFiles.length === 0 && (
                  <p className="event-details-files-empty">No changed files match your search.</p>
                )}
              </div>
            </div>
          )}

          {event.type === 'issue' && (
            <div className="event-details-section">
              <div className="event-details-issue-note">
                <CircleDot size={16} />
                <p>This is an issue event. No commits or file changes are associated with this event type.</p>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}

export default EventDetails;
