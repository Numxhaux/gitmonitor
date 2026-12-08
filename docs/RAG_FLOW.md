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
    T["GitHub Tree API + File Content"] --> F["All README/MD Docs (<=500KB) + <=120 Code Files (<=80KB)"]
    F --> R["Secret Redaction (keys, tokens, .env patterns)"]
    R --> C["Structure-Aware Chunking (chunkText)"]

    M["MongoDB Event, Commit, BranchCommit, Branch"] --> AC["buildActivityRagChunks"]

    C --> SHA["Incremental SHA Diff + ragIndexVersion Check"]
    SHA --> EMB["NVIDIA /embeddings (passage) + Fallback"]
    AC --> EMB
    EMB --> DB{"PGVECTOR_DATABASE_URL?"}
    DB -- set --> PG[("PostgreSQL pgvector: rag_chunks")]
    DB -- unset --> MONGO[("MongoDB RagChunk Collection")]
```

### Key Indexing Stages (`backend/src/services/rag.service.js`, `pgvector.service.js`)
1. **File Selection & Security Filtering (`selectFilesForIndexing`, `isEligibleFile`)**:
   - **Always includes all `README*` and Markdown doc files** (`.md`, `.mdx`, `.rst`, up to `500 KB`), regardless of repository size, then prioritizes manifests (`package.json`, `pyproject.toml`, `cargo.toml`, `go.mod`) -> `.txt` docs -> tests -> source files (up to `MAX_INDEXED_FILES = 120` non-doc files, `<= 80 KB`).
   - Excludes: binaries, oversized code files (`> 80 KB`), lockfiles, `.env*`, `.npmrc`, `credentials*`, `node_modules`, `dist`, `build`, `coverage`, `fixtures`.
   - Redacts private keys, API tokens (`ghp_`, `github_pat_`, `sk-`, `AIza`), and `SECRET=...` assignments before persistence (`redactFileContent`).
   - Handles empty/newly forked repositories (`409` on GitHub Trees API) gracefully as an empty tree.
2. **Structure-Aware Chunking (`chunkText`)**:
   - Splits files into line-tracked chunks (`CHUNK_SIZE = 1200`, `CHUNK_OVERLAP = 200`): up to `MAX_DOC_CHUNKS_PER_FILE = 200` chunks for `README*`/Markdown docs and `MAX_CHUNKS_PER_FILE = 16` for code files.
   - Prefers breaking cleanly before Markdown headings (`#`, `##`, `###`) and code boundaries (`export`, `function`, `class`, `def`, `func`, `router.`, `test(`) without dragging trailing lines across clean boundaries.
3. **Incremental Git Blob SHA Diffing & Version Upgrade (`indexRepositoryForRag`)**:
   - Compares each file's `file.sha` against stored file SHAs in `pgvector` (`getFileShasByRepo`) or MongoDB `RagChunk`.
   - Tracks `ragIndexVersion` (`CURRENT_RAG_INDEX_VERSION = 2`) on `Repository` so repos indexed under earlier chunk limits automatically upgrade on next retrieval.
   - Only fetches and embeds **new or modified** files, deletes removed paths, and reuses unchanged file chunks.
4. **Dynamic MongoDB Activity Chunks (`buildActivityRagChunks`)**:
   - Formats the latest `Event` records (including PR/issue `bodySnippet`), deduplicated `Commit` + `BranchCommit` messages with changed files (`+added`, `~modified`, `-removed`), and `Branch` summaries into searchable chunks (`mongodb/recent-events`, `mongodb/recent-commits`, `mongodb/branches`).
   - When `pgvector` is active, `shouldRefreshPgActivityChunks` checks whether newer MongoDB `Event`/`Commit` records exist before re-embedding activity chunks.
5. **Background Job Queue & Migration (`rag-queue.service.js`, `migrate-rag-to-pgvector.js`)**:
   - `enqueueRepositoryRagIndex` deduplicates concurrent jobs per repository and runs automatically after `push`, `pull_request`, `issues`, generic webhooks, and branch sync completion.
   - Run `npm run migrate:pgvector` in `backend/` to migrate existing MongoDB `RagChunk` documents and `"up"` feedback memories into PostgreSQL `pgvector` (supports `--prune-mongo`).

---

## 3. Retrieval, Query Rewriting, Reranking & Feedback Training

```mermaid
flowchart TD
    Q["User Question + History"] --> RW["rewriteSearchQuery"]
    RW --> QE["Embed Query via NVIDIA /embeddings (query)"]
    QE --> S1{"Vector Backend?"}
    S1 -- "PGVECTOR_DATABASE_URL" --> PG["pgvector Hybrid: HNSW Cosine + tsvector GIN OR + RRF (Top 24)"]
    S1 -- "MONGODB_VECTOR_SEARCH_ENABLED" --> AVS["MongoDB Atlas $vectorSearch (Top 24)"]
    S1 -- "Fallback" --> HYB["In-Process Hybrid: 0.65 Cosine + 0.35 BM25/Path (Top 24)"]
    PG --> S2["Stage 2: rerankChunks + README/Doc Boost"]
    AVS --> S2
    HYB --> S2
    S2 --> PACK["Pack Top 8 Chunks within 4,200 Token Budget"]
    QE --> MEM["user_memories + Recent Feedback Reports"]
```

