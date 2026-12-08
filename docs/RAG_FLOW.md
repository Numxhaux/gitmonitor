# GitHub Monitor — RAG & Dual-Mode AI Chat Flow

GitHub Monitor combines a **normal conversational AI assistant** (OpenAI-style multi-turn chat) with a **Repository RAG + Statistical Analytics pipeline**. General questions bypass repository retrieval completely; repository and GitHub questions trigger hybrid RAG search and MongoDB statistical aggregations.

---

## 1. Request Routing & Dual-Mode Decision Flow

```mermaid
flowchart TD
    Q["User sends message + history + optional repositoryId"] --> RL["Per-user Sliding-Window Rate Limiter"]
    RL --> IC["classifyChatIntent (chat-intent.service.js)"]

    IC -->|No repositoryId & general| GEN["chatGeneralAssistant (General Mode)"]
    IC -->|No repositoryId & repo/GitHub| ASK["Prompt user to select a repository"]

    IC -->|repositoryId & general| TC["runAgenticToolChat (LLM Tool Calling)"]
    TC -->|No tool calls| GEN
    TC -->|Calls RAG/Stats/Activity tools| RAG_SYN["Synthesize grounded answer + stats"]

    IC -->|repositoryId & explicit repo/GitHub| RET["retrieveRagContext + getRepositoryAnalyticsSnapshot"]
    RET --> AN["analyzeRepositoryActivity"]

    GEN --> SSE["Stream SSE deltas -> Persist ChatSession & AiTelemetry"]
    RAG_SYN --> SSE
    AN --> SSE
```

### How Routing Works
1. **Deterministic Intent Check (`backend/src/services/chat-intent.service.js`)**:
   - Checks `REPO_OR_GITHUB_PATTERNS` (mentions of `repo`, `github`, `commit`, `branch`, `pull request`, `issue`, `webhook`, `contributor`, `readme`, file paths like `app.js`, or follow-ups to a prior `rag` turn).
   - Explicit repo/GitHub questions go straight to **RAG + Statistics** so they are never skipped.
2. **Agentic Tool-Calling Router (`runAgenticToolChat` in `activity-analysis.service.js`)**:
   - When a repository is selected and a question looks general (not matched by regex), the LLM is given OpenAI-compatible `tools`:
     - `search_repository_rag({ query })`: Searches indexed code, docs, commits, events, and branches.
     - `get_repository_statistics()`: Computes 30-day & all-time MongoDB analytics.
     - `get_recent_activity_details({ type, limit })`: Reads recent webhook events, push commits, and branches.
   - **Normal chat** (e.g., *"Hi"*, *"What is Docker?"*) triggers zero tools (`mode: "general"`, `analytics: null`, `sources: []`).
   - **Implicit repo questions** (e.g., *"Why might login fail here?"*) invoke tools and transition into `mode: "rag"` with sources and analytics attached.
   - If the configured model rejects `tools` (`400`/`404`/`422`), execution falls back transparently to `chatGeneralAssistant`.

---

## 2. Indexing Pipeline (Offline & Real-Time Freshness)

```mermaid
flowchart LR
    T["GitHub Tree API + File Content"] --> F["Filter Eligible Text Files (<=120 files, <=80KB)"]
    F --> R["Secret Redaction (keys, tokens, .env patterns)"]
    R --> C["Structure-Aware Chunking (chunkText)"]

    M["MongoDB Event, Commit, BranchCommit, Branch"] --> AC["buildActivityRagChunks"]

    C --> SHA["Incremental SHA Diff vs stored RagChunk"]
    SHA --> EMB["NVIDIA /embeddings (passage) + Fallback"]
    AC --> EMB
    EMB --> DB[("RagChunk Collection")]
```

