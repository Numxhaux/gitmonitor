import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import {
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode2,
  Flag,
  ThumbsDown,
  ThumbsUp,
  User,
} from 'lucide-react';
import './ChatMessage.css';

const REPORT_REASONS = [
  'Wrong or inaccurate',
  'Missed README / code',
  'Incomplete answer',
  'Off-topic',
];

function ChatMessage({ message, repositoryMeta, onFeedback }) {
  const isAI = message.role === 'ai';
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(null);
  const [copied, setCopied] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState(message.feedbackReason || '');
  const [reportText, setReportText] = useState(message.feedbackReport || '');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const handlePositiveFeedback = async () => {
    if (!onFeedback || !message.messageId || submittingFeedback) return;
    setReportOpen(false);
    setSubmittingFeedback(true);
    try {
      await onFeedback(message.messageId, 'up');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const handleSubmitReport = async (event) => {
    event.preventDefault();
    if (!onFeedback || !message.messageId || submittingFeedback) return;
    setSubmittingFeedback(true);
    try {
      await onFeedback(message.messageId, 'down', {
        reason: reportReason.trim(),
        report: reportText.trim(),
      });
      setReportOpen(false);
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const handleCopy = async () => {
    if (!message.text || !navigator?.clipboard) return;
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures.
    }
  };

  const selectedSource =
    selectedSourceIdx !== null && message.sources?.[selectedSourceIdx]
      ? message.sources[selectedSourceIdx]
      : null;

  const getGithubUrl = (source) => {
    if (!repositoryMeta?.htmlUrl || source.sourceType !== 'file') return null;
    const branch = repositoryMeta.defaultBranch || 'main';
    const encodedPath = source.path
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const lineAnchor = source.startLine
      ? `#L${source.startLine}${source.endLine ? `-L${source.endLine}` : ''}`
      : '';
    return `${repositoryMeta.htmlUrl}/blob/${encodeURIComponent(branch)}/${encodedPath}${lineAnchor}`;
  };

  return (
    <div className={`chat-message ${isAI ? 'chat-message--ai' : 'chat-message--user'} ${message.streaming ? 'is-streaming' : ''}`}>
      <div className={`chat-message-avatar ${message.streaming ? 'chat-message-avatar--thinking' : ''}`}>
        {isAI ? <Bot size={18} /> : <User size={18} />}
      </div>
      <div className="chat-message-body">
        <div className="chat-message-author">
          <span>{isAI ? 'AI Assistant' : 'You'}</span>
          {isAI && message.mode && (
            <span className={`chat-message-mode chat-message-mode--${message.mode}`}>
              {message.mode === 'rag' ? 'Repo RAG + Stats' : 'General Chat'}
            </span>
          )}
          {isAI && message.streaming && (
            <span className="chat-message-streaming-badge">Formulating…</span>
          )}
        </div>
        <div className="chat-message-content">
          {isAI ? (
            <div className="chat-markdown">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                rehypePlugins={[rehypeRaw, rehypeSanitize]}
                components={{
                  a: ({ href, children, ...props }) => (
                    <a href={href} target="_blank" rel="noreferrer" {...props}>
                      {children}
                    </a>
                  ),
                  table: ({ children, ...props }) => (
                    <div className="chat-markdown-table-wrap">
                      <table {...props}>{children}</table>
                    </div>
                  ),
                }}
              >
                {message.text || ''}
              </ReactMarkdown>
              {message.streaming && <span className="chat-stream-cursor" aria-hidden="true" />}
            </div>
          ) : (
            message.text.split('\n').map((line, i) => <p key={i}>{line}</p>)
          )}
        </div>

        {message.sources?.length > 0 && (
          <div className="chat-message-sources-wrap">
            <div className="chat-message-sources" aria-label="Retrieved RAG sources">
              <span className="chat-message-sources-label">RAG Sources:</span>
              {message.sources.slice(0, 6).map((source, idx) => (
                <button
                  key={`${source.path}-${idx}`}
                  type="button"
                  className={`chat-message-source-chip ${selectedSourceIdx === idx ? 'is-active' : ''}`}
                  onClick={() =>
                    setSelectedSourceIdx((prev) => (prev === idx ? null : idx))
                  }
                  title="Click to preview retrieved RAG chunk"
                >
                  <FileCode2 size={12} />
                  <span>
                    {source.path}
                    {source.startLine ? `:${source.startLine}-${source.endLine}` : ''}
                  </span>
                </button>
              ))}
            </div>

            {selectedSource && (
              <div className="chat-message-source-preview">
                <div className="chat-message-source-preview-header">
                  <span>
                    {selectedSource.path}
                    {selectedSource.startLine
                      ? ` (lines ${selectedSource.startLine}-${selectedSource.endLine})`
                      : ''}
                    {typeof selectedSource.score === 'number'
                      ? ` · score ${selectedSource.score}`
                      : ''}
                  </span>
                  {getGithubUrl(selectedSource) && (
                    <a
                      href={getGithubUrl(selectedSource)}
                      target="_blank"
                      rel="noreferrer"
                      className="chat-message-source-link"
                    >
                      Open on GitHub
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>
                <pre className="chat-message-source-code">
                  {selectedSource.snippet || 'Snippet preview unavailable.'}
                </pre>
              </div>
            )}
          </div>
        )}

        {message.analytics && (
          <div className="chat-message-analytics" aria-label="Webhook and branch analytics">
            <span>{message.analytics.eventCount} webhook events</span>
            <span>{message.analytics.allTimeEventCount} all-time events</span>
            <span>{message.analytics.commitCount} commit records</span>
            <span>
              {message.analytics.allTimeMergedPullRequestCount} PRs merged
              {' / '}
              {message.analytics.allTimeClosedIssueCount} issues closed
            </span>
            <span>
              {message.analytics.branchCount} branches
              {message.analytics.branchSyncStatus !== 'completed' ? ' (history may be incomplete)' : ''}
            </span>
            <span>{message.analytics.historicalBranchCommitCount} synced historical commits</span>
            {message.analytics.topBranches?.length > 0 && (
              <span>
                Most active branches:{' '}
                {message.analytics.topBranches
                  .slice(0, 3)
                  .map((branch) => `${branch.branch} (${branch.commitCount})`)
                  .join(', ')}
              </span>
            )}
            {message.analytics.peakCommitWeekday && (
              <span>
                Peak commit day: {message.analytics.peakCommitWeekday}
                {message.analytics.peakCommitUtcHour !== null
                  ? ` around ${message.analytics.peakCommitUtcHour}:00 UTC`
                  : ''}
              </span>
            )}
            {message.analytics.historicalPeakCommitWeekday && (
              <span>
                Historical peak: {message.analytics.historicalPeakCommitWeekday}
                {message.analytics.historicalPeakCommitUtcHour !== null
                  ? ` around ${message.analytics.historicalPeakCommitUtcHour}:00 UTC`
                  : ''}
              </span>
            )}
            {message.analytics.topContributors?.length > 0 && (
              <span>
                Top contributors:{' '}
                {message.analytics.topContributors
                  .slice(0, 3)
                  .map((contributor) => `${contributor.contributor} (${contributor.commitCount})`)
                  .join(', ')}
              </span>
            )}
          </div>
        )}

        {isAI && !message.streaming && message.text && (
          <div className="chat-message-feedback-wrap">
            <div className="chat-message-feedback">
              <button
                type="button"
                className={`chat-feedback-btn ${copied ? 'is-selected' : ''}`}
                onClick={handleCopy}
                title={copied ? 'Copied!' : 'Copy response'}
                aria-label="Copy response"
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
              {message.messageId && onFeedback && (
                <>
                  <button
                    type="button"
                    className={`chat-feedback-btn ${message.feedback === 'up' ? 'is-selected is-positive' : ''}`}
                    onClick={handlePositiveFeedback}
                    disabled={submittingFeedback}
                    title="Good response (save as correct example)"
                    aria-label="Thumbs up"
                  >
                    <ThumbsUp size={13} />
                  </button>
                  <button
                    type="button"
                    className={`chat-feedback-btn ${message.feedback === 'down' || reportOpen ? 'is-selected is-negative' : ''}`}
                    onClick={() => setReportOpen((prev) => !prev)}
                    disabled={submittingFeedback}
                    title="Report bad response to train AI"
                    aria-label="Thumbs down"
                  >
                    <ThumbsDown size={13} />
                  </button>
                </>
              )}
              {message.feedback === 'up' && (
                <span className="chat-feedback-status chat-feedback-status--up">
                  <CheckCircle2 size={12} />
                  Correct · Saved to train AI
                </span>
              )}
              {message.feedback === 'down' && !reportOpen && (
                <span className="chat-feedback-status chat-feedback-status--down">
                  <Flag size={11} />
                  Reported · Used to improve AI
                </span>
              )}
            </div>

            {reportOpen && message.messageId && onFeedback && (
              <form className="chat-report-box" onSubmit={handleSubmitReport}>
                <div className="chat-report-header">
                  <Flag size={13} />
                  <span>Report issue to train the assistant</span>
                </div>
                <div className="chat-report-reasons">
                  {REPORT_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      className={`chat-report-reason-chip ${reportReason === reason ? 'is-selected' : ''}`}
                      onClick={() =>
                        setReportReason((prev) => (prev === reason ? '' : reason))
                      }
                    >
                      {reason}
                    </button>
                  ))}
                </div>
                <textarea
                  className="chat-report-input"
                  rows={2}
                  maxLength={600}
                  placeholder="What was wrong, or what should the correct answer include?"
                  value={reportText}
                  onChange={(e) => setReportText(e.target.value)}
                />
                <div className="chat-report-actions">
                  <button
                    type="button"
                    className="chat-report-cancel"
                    onClick={() => setReportOpen(false)}
                    disabled={submittingFeedback}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="chat-report-submit"
                    disabled={submittingFeedback || (!reportReason.trim() && !reportText.trim())}
                  >
                    {submittingFeedback ? 'Saving…' : 'Submit Report'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default ChatMessage;
