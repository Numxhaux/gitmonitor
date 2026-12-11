import { useRef, useEffect, useState } from "react";
import { gsap } from "gsap";
import { Plus, X, GitFork as Github, GitBranch, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import RepositoryCard from "../../Components/RepositoryCard/RepositoryCard";
import { useModalDialog } from "../../hooks/useModalDialog";
import {
  connectRepository,
  deleteRepository,
  deleteWebhook,
  getAvailableRepositories,
  pauseRepositoryMonitoring,
  updateRepositoryWebhook,
} from "../../api/repository.api";
import "./Repositories.css";

function Repositories({
  repositories,
  user,
  onRefresh,
  onSelectRepository,
  onNavigate,
}) {
  const containerRef = useRef(null);
  const [showAdd, setShowAdd] = useState(false);
  const [availableRepositories, setAvailableRepositories] = useState([]);
  const [selectedGithubId, setSelectedGithubId] = useState("");
  const [repositorySearch, setRepositorySearch] = useState("");
  const [manualFullName, setManualFullName] = useState("");
  const [loadingAvailable, setLoadingAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const hasAnimatedRef = useRef(false);
  const filteredRepositories = availableRepositories.filter((repository) =>
    repository.fullName.toLowerCase().includes(repositorySearch.trim().toLowerCase())
  );

  useEffect(() => {
    if (!containerRef.current) return undefined;
    const cards = gsap.utils.toArray(".repo-card", containerRef.current);
    if (!cards.length) {
      hasAnimatedRef.current = false;
      return undefined;
    }
    if (hasAnimatedRef.current) return undefined;
    hasAnimatedRef.current = true;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        cards,
        { opacity: 0, y: 20 },
        {
          opacity: 1,
          y: 0,
          duration: 0.45,
          stagger: 0.06,
          ease: "power2.out",
          clearProps: "transform,opacity",
        }
      );
    }, containerRef);
    return () => ctx.revert();
  }, [repositories.length]);

  const openAddDialog = async () => {
    setShowAdd(true);
    setError("");
    setRepositorySearch("");
    setLoadingAvailable(true);
    try {
      const response = await getAvailableRepositories();
      setAvailableRepositories(response.repositories);
      setSelectedGithubId((current) =>
        response.repositories.some((repository) => String(repository.githubId) === current)
          ? current
          : String(response.repositories[0]?.githubId || "")
      );
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
        "Unable to load repositories available to your GitHub account"
      );
    } finally {
      setLoadingAvailable(false);
    }
  };

  const closeDialog = () => {
    if (saving) return;
    setShowAdd(false);
    setManualFullName("");
    setRepositorySearch("");
    setError("");
  };

  const { dialogProps, titleProps } = useModalDialog(showAdd, closeDialog);

  const handleConnect = async (event) => {
    event.preventDefault();
    const trimmedManual = manualFullName.trim();
    if (!trimmedManual && !selectedGithubId) {
      setError("Choose a repository or enter owner/repo to continue.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const response = await connectRepository(
        trimmedManual
          ? { fullName: trimmedManual }
          : { githubId: Number(selectedGithubId) }
      );
      await onRefresh();
      onSelectRepository(response.repository.id);
      setShowAdd(false);
      setManualFullName("");
      toast.success(`${response.repository.fullName} connected`);
      if (response.warning) {
        toast.info(response.warning);
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Unable to connect repository");
    } finally {
      setSaving(false);
    }
  };

  const handleWebhookAction = async (repository) => {
    try {
      if (repository.monitoringEnabled && repository.webhookActive) {
        await pauseRepositoryMonitoring(repository.id);
        toast.success(`Monitoring paused for ${repository.fullName}`);
      } else {
        await connectRepository({
          githubId: repository.githubId,
        });
        toast.success(`Monitoring resumed for ${repository.fullName}`);
      }
      await onRefresh();
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Unable to update repository monitoring");
    }
  };

  const handleDeleteWebhook = async (repository) => {
    const confirmed = window.confirm(
      `Permanently delete the GitHub webhook for ${repository.fullName}?`
    );
    if (!confirmed) return;

    try {
      await deleteWebhook(repository.id);
      toast.success(`Webhook permanently deleted for ${repository.fullName}`);
      await onRefresh();
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Unable to delete repository webhook");
    }
  };

  const handleDeleteRepository = async (repository) => {
    const confirmed = window.confirm(
      `Delete ${repository.fullName} from GitHub Monitor? This removes the repository from your table along with its stored events, branch history, and RAG index.`
    );
    if (!confirmed) return;

    try {
      await deleteRepository(repository.id);
      if (localStorage.getItem("selectedRepositoryId") === repository.id) {
        onSelectRepository("");
      }
      toast.success(`${repository.fullName} deleted from GitHub Monitor`);
      await onRefresh();
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Unable to delete repository");
    }
  };

  const handleUpdateWebhook = async (repository) => {
    try {
      await updateRepositoryWebhook(repository.id);
      toast.success(`${repository.fullName} will now monitor all repository events`);
      await onRefresh();
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Unable to update repository webhook");
    }
  };

  return (
    <div ref={containerRef} className="repos-page">
      <div className="repos-header">
        <div>
          <h1 className="repos-title">Repositories</h1>
          <p className="repos-subtitle">
            {repositories.length} connected {repositories.length === 1 ? "repository" : "repositories"}
          </p>
        </div>
        <button className="repos-add-btn" onClick={openAddDialog}>
          <Plus size={18} />
          Add Repository
        </button>
      </div>

      {repositories.length === 0 ? (
        <div className="repos-empty glass">
          <Github size={28} />
          <h2>No repositories connected yet</h2>
          <p>Connect GitHub, then select a repository and the events you want to monitor.</p>
          <button className="repos-add-btn" onClick={openAddDialog}>
            <Plus size={18} />
            Connect a repository
          </button>
        </div>
      ) : (
        <div className="repos-grid">
          {repositories.map((repository) => (
            <RepositoryCard
              key={repository.id}
              repo={{
                ...repository,
                onWebhookAction: () => handleWebhookAction(repository),
                onDeleteWebhook: () => handleDeleteWebhook(repository),
                onDeleteRepository: () => handleDeleteRepository(repository),
                onConfigureWebhook: () => handleUpdateWebhook(repository),
              }}
              onViewEvents={() => {
                onSelectRepository(repository.id);
                onNavigate("events");
              }}
            />
          ))}
        </div>
      )}

      {showAdd && (
        <>
          <div className="repos-modal-overlay" onClick={closeDialog} />
          <form {...dialogProps} className="repos-modal glass-strong" onSubmit={handleConnect}>
            <div className="repos-modal-header">
              <h2 {...titleProps} className="repos-modal-title">
                <Github size={20} />
                Add Repository
              </h2>
              <button
                type="button"
                className="repos-modal-close"
                onClick={closeDialog}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="repos-modal-body">
              <p className="repos-modal-desc">
                Choose a repository your GitHub account can access. GitHub Monitor will create a
                repository webhook that monitors all event types, branches, and contributors.
              </p>

              {!user?.githubId && (
                <div className="repos-modal-error">
                  Connect your GitHub account before adding a repository.
                  <button type="button" onClick={() => onNavigate("connect-github")}>
                    Connect GitHub
                  </button>
                </div>
              )}

              <div className="repos-modal-field">
                <label htmlFor="repository-search">Search GitHub repositories</label>
                {loadingAvailable ? (
                  <p className="repos-modal-loading"><RefreshCw size={15} /> Loading GitHub repositories…</p>
                ) : (
                  <>
                    <div className="repos-modal-search">
                      <Search size={16} aria-hidden="true" />
                      <input
                        id="repository-search"
                        type="search"
                        placeholder="Search by owner or repository name"
                        value={repositorySearch}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") event.preventDefault();
                        }}
                        onChange={(event) => {
                          setRepositorySearch(event.target.value);
                          setSelectedGithubId("");
                        }}
                        disabled={!availableRepositories.length || !user?.githubId || Boolean(manualFullName.trim())}
                      />
                    </div>
                    <div
                      className="repos-modal-repository-list"
                      role="radiogroup"
                      aria-label="GitHub repositories"
                      aria-live="polite"
                    >
                      {filteredRepositories.length ? (
                        filteredRepositories.map((repository) => (
                          <label className="repos-modal-repository-option" key={repository.githubId}>
                            <input
                              type="radio"
                              name="available-repository"
                              value={repository.githubId}
                              checked={selectedGithubId === String(repository.githubId)}
                              onChange={(event) => setSelectedGithubId(event.target.value)}
                              disabled={!user?.githubId || Boolean(manualFullName.trim())}
                            />
                            <span>
                              <span className="repos-modal-repository-name">{repository.fullName}</span>
                              <span className="repos-modal-repository-meta">
                                {repository.visibility}
                                {repository.fork ? ", fork" : ""}
                                {repository.canAdmin === false ? ", read-only" : ""}
                              </span>
                            </span>
                          </label>
                        ))
                      ) : (
                        <p className="repos-modal-no-results">
                          {availableRepositories.length
                            ? "No repositories match your search."
                            : user?.githubId
                              ? "No unconnected repositories found."
                              : "Connect GitHub to continue."}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="repos-modal-field">
                <label htmlFor="manual-repository-name">Or enter owner/repo (optional)</label>
                <input
                  id="manual-repository-name"
                  type="text"
                  className="repos-modal-repository-select"
                  placeholder="e.g. your-username/forked-private-repo"
                  value={manualFullName}
                  onChange={(event) => {
                    setManualFullName(event.target.value);
                    if (event.target.value.trim()) setSelectedGithubId("");
                  }}
                  disabled={!user?.githubId || saving}
                />
                <p className="repos-modal-hint">
                  Private forks and collaborator repos without webhook admin rights connect in read-only mode
                  for RAG &amp; branch analytics. If a private organization fork is missing, approve this OAuth App
                  in your GitHub organization settings and reconnect GitHub.
                </p>
              </div>

              {error && <p className="repos-modal-error" role="alert">{error}</p>}
            </div>
            <div className="repos-modal-footer">
              <button type="button" className="repos-modal-cancel" onClick={closeDialog} disabled={saving}>
                Cancel
              </button>
              <button
                type="submit"
                className="repos-modal-connect"
                disabled={saving || loadingAvailable || (!selectedGithubId && !manualFullName.trim()) || !user?.githubId}
              >
                <GitBranch size={16} />
                {saving ? "Connecting…" : "Connect Repository"}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

export default Repositories;