### Key Indexing Stages (`backend/src/services/rag.service.js`)
1. **File Selection & Security Filtering (`selectFilesForIndexing`, `isEligibleFile`)**:
   - Prioritizes: `README*` -> manifests (`package.json`, `pyproject.toml`, `cargo.toml`, `go.mod`) -> docs (`.md`, `.rst`, `.txt`) -> tests -> source files (up to `MAX_INDEXED_FILES = 120`).
   - Excludes: binaries, files `> 80 KB`, lockfiles, `.env*`, `.npmrc`, `credentials*`, `node_modules`, `dist`, `build`, `coverage`, `fixtures`.
   - Redacts private keys, API tokens (`ghp_`, `github_pat_`, `sk-`, `AIza`), and `SECRET=...` assignments before persistence (`redactFileContent`).
   - Handles empty/newly forked repositories (`409` on GitHub Trees API) gracefully as an empty tree.
2. **Structure-Aware Chunking (`chunkText`)**:
   - Splits files into line-tracked chunks (`CHUNK_SIZE = 1200`, `CHUNK_OVERLAP = 200`, `MAX_CHUNKS_PER_FILE = 16`).
   - Prefers breaking cleanly before Markdown headings (`#`, `##`, `###`) and code boundaries (`export`, `function`, `class`, `def`, `func`, `router.`, `test(`) without dragging trailing lines across clean boundaries.
3. **Incremental Git Blob SHA Diffing (`indexRepositoryForRag`)**:
   - Compares each file's `file.sha` against stored `RagChunk` documents for that repository.
   - Only fetches and embeds **new or modified** files, deletes removed paths, and reuses unchanged file chunks.
4. **Dynamic MongoDB Activity Chunks (`buildActivityRagChunks`)**:
   - Formats the latest `Event` records (including PR/issue `bodySnippet`), deduplicated `Commit` + `BranchCommit` messages with changed files (`+added`, `~modified`, `-removed`), and `Branch` summaries into searchable chunks (`mongodb/recent-events`, `mongodb/recent-commits`, `mongodb/branches`).
5. **Background Job Queue (`rag-queue.service.js`)**:
   - `enqueueRepositoryRagIndex` deduplicates concurrent jobs per repository and runs automatically after:
     - `push.Handler.js` (passes `added`, `modified`, `removed` file hints)
     - `pull.Handler.js`, `issue.Handler.js`, `generic.Handler.js`
     - Branch sync completion in `repositories.controller.js`

---

## 3. Retrieval, Query Rewriting & Two-Stage Reranking

```mermaid
flowchart TD
    Q["User Question + History"] --> RW["rewriteSearchQuery"]
    RW --> QE["Embed Query via NVIDIA /embeddings (query)"]
    QE --> S1{"MONGODB_VECTOR_SEARCH_ENABLED?"}
    S1 -- true --> AVS["MongoDB Atlas $vectorSearch (Top 24)"]
    S1 -- false --> HYB["Hybrid Scoring: 0.65 Cosine + 0.35 BM25/Path (Top 24)"]
    AVS --> S2["Stage 2: rerankChunks"]
    HYB --> S2
    S2 --> PACK["Pack Top 8 Chunks within 4,200 Token Budget"]
```

1. **Query Rewriting (`rewriteSearchQuery`)**:
   - Short or pronoun-heavy follow-ups (e.g., *"How does it verify that?"*) are rewritten into standalone queries using recent conversation turns (via NVIDIA API, with offline token augmentation fallback).
2. **Stage 1 — Candidate Retrieval**:
   - Refreshes live MongoDB activity chunks so newly arrived webhook events are immediately searchable.
   - Retrieves top `CANDIDATE_K = 24` candidates using either MongoDB Atlas `$vectorSearch` (if enabled) or in-process hybrid scoring (`0.65 * cosineSimilarity + 0.35 * normalizedBM25AndPathScore`).
