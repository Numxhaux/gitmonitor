import { useRef, useEffect, useState, useCallback } from 'react';
import { gsap } from 'gsap';
import { toast } from 'sonner';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Database,
  FileCode2,
  FileDown,
  GitBranch,
  History,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import ChatMessage from '../../Components/ChatMessage/ChatMessage';
import { suggestedQuestions } from '../../data/mockData';
import {
  askAiStream,
  deleteChatSession,
  getAiRepositories,
  getAiTelemetry,
  getChatSession,
  getChatSessions,
  indexAiRepository,
  submitMessageFeedback,
} from '../../api/ai.api';
import './AI.css';

const INITIAL_MESSAGE = {
  role: 'ai',
  text: 'Hi! Ask me anything like a normal AI chat assistant. If you ask about your repository or GitHub (files, README docs, commits, branches, PRs, issues, webhooks, or stats), I will automatically inspect the RAG index and repository statistics.',
};

const getThinkingStage = (statusLabel, hasRepo) => {
  const lower = String(statusLabel || '').toLowerCase();

  if (lower.includes('rag') || lower.includes('search')) {
    return {
      tag: 'Searching Repo',
      icon: Search,
      phrases: [
        'Inspecting READMEs & repository docs…',
        'Searching pgvector hybrid index…',
        'Scanning matching code & activity chunks…',
        'Reranking top repository matches…',
      ],
    };
  }

  if (lower.includes('stat') || lower.includes('commit') || lower.includes('branch')) {
    return {
      tag: 'Inspecting Activity',
      icon: GitBranch,
      phrases: [
        'Inspecting commits & branch history…',
        'Calculating repository & contributor metrics…',
        'Correlating recent webhook events…',
      ],
    };
  }

  if (lower.includes('analyz')) {
    return {
      tag: 'Formulating',
      icon: FileCode2,
      phrases: [
        'Inspecting retrieved repository context…',
        'Formulating grounded answer…',
        'Verifying cited files & stats…',
      ],
    };
  }

  if (lower.includes('generat')) {
    return {
      tag: 'Formulating',
      icon: Sparkles,
      phrases: [
        'Formulating response…',
        'Organizing clear explanation…',
        'Polishing final details…',
      ],
    };
  }

  return {
    tag: hasRepo ? 'Inspecting' : 'Thinking',
    icon: hasRepo ? Activity : Sparkles,
    phrases: hasRepo
      ? [
          'Understanding your question…',
          'Checking repository context…',
          'Formulating response…',
        ]
      : [
          'Understanding your question…',
          'Formulating response…',
          'Preparing reply…',
        ],
  };
};

function ShiningThinkingStatus({ statusLabel, hasRepo }) {
  const stage = getThinkingStage(statusLabel, hasRepo);
  return <ShiningThinkingCard key={stage.tag} stage={stage} />;
}

function ShiningThinkingCard({ stage }) {
  const [phraseIndex, setPhraseIndex] = useState(0);

  useEffect(() => {
    if (stage.phrases.length <= 1) return undefined;
    const interval = setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % stage.phrases.length);
    }, 1600);
    return () => clearInterval(interval);
  }, [stage.phrases.length]);

  const StageIcon = stage.icon;
  const activePhrase = stage.phrases[phraseIndex % stage.phrases.length];

  return (
    <div className="chat-message chat-message--ai chat-message--thinking">
      <div className="chat-message-avatar chat-message-avatar--thinking">
        <Bot size={18} />
      </div>
      <div className="chat-message-body">
        <div className="chat-message-author">
          <span>AI Assistant</span>
          <span className="ai-thinking-stage-pill">{stage.tag}</span>
        </div>
        <div className="ai-thinking-card" role="status" aria-live="polite">
          <span className="ai-thinking-orb">
            <StageIcon size={15} />
          </span>
          <div className="ai-thinking-text-wrap">
            <span key={activePhrase} className="ai-thinking-shimmer">
              {activePhrase}
            </span>
            <span className="ai-thinking-bar" aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}