1. **Query Rewriting (`rewriteSearchQuery`)**:
   - Short or pronoun-heavy follow-ups (e.g., *"How does it verify that?"*) are rewritten into standalone queries using recent conversation turns (via NVIDIA API, with offline token augmentation fallback).
2. **Stage 1 — Candidate Retrieval**:
   - **`pgvector` Mode (when `PGVECTOR_DATABASE_URL` is set):** Runs parallel HNSW cosine search (`embedding <=> query`) and PostgreSQL `tsvector` GIN `OR` search (`buildOrTsQuery`), fusing both lists via **Reciprocal Rank Fusion** (`fuseHybridRanks`, `RRF_K = 60`).
   - **MongoDB Mode:** Uses Atlas `$vectorSearch` when `MONGODB_VECTOR_SEARCH_ENABLED=true`, or in-process hybrid scoring (`0.65 * cosineSimilarity + 0.35 * normalizedBM25AndPathScore`).
3. **Stage 2 — Reranking & Token Budgeting (`rerankChunks`)**:
   - Optionally calls NVIDIA NIM reranker when `NVIDIA_RERANK_URL` is configured.
   - Applies multi-signal local reranking (exact phrase boost, unique query-token coverage, activity-vs-code alignment, and `README*`/Markdown doc boosting on explanatory/auth/architecture questions).
   - Packs up to `TOP_K_CHUNKS = 8` chunks within `MAX_RAG_CONTEXT_TOKENS = 4200` (`estimateTokens`).
4. **Feedback Training & Grounding Guardrails**:
   - Retrieves matching `user_memories` from `pgvector` plus recent MongoDB feedback confirmations (`"up"`) and user correction reports (`"down"` with `feedbackReason` / `feedbackReport`) via `getRecentFeedbackTrainingMemories`.
   - Passes `userFeedbackTraining` (`verified_correct` + `user_correction`) into the prompt so future answers follow verified examples and avoid repeating reported mistakes.
   - If a non-stats question has no matching repository/README context, responds cleanly with `"Not sufficient knowledge from your repository to answer this."` instead of exposing provider failure messages.

---

## 4. Statistical Analytics, Grounded Generation & Streaming

### Statistical Analytics (`getRepositoryAnalyticsSnapshot`)
Computed in parallel across MongoDB collections:
- **Last 30 UTC days**: `eventCount`, `eventCountsByType`, `eventsByDay`, `commitCount`, `pushReportedCommitCount`, `commitsByDay`, `commitCountsByWeekday`, `commitCountsByUtcHour`, `peakCommitWeekday`, `peakCommitUtcHour`.
- **All-time & Branch History**: `allTimeEventCount`, `allTimeEventBreakdown`, `allTimeMergedPullRequestCount`, `allTimeClosedIssueCount`, `branchCount`, `historicalBranchCommitCount`, `topBranches`, `topContributors`, `historicalPeakCommitWeekday`, `historicalPeakCommitUtcHour`.
- Top-contributor ranking questions (`isTopContributorQuestion`) are answered deterministically from stored unique branch commit counts.

### Streaming, Persistence & Citations
- **SSE Streaming (`POST /api/ai/chat/stream`)**: Emits `status` events (e.g., `"Searching repository RAG index..."`), token `delta` events via `streamNvidiaCompletion`, and a final `done` payload containing `mode`, `analytics`, `sources`, `ragStats`, `sessionId`, and `messageId`.
- **Persistence & Telemetry**: Saves messages (including `feedback`, `feedbackReason`, and `feedbackReport`) to `ChatSession` and logs latency, retrieval time, chunk counts, token estimates, and feedback to `AiTelemetry`.
- **Frontend Rendering (`AI.jsx`, `ChatMessage.jsx`)**:
  - Displays a shining, project-aware thinking indicator (`ShiningThinkingStatus`) cycling stage-appropriate phrases while waiting for retrieval/generation.
  - Renders Markdown + GFM tables + `<br>` line breaks safely (`react-markdown`, `remark-gfm`, `rehype-raw`, `rehype-sanitize`) with Dark & Light theme support.
  - Displays clickable `RAG Sources` chips with inline snippet previews, direct GitHub line-range links (`htmlUrl/blob/<defaultBranch>/<path>#L<start>-L<end>`), one-click copy, and thumbs-up / inline thumbs-down report forms.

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