3. **Stage 2 — Reranking & Token Budgeting (`rerankChunks`)**:
   - Optionally calls NVIDIA NIM reranker when `NVIDIA_RERANK_URL` is configured.
   - Applies multi-signal local reranking (exact phrase boost, unique query-token coverage, and activity-vs-code `sourceType` alignment).
   - Packs up to `TOP_K_CHUNKS = 8` chunks within `MAX_RAG_CONTEXT_TOKENS = 4200` (`estimateTokens`).

---

## 4. Statistical Analytics, Grounded Generation & Streaming

### Statistical Analytics (`getRepositoryAnalyticsSnapshot`)
Computed in parallel across MongoDB collections:
- **Last 30 UTC days**: `eventCount`, `eventCountsByType`, `eventsByDay`, `commitCount`, `pushReportedCommitCount`, `commitsByDay`, `commitCountsByWeekday`, `commitCountsByUtcHour`, `peakCommitWeekday`, `peakCommitUtcHour`.
- **All-time & Branch History**: `allTimeEventCount`, `allTimeEventBreakdown`, `allTimeMergedPullRequestCount`, `allTimeClosedIssueCount`, `branchCount`, `historicalBranchCommitCount`, `topBranches`, `topContributors`, `historicalPeakCommitWeekday`, `historicalPeakCommitUtcHour`.
- Top-contributor ranking questions (`isTopContributorQuestion`) are answered deterministically from stored unique branch commit counts.

### Streaming, Persistence & Citations
- **SSE Streaming (`POST /api/ai/chat/stream`)**: Emits `status` events (e.g., `"Searching repository RAG index..."`), token `delta` events via `streamNvidiaCompletion`, and a final `done` payload containing `mode`, `analytics`, `sources`, `ragStats`, `sessionId`, and `messageId`.
- **Persistence & Telemetry**: Saves messages to `ChatSession` and logs latency, retrieval time, chunk counts, token estimates, and user thumbs up/down feedback to `AiTelemetry`.
- **Frontend Rendering (`AI.jsx`, `ChatMessage.jsx`)**:
  - Renders Markdown + GFM tables + `<br>` line breaks safely (`react-markdown`, `remark-gfm`, `rehype-raw`, `rehype-sanitize`).
  - Displays clickable `RAG Sources` chips with inline snippet previews and direct GitHub line-range links (`htmlUrl/blob/<defaultBranch>/<path>#L<start>-L<end>`).

---

## 5. Configuration Reference (`backend/.env`)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `NVIDIA_API_KEY` | — | API key for NVIDIA chat, embeddings, and optional reranking. |
| `NVIDIA_API_BASE_URL` | `https://integrate.api.nvidia.com/v1` | OpenAI-compatible NVIDIA base URL. |
| `NVIDIA_CHAT_MODEL` | `nvidia/nemotron-3.5-lightning-30b-a3b` | Chat completion & tool-calling model. |
| `NVIDIA_EMBEDDING_MODEL` | `nvidia/nv-embedqa-e5-v5` | Embedding model (`input_type`: `passage` / `query`). |
| `NVIDIA_RERANK_URL` | *(unset)* | Optional NVIDIA NIM rerank endpoint URL. |
| `NVIDIA_RERANK_MODEL` | `nvidia/nv-rerankqa-mistral-4b-v3` | Optional rerank model identifier. |
| `NVIDIA_TOOLS_ENABLED` | `true` | Set `false` to disable agentic tool-calling routing. |
| `MONGODB_VECTOR_SEARCH_ENABLED` | `false` | Set `true` to use MongoDB Atlas `$vectorSearch` for Stage 1. |
| `MONGODB_VECTOR_INDEX_NAME` | `rag_vector_index` | Atlas Vector Search index name on `ragchunks`. |
| `PGVECTOR_DATABASE_URL` | *(unset)* | Optional PostgreSQL + `pgvector` connection string for HNSW + `tsvector` RRF search and `user_memories`. |
| `PGVECTOR_EMBEDDING_DIM` | `1024` | Embedding dimension used for `pgvector` schema creation. |