function AI() {
  const containerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const [repositories, setRepositories] = useState([]);
  const [repositoryId, setRepositoryId] = useState('');
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [showSessions, setShowSessions] = useState(true);
  const [telemetry, setTelemetry] = useState(null);
  const [messages, setMessages] = useState([INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');
  const [indexing, setIndexing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadingRepositories, setLoadingRepositories] = useState(true);
  const showSuggestions = messages.length <= 1;

  const refreshSessionsAndTelemetry = useCallback(async () => {
    try {
      const [sessionsRes, telemetryRes] = await Promise.all([
        getChatSessions(),
        getAiTelemetry(),
      ]);
      setSessions(sessionsRes.sessions || []);
      setTelemetry(telemetryRes.telemetry || null);
    } catch {
      // Non-blocking secondary UI data.
    }
  }, []);

  useEffect(() => {
    let active = true;
    getAiRepositories()
      .then((response) => {
        if (!active) return;
        setRepositories(response.repositories);
        setRepositoryId(response.repositories[0]?.repositoryId || '');
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.message || 'Unable to load your repositories.');
        }
      })
      .finally(() => {
        if (active) setLoadingRepositories(false);
      });

    Promise.all([getChatSessions(), getAiTelemetry()])
      .then(([sessionsRes, telemetryRes]) => {
        if (!active) return;
        setSessions(sessionsRes.sessions || []);
        setTelemetry(telemetryRes.telemetry || null);
      })
      .catch(() => {
        // Non-blocking secondary UI data.
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const ctx = gsap.context(() => {
      const animateIfPresent = (selector, options) => {
        const targets = gsap.utils.toArray(selector, containerRef.current);
        if (targets.length) gsap.from(targets, options);
      };

      animateIfPresent('.ai-page-header', { opacity: 0, y: 20, duration: 0.5, ease: 'power2.out' });
    }, containerRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (!showSuggestions || !containerRef.current) return undefined;

    const ctx = gsap.context(() => {
      const chips = gsap.utils.toArray('.ai-suggested-chip', containerRef.current);
      if (chips.length) {
        gsap.fromTo(
          chips,
          { opacity: 0, y: 15 },
          {
            opacity: 1,
            y: 0,
            duration: 0.4,
            stagger: 0.06,
            delay: 0.1,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
          }
        );
      }
    }, containerRef);
    return () => ctx.revert();
  }, [showSuggestions]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, statusLabel]);

  const handleSelectSession = async (targetSessionId) => {
    if (loading || !targetSessionId) return;
    setError('');
    setNotice('');
    try {
      const res = await getChatSession(targetSessionId);
      const loaded = res.session;
      setSessionId(loaded.sessionId);
      if (loaded.repositoryId) {
        setRepositoryId(loaded.repositoryId);
      }
      setMessages(loaded.messages?.length ? loaded.messages : [INITIAL_MESSAGE]);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to load chat session.');
    }
  };

  const handleDeleteSession = async (event, targetSessionId) => {
    event.stopPropagation();
    if (loading) return;
    try {
      await deleteChatSession(targetSessionId);
      setSessions((prev) => prev.filter((item) => item.sessionId !== targetSessionId));
      if (sessionId === targetSessionId) {
        setSessionId('');
        setMessages([INITIAL_MESSAGE]);
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to delete chat session.');
    }
  };

  const handleNewChat = () => {
    if (loading) return;
    setSessionId('');
    setMessages([INITIAL_MESSAGE]);
    setError('');
    setNotice('');
    setStatusLabel('');
  };

  const handleExportMarkdown = () => {
    const exportable = messages.filter(
      (msg) => msg.text && msg !== INITIAL_MESSAGE && !msg.streaming
    );
    if (exportable.length === 0) return;

    const lines = ['# AI Assistant Conversation', ''];
    exportable.forEach((msg) => {
      lines.push(msg.role === 'ai' ? '## AI Assistant' : '## User', '', msg.text, '');
      if (msg.role === 'ai' && msg.sources?.length) {
        lines.push('### RAG Sources', '');
        msg.sources.forEach((source) => {
          const range = source.startLine ? `:${source.startLine}-${source.endLine}` : '';
          lines.push(`- ${source.path}${range}`);
        });
        lines.push('');
      }
    });

    const currentSession = sessions.find((item) => item.sessionId === sessionId);
    const baseName =
      currentSession?.title ||
      selectedRepository?.fullName?.replace('/', '-') ||
      'ai-chat';
    const safeName = baseName.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'ai-chat';

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleIndexRepo = async () => {
    if (!repositoryId || indexing || loading) return;
    setIndexing(true);
    setError('');
    setNotice('');
    try {
      const result = await indexAiRepository(repositoryId, true);
      setRepositories((prev) =>
        prev.map((repo) =>
          repo.repositoryId === repositoryId
            ? { ...repo, ragChunkCount: result.chunkCount, ragIndexedAt: result.ragIndexedAt }
            : repo
        )
      );
      setNotice(
        `RAG index updated: ${result.chunkCount} chunks (${result.fileChunkCount} code/doc chunks, ${result.activityChunkCount} commit/event chunks, ${result.updatedFilesCount ?? 0} files updated)${result.usedEmbeddings ? ' with vector embeddings.' : '.'}`
      );
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to index repository for RAG.');
    } finally {
      setIndexing(false);
    }
  };

  const handleFeedback = async (messageId, feedback, details = {}) => {
    if (!sessionId || !messageId) return;
    try {
      const saved = await submitMessageFeedback(sessionId, messageId, feedback, details);
      setMessages((prev) =>
        prev.map((msg) =>
          msg.messageId === messageId
            ? {
                ...msg,
                feedback,
                feedbackReason: saved.feedbackReason ?? details.reason ?? null,
                feedbackReport: saved.feedbackReport ?? details.report ?? null,
              }
            : msg
        )
      );
      if (feedback === 'up') {
        toast.success('Marked as correct — saved to train future answers.');
      } else {
        toast.success('Report saved — the assistant will learn from your correction.');
      }
      void refreshSessionsAndTelemetry();
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || 'Unable to save feedback.');
    }
  };

  const handleSend = async (text) => {
    const msg = (text || input).trim();
    if (!msg || loading) return;

    const history = messages
      .filter((entry) => entry !== INITIAL_MESSAGE)
      .map((entry) => ({
        role: entry.role === 'ai' ? 'assistant' : 'user',
        content: entry.text,
        ...(entry.mode ? { mode: entry.mode } : {}),
      }));

    setMessages((prev) => [
      ...prev,
      { role: 'user', text: msg },
      { role: 'ai', text: '', streaming: true },
    ]);
    setInput('');
    setLoading(true);
    setStatusLabel('Connecting...');
    setError('');
    setNotice('');

    try {
      const response = await askAiStream({
        repositoryId,
        sessionId,
        message: msg,
        history,
        onStatus: (status) => setStatusLabel(status),
        onDelta: (delta) => {
          setStatusLabel('');
          setMessages((prev) => {
            const next = [...prev];
            const last = next[next.length - 1];
            if (last && last.role === 'ai') {
              next[next.length - 1] = { ...last, text: `${last.text}${delta}` };
            }
            return next;
          });
        },
      });

      setNotice(response.warning || '');
      if (response.sessionId) {
        setSessionId(response.sessionId);
      }
      if (response.ragStats && repositoryId) {
        setRepositories((prev) =>
          prev.map((repo) =>
            repo.repositoryId === repositoryId
              ? { ...repo, ragChunkCount: response.ragStats.indexedChunkCount }
              : repo
          )
        );
      }

      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = {
          role: 'ai',
          messageId: response.messageId,
          text: response.answer,
          mode: response.mode || 'general',
          analytics: response.analytics || null,
          sources: response.sources || [],
          ragStats: response.ragStats,
        };
        return next;
      });
      void refreshSessionsAndTelemetry();
    } catch (requestError) {
      setMessages((prev) => prev.filter((item) => !item.streaming));
      setError(requestError.message || 'Unable to get an answer from the AI service.');
    } finally {
      setLoading(false);
      setStatusLabel('');
    }
  };

  const selectedRepository = repositories.find(
    (repository) => repository.repositoryId === repositoryId
  );
  const repositoryMeta = selectedRepository
    ? {
        htmlUrl: selectedRepository.htmlUrl,
        defaultBranch: selectedRepository.defaultBranch || 'main',
      }
    : null;

  return (
    <div ref={containerRef} className="ai-page">
      <div className="ai-page-header">
        <div className="ai-page-header-left">
          <div className="ai-page-header-icon">
            <Bot size={24} />
          </div>
          <div>
            <h1 className="ai-page-title">AI Chat &amp; Repository RAG</h1>
            <p className="ai-page-subtitle">
              Streaming AI chat with tool-calling, persistent sessions, hybrid RAG, and GitHub statistics
            </p>
          </div>
        </div>
        {telemetry && telemetry.totalQueries > 0 && (
          <div className="ai-telemetry-badge" title="Your AI assistant usage summary">
            <Database size={13} />
            <span>{telemetry.totalQueries} queries</span>
            <span className="ai-telemetry-dot">·</span>
            <span>{telemetry.ragQueries} RAG</span>
            <span className="ai-telemetry-dot">·</span>
            <span>{telemetry.avgRetrievalMs}ms retrieval</span>
          </div>
        )}
      </div>

      <div className="ai-workspace">
        {showSessions && (
          <aside className="ai-sessions-sidebar glass">
            <div className="ai-sessions-header">
              <span>Chat History</span>
              <button
                type="button"
                className="ai-action-btn"
                onClick={handleNewChat}
                disabled={loading}
              >
                <MessageSquarePlus size={14} />
                New
              </button>
            </div>
            <div className="ai-sessions-list">
              {sessions.length === 0 ? (
                <p className="ai-sessions-empty">No saved conversations yet.</p>
              ) : (
                sessions.map((item) => (
                  <div
                    key={item.sessionId}
                    className={`ai-session-item ${sessionId === item.sessionId ? 'is-active' : ''}`}
                    onClick={() => handleSelectSession(item.sessionId)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && handleSelectSession(item.sessionId)}
                  >
                    <div className="ai-session-title">{item.title}</div>
                    <button
                      type="button"
                      className="ai-session-delete"
                      onClick={(e) => handleDeleteSession(e, item.sessionId)}
                      title="Delete chat"
                      aria-label="Delete chat session"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}

        <div className="ai-chat-container glass">
          <div className="ai-repository-controls">
            <button
              type="button"
              className="ai-action-btn"
              onClick={() => setShowSessions((prev) => !prev)}
              title="Toggle chat history"
            >
              <History size={14} />
            </button>
            <label htmlFor="ai-repository-select">Repository context</label>
            <select
              id="ai-repository-select"
              value={repositoryId}
              onChange={(event) => {
                setRepositoryId(event.target.value);
                setError('');
                setNotice('');
              }}
              disabled={loadingRepositories || loading || indexing}
            >
              <option value="">General Chat (No repository)</option>
              {repositories.map((repository) => (
                <option key={repository.repositoryId} value={repository.repositoryId}>
                  {repository.fullName}
                  {repository.private ? ' (private)' : ''}
                  {typeof repository.ragChunkCount === 'number' && repository.ragChunkCount > 0
                    ? ` — ${repository.ragChunkCount} chunks`
                    : ''}
                </option>
              ))}
            </select>
            <span className={`ai-context-pill ${repositoryId ? 'is-rag' : 'is-general'}`}>
              <span className="ai-context-dot" />
              {repositoryId ? 'Repo RAG Ready' : 'General Chat'}
            </span>
            {repositoryId && (
              <button
                type="button"
                className="ai-action-btn"
                onClick={handleIndexRepo}
                disabled={indexing || loading}
                title="Incrementally update RAG index for repository files, commits, and events"
              >
                <RefreshCw size={14} className={indexing ? 'ai-spin' : ''} />
                {indexing ? 'Indexing…' : 'Sync RAG'}
              </button>
            )}
            <button
              type="button"
              className="ai-action-btn"
              onClick={handleNewChat}
              disabled={loading}
              title="Start a new chat"
            >
              <MessageSquarePlus size={14} />
              New Chat
            </button>
            <button
              type="button"
              className="ai-action-btn ai-action-btn--export"
              onClick={handleExportMarkdown}
              disabled={
                loading || !messages.some((msg) => msg.text && msg !== INITIAL_MESSAGE && !msg.streaming)
              }
              title="Download this conversation as a Markdown file"
            >
              <FileDown size={14} />
              Export .md
            </button>
          </div>
          <p className="ai-privacy-note">
            Normal questions stream in general chat mode without sending repository data. Repository and
            GitHub questions analyze indexed RAG chunks (with secrets redacted) and aggregate statistics
            via NVIDIA&apos;s hosted API.
          </p>
          {selectedRepository && selectedRepository.branchSyncStatus !== 'completed' && (
            <p className="ai-status" role="status">
              Branch and contributor history may be incomplete. Sync this repository&apos;s branch history from its
              Branches page for full-history statistics.
            </p>
          )}
          {notice && <p className="ai-status" role="status">{notice}</p>}
          {error && <p className="ai-status ai-status--error" role="alert">{error}</p>}

          <div className="ai-chat-messages">
            {messages
              .filter((msg) => !(msg.streaming && !msg.text))
              .map((msg, i) => (
                <ChatMessage
                  key={msg.messageId || i}
                  message={msg}
                  repositoryMeta={repositoryMeta}
                  onFeedback={handleFeedback}
                />
              ))}

            {loading && statusLabel && (
              <ShiningThinkingStatus
                statusLabel={statusLabel}
                hasRepo={Boolean(repositoryId)}
              />
            )}

            <div ref={messagesEndRef} />
          </div>

          {showSuggestions && (
            <div className="ai-suggested">
              <div className="ai-suggested-label">
                <Sparkles size={14} />
                Suggested questions
              </div>
              <div className="ai-suggested-list">
                {suggestedQuestions.map((q, i) => (
                  <button
                    key={i}
                    className="ai-suggested-chip"
                    onClick={() => handleSend(q)}
                    disabled={loading}
                  >
                    <span>{q}</span>
                    <ArrowUpRight size={13} className="ai-suggested-arrow" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="ai-input-area">
            <div className="ai-input-shell">
              <input
                type="text"
                placeholder={
                  selectedRepository
                    ? `Ask about ${selectedRepository.fullName}, READMEs, auth, commits, or stats...`
                    : 'Ask anything, or select a repository above to inspect code, READMEs, and GitHub stats...'
                }
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                disabled={loading}
              />
              <button
                className="ai-send-btn"
                onClick={() => handleSend()}
                disabled={loading || !input.trim()}
                aria-label="Send message"
              >
                <Send size={17} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AI;
