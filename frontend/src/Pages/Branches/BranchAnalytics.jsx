import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  GitCommit,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  getRepositoryBranches,
  getRepositoryBranchCommits,
  getRepositoryBranchContributors,
  getRepositoryBranchSyncStatus,
  startRepositoryBranchSync,
} from "../../api/branch.api";
import "./BranchAnalytics.css";

const emptyAnalytics = {
  branchCount: 0,
  uniqueCommitCount: 0,
  uniqueContributorCount: 0,
  totalEvents: 0,
  pushes: 0,
  pullRequests: 0,
  mergedPullRequests: 0,
  issues: 0,
};

const formatDate = (value) => {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
};

const shortSha = (sha) => (sha ? sha.slice(0, 7) : "—");

function BranchAnalytics({ selectedRepositoryId, selectedRepository }) {
  const [branches, setBranches] = useState([]);
  const [analytics, setAnalytics] = useState(emptyAnalytics);
  const [sync, setSync] = useState(null);
  const [search, setSearch] = useState("");
  const [selectedBranchName, setSelectedBranchName] = useState("");
  const [commits, setCommits] = useState([]);
  const [contributors, setContributors] = useState([]);
  const [commitPage, setCommitPage] = useState(1);
  const [commitTotalPages, setCommitTotalPages] = useState(0);
  const [contributorPage, setContributorPage] = useState(1);
  const [contributorTotalPages, setContributorTotalPages] = useState(0);
  const [loadedInventoryKey, setLoadedInventoryKey] = useState("");
  const [loadedCommitsKey, setLoadedCommitsKey] = useState("");
  const [loadedContributorsKey, setLoadedContributorsKey] = useState("");
  const [startingSync, setStartingSync] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const autoStartedRepository = useRef("");
  const lastSyncStatus = useRef("");
  const inventoryRequestKey = `${selectedRepositoryId || ""}:${refreshKey}`;
  const commitsRequestKey = JSON.stringify([
    selectedRepositoryId || "",
    selectedBranchName,
    commitPage,
    refreshKey,
  ]);
  const contributorsRequestKey = JSON.stringify([
    selectedRepositoryId || "",
    selectedBranchName,
    contributorPage,
    refreshKey,
  ]);
  const loading = Boolean(selectedRepositoryId) && loadedInventoryKey !== inventoryRequestKey;
  const commitsLoading = Boolean(selectedRepositoryId && selectedBranchName)
    && loadedCommitsKey !== commitsRequestKey;
  const contributorsLoading = Boolean(selectedRepositoryId && selectedBranchName)
    && loadedContributorsKey !== contributorsRequestKey;

  useEffect(() => {
    if (!selectedRepositoryId) return undefined;

    let active = true;
    getRepositoryBranches(selectedRepositoryId)
      .then((response) => {
        if (!active) return;
        setError("");
        setBranches(response.branches);
        setAnalytics(response.analytics);
        setSync(response.sync);
        lastSyncStatus.current = response.sync.status;
        setLoadedInventoryKey(inventoryRequestKey);
        setSelectedBranchName((current) =>
          response.branches.some((branch) => branch.name === current)
            ? current
            : response.branches[0]?.name || ""
        );

        if (
          response.sync.status === "never"
          && autoStartedRepository.current !== selectedRepositoryId
        ) {
          autoStartedRepository.current = selectedRepositoryId;
          startRepositoryBranchSync(selectedRepositoryId)
            .then((syncResponse) => {
              if (active) {
                lastSyncStatus.current = syncResponse.sync.status;
                setSync(syncResponse.sync);
              }
            })
            .catch((requestError) => {
              if (active) {
                setError(requestError.response?.data?.message || "Unable to start branch history sync");
              }
            });
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.message || "Unable to load branch analytics");
          setLoadedInventoryKey(inventoryRequestKey);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedRepositoryId, refreshKey, inventoryRequestKey]);

  useEffect(() => {
    if (!selectedRepositoryId || sync?.status !== "syncing") return undefined;

    const timer = setInterval(async () => {
      try {
        const response = await getRepositoryBranchSyncStatus(selectedRepositoryId);
        const nextSync = response.sync;
        if (lastSyncStatus.current === "syncing" && nextSync.status !== "syncing") {
          setRefreshKey((current) => current + 1);
        }
        lastSyncStatus.current = nextSync.status;
        setSync(nextSync);
      } catch (requestError) {
        setError(requestError.response?.data?.message || "Unable to check branch sync progress");
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [selectedRepositoryId, sync?.status]);

  useEffect(() => {
    if (!selectedRepositoryId || !selectedBranchName) return undefined;

    let active = true;
    getRepositoryBranchCommits(selectedRepositoryId, {
      branch: selectedBranchName,
      page: commitPage,
      limit: 25,
    })
      .then((response) => {
        if (!active) return;
        setCommits(response.commits);
        setCommitTotalPages(response.totalPages);
        setLoadedCommitsKey(commitsRequestKey);
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.message || "Unable to load branch commit history");
          setLoadedCommitsKey(commitsRequestKey);
        }
      });

    return () => {
      active = false;
    };
  }, [
    selectedRepositoryId,
    selectedBranchName,
    commitPage,
    refreshKey,
    commitsRequestKey,
  ]);

  useEffect(() => {
    if (!selectedRepositoryId || !selectedBranchName) return undefined;

    let active = true;
    getRepositoryBranchContributors(selectedRepositoryId, {
      branch: selectedBranchName,
      page: contributorPage,
      limit: 25,
    })
      .then((response) => {
        if (!active) return;
        setContributors(response.contributors);
        setContributorTotalPages(response.totalPages);
        setLoadedContributorsKey(contributorsRequestKey);
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.response?.data?.message || "Unable to load branch contributors");
          setLoadedContributorsKey(contributorsRequestKey);
        }
      });

    return () => {
      active = false;
    };
  }, [
    selectedRepositoryId,
    selectedBranchName,
    contributorPage,
    refreshKey,
    contributorsRequestKey,
  ]);

  const visibleBranches = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? branches.filter((branch) => branch.name.toLowerCase().includes(query))
      : branches;
  }, [branches, search]);
  const selectedBranch = branches.find((branch) => branch.name === selectedBranchName);

  const handleSync = async () => {
    setStartingSync(true);
    setError("");
    try {
      const response = await startRepositoryBranchSync(selectedRepositoryId);
      lastSyncStatus.current = "syncing";
      setSync(response.sync);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Unable to start branch history sync");
    } finally {
      setStartingSync(false);
    }
  };

  if (!selectedRepositoryId) {
    return (
      <div className="branch-page">
        <header className="branch-header">
          <div>
            <h1>Branch analytics</h1>
            <p>Select a repository in the top navigation to inspect all of its branches.</p>
          </div>
        </header>
      </div>
    );
  }

  return (
    <div className="branch-page">
      <header className="branch-header">
        <div>
          <h1>Branch analytics</h1>
          <p>
            {selectedRepository?.fullName || "Repository"} · Every GitHub branch, historical commits,
            contributors, protection, and webhook activity.
          </p>
        </div>
        <button
          type="button"
          className="branch-sync-button"
          onClick={handleSync}
          disabled={sync?.status === "syncing" || startingSync}
        >
          <RefreshCw size={16} className={sync?.status === "syncing" ? "branch-spin" : ""} />
          {sync?.status === "syncing" ? "Syncing history…" : startingSync ? "Starting…" : "Sync all branch history"}
        </button>
      </header>

      {sync?.status === "syncing" && (
        <div className="branch-sync-status glass" role="status">
          <RefreshCw size={16} className="branch-spin" />
          <span>
            Syncing {sync.branchesProcessed} of {sync.branchCount || "…"} branches
            {sync.commitsProcessed ? ` · ${sync.commitsProcessed.toLocaleString()} commits indexed` : ""}
          </span>
        </div>
      )}
      {sync?.status === "failed" && (
        <div className="branch-sync-error" role="alert">
          Branch history sync failed: {sync.error || "GitHub did not complete the request."}
        </div>
      )}
      {error && <div className="branch-sync-error" role="alert">{error}</div>}

      <section className="branch-metrics" aria-label="Repository analytics">
        <article className="branch-metric glass">
          <GitBranch size={18} />
          <strong>{analytics.branchCount.toLocaleString()}</strong>
          <span>Branches</span>
        </article>
        <article className="branch-metric glass">
          <GitCommit size={18} />
          <strong>{analytics.uniqueCommitCount.toLocaleString()}</strong>
          <span>Unique commits indexed</span>
        </article>
        <article className="branch-metric glass">
          <Users size={18} />
          <strong>{analytics.uniqueContributorCount.toLocaleString()}</strong>
          <span>Unique contributors</span>
        </article>
        <article className="branch-metric glass">
          <Activity size={18} />
          <strong>{analytics.totalEvents.toLocaleString()}</strong>
          <span>Webhook events</span>
        </article>
      </section>

      <section className="branch-activity-summary glass">
        <span><strong>{analytics.pushes.toLocaleString()}</strong> pushes</span>
        <span><strong>{analytics.pullRequests.toLocaleString()}</strong> pull requests</span>
        <span><strong>{analytics.mergedPullRequests.toLocaleString()}</strong> merged</span>
        <span><strong>{analytics.issues.toLocaleString()}</strong> issues</span>
        {sync?.completedAt && <span>Last synced {formatDate(sync.completedAt)}</span>}
      </section>

      <section className="branch-inventory glass">
        <div className="branch-section-header">
          <div>
            <h2>All branches</h2>
            <span>{visibleBranches.length} of {branches.length} branches</span>
          </div>
          <label className="branch-search">
            <Search size={15} />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search branches"
              aria-label="Search branches"
            />
          </label>
        </div>

        {loading && branches.length === 0 ? (
          <p className="branch-empty">Loading branch inventory…</p>
        ) : visibleBranches.length === 0 ? (
          <p className="branch-empty">
            {sync?.status === "syncing"
              ? "Branch inventory will appear as GitHub branches are fetched."
              : "No branches found. Start a sync to load branches directly from GitHub."}
          </p>
        ) : (
          <div className="branch-list">
            <div className="branch-list-header">
              <span>Branch</span>
              <span>Latest commit</span>
              <span>History</span>
              <span>Activity</span>
            </div>
            {visibleBranches.map((branch) => (
              <button
                type="button"
                key={branch.name}
                className={`branch-row ${branch.name === selectedBranchName ? "branch-row--selected" : ""}`}
                onClick={() => {
                  setSelectedBranchName(branch.name);
                  setCommitPage(1);
                  setContributorPage(1);
                }}
                aria-pressed={branch.name === selectedBranchName}
              >
                <span className="branch-row-name">
                  <GitBranch size={15} />
                  <span>{branch.name}</span>
                  {branch.protected && (
                    <span className="branch-protected" title="Protected branch">
                      <ShieldCheck size={13} /> Protected
                    </span>
                  )}
                </span>
                <span className="branch-row-head">
                  <span>{shortSha(branch.headSha)} · {branch.headAuthorUsername || branch.headAuthorName || "Unknown author"}</span>
                  <small>{formatDate(branch.headCommittedAt)}</small>
                </span>
                <span className="branch-row-counts">
                  {Number(branch.commitCount || 0).toLocaleString()} commits · {Number(branch.contributorCount || 0).toLocaleString()} contributors
                </span>
                <span className="branch-row-counts">
                  {branch.eventStats?.total || 0} events · {branch.eventStats?.pullRequests || 0} PRs
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {selectedBranch && (
        <section className="branch-details glass">
          <div className="branch-section-header">
            <div>
              <h2><GitBranch size={18} /> {selectedBranch.name}</h2>
              <span>
                {selectedBranch.branchCreatedBy
                  ? `Creation observed from ${selectedBranch.branchCreatedBy} · ${formatDate(selectedBranch.branchCreatedAt)}`
                  : "Creation date and creator are not available for historical branches"}
              </span>
            </div>
            <span className={`branch-protection-badge ${selectedBranch.protected ? "is-protected" : ""}`}>
              <ShieldCheck size={14} />
              {selectedBranch.protected ? "Protected" : "Unprotected"}
            </span>
          </div>

          <div className="branch-head-commit">
            <div>
              <span>HEAD {shortSha(selectedBranch.headSha)}</span>
              <strong>{selectedBranch.headMessage || "Commit message unavailable"}</strong>
              <small>
                {selectedBranch.headAuthorUsername || selectedBranch.headAuthorName || "Unknown author"}
                {" · "}
                {formatDate(selectedBranch.headCommittedAt)}
              </small>
            </div>
            {selectedBranch.headSha && selectedRepository?.htmlUrl && (
              <a
                href={`${selectedRepository.htmlUrl}/tree/${selectedBranch.name.split("/").map(encodeURIComponent).join("/")}`}
                className="branch-head-link"
                target="_blank"
                rel="noreferrer"
                aria-label="Open branch on GitHub"
              >
                <ExternalLink size={15} />
              </a>
            )}
          </div>

          <div className="branch-local-activity">
            <span><strong>{selectedBranch.eventStats?.pushes || 0}</strong> pushes</span>
            <span><strong>{selectedBranch.eventStats?.pushedCommits || 0}</strong> pushed commits</span>
            <span><strong>{selectedBranch.eventStats?.pullRequests || 0}</strong> pull requests</span>
            <span><strong>{selectedBranch.eventStats?.mergedPullRequests || 0}</strong> merged</span>
            <span><strong>{selectedBranch.eventStats?.issues || 0}</strong> issues</span>
          </div>

          <div className="branch-contributors">
            <div className="branch-commit-header">
              <h3>Contributors</h3>
              <span>{Number(selectedBranch.contributorCount || 0).toLocaleString()} unique contributors</span>
            </div>
            {contributorsLoading ? (
              <p className="branch-empty">Loading contributors…</p>
            ) : contributors.length === 0 ? (
              <p className="branch-empty">No contributor identities were returned for this branch history.</p>
            ) : (
              <div className="branch-contributor-list">
                {contributors.map((contributor) => (
                  <article className="branch-contributor-row" key={contributor.id}>
                    {contributor.avatarUrl ? (
                      <img src={contributor.avatarUrl} alt="" />
                    ) : (
                      <span className="branch-contributor-avatar">
                        {(contributor.username || contributor.name || "?").charAt(0).toUpperCase()}
                      </span>
                    )}
                    <span className="branch-contributor-name">
                      <strong>{contributor.username || contributor.name || "Unknown contributor"}</strong>
                      {contributor.username && contributor.name && <small>{contributor.name}</small>}
                    </span>
                    <span className="branch-contributor-commits">
                      {contributor.commitCount.toLocaleString()} commits
                    </span>
                  </article>
                ))}
              </div>
            )}
            <div className="branch-commit-pagination">
              <span>Page {contributorPage} of {Math.max(contributorTotalPages, 1)}</span>
              <div>
                <button
                  type="button"
                  disabled={contributorPage <= 1 || contributorsLoading}
                  onClick={() => setContributorPage((current) => current - 1)}
                >
                  <ChevronLeft size={15} /> Previous
                </button>
                <button
                  type="button"
                  disabled={contributorPage >= contributorTotalPages || contributorsLoading}
                  onClick={() => setContributorPage((current) => current + 1)}
                >
                  Next <ChevronRight size={15} />
                </button>
              </div>
            </div>
          </div>

          <div className="branch-commit-header">
            <h3>Complete commit history</h3>
            <span>
              {Number(selectedBranch.commitCount || 0).toLocaleString()} commits
              {" · "}
              {Number(selectedBranch.contributorCount || 0).toLocaleString()} contributors
            </span>
          </div>
          {commitsLoading ? (
            <p className="branch-empty">Loading commits…</p>
          ) : commits.length === 0 ? (
            <p className="branch-empty">No commits are indexed for this branch yet.</p>
          ) : (
            <div className="branch-commit-list">
              {commits.map((commit) => (
                <article className="branch-commit-row" key={commit.sha}>
                  <div className="branch-commit-copy">
                    <strong>{commit.message?.split("\n")[0] || "Commit message unavailable"}</strong>
                    <span>
                      {commit.authorUsername || commit.authorName || "Unknown author"}
                      {" · "}
                      {formatDate(commit.committedAt)}
                      {" · "}
                      {shortSha(commit.sha)}
                    </span>
                    {commit.message?.includes("\n") && <p>{commit.message.split("\n").slice(1).join("\n").trim()}</p>}
                  </div>
                  {commit.url && (
                    <a href={commit.url} target="_blank" rel="noreferrer" aria-label={`Open commit ${shortSha(commit.sha)} on GitHub`}>
                      <ExternalLink size={14} />
                    </a>
                  )}
                </article>
              ))}
            </div>
          )}
          <div className="branch-commit-pagination">
            <span>Page {commitPage} of {Math.max(commitTotalPages, 1)}</span>
            <div>
              <button
                type="button"
                disabled={commitPage <= 1 || commitsLoading}
                onClick={() => setCommitPage((current) => current - 1)}
              >
                <ChevronLeft size={15} /> Previous
              </button>
              <button
                type="button"
                disabled={commitPage >= commitTotalPages || commitsLoading}
                onClick={() => setCommitPage((current) => current + 1)}
              >
                Next <ChevronRight size={15} />
              </button>
            </div>
          </div>
          <p className="branch-history-note">
            Commit history is read from GitHub. Event counts include webhook activity stored since monitoring began.
          </p>
        </section>
      )}
    </div>
  );
}

export default BranchAnalytics;
