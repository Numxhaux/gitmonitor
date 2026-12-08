import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import { Bot, ExternalLink, FileCode2, ThumbsDown, ThumbsUp, User } from 'lucide-react';
import './ChatMessage.css';

function ChatMessage({ message, repositoryMeta, onFeedback }) {
  const isAI = message.role === 'ai';
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(null);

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
    <div className={`chat-message ${isAI ? 'chat-message--ai' : 'chat-message--user'}`}>
      <div className="chat-message-avatar">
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

        {isAI && message.messageId && onFeedback && (
          <div className="chat-message-feedback">
            <button
              type="button"
              className={`chat-feedback-btn ${message.feedback === 'up' ? 'is-selected' : ''}`}
              onClick={() => onFeedback(message.messageId, 'up')}
              title="Helpful answer"
              aria-label="Thumbs up"
            >
              <ThumbsUp size={13} />
            </button>
            <button
              type="button"
              className={`chat-feedback-btn ${message.feedback === 'down' ? 'is-selected' : ''}`}
              onClick={() => onFeedback(message.messageId, 'down')}
              title="Needs improvement"
              aria-label="Thumbs down"
            >
              <ThumbsDown size={13} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default ChatMessage;
