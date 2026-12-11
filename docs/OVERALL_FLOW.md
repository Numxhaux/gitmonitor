# GitHub Monitor — Overall System Flow

GitHub Monitor is a full-stack platform for tracking GitHub repository activity in real time, analyzing branch and contributor history, and querying codebases and activity via a dual-mode AI Chat & RAG assistant.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
    U[User Browser] -->|HTTPS| P[Reverse Proxy / Nginx]
    P -->|Static SPA| FE[React + Vite Frontend]
    P -->|/api/*| BE[Express 5 REST & SSE API]

    GH[GitHub] -->|OAuth + REST API| BE
    GH -->|POST Webhooks + HMAC-SHA256| BE

    BE -->|Mongoose| DB[(MongoDB)]
    BE -->|Chat, Embeddings, Rerank| NV[NVIDIA Hosted API]
```

### Core Components
- **Frontend (`frontend/`)**: React 19 + Vite SPA (`react-router-dom`, Axios, GSAP, `react-markdown`, `remark-gfm`, `rehype-raw`, `rehype-sanitize`).
- **Backend (`backend/`)**: Node.js + Express 5 (`server.js` -> `app.js`), Mongoose ODM, JWT auth, GitHub OAuth & REST client (`github.service.js`), webhook handlers, background branch & RAG sync workers, and NVIDIA AI integration.
- **Database (MongoDB)**: Collections `users`, `githubactors`, `repositories`, `events`, `commits`, `branches`, `branchcommits`, `ragchunks`, `chatsessions`, `aitelemetries`.

---

## 2. End-to-End Flows

### A. User Authentication & GitHub OAuth Linking

```mermaid
sequenceDiagram
    participant B as Browser
    participant API as Express Auth API
    participant GH as GitHub OAuth
    participant DB as MongoDB

    B->>API: POST /api/auth/register or /login
    API->>DB: Save / verify User (bcrypt)
    API-->>B: JWT (7d expiry)

    B->>API: GET /api/auth/github/start (Bearer JWT)
    API-->>B: Set github_oauth cookie + GitHub OAuth URL (scope: read:user user:email repo)
    B->>GH: User authorizes GitHub App
    GH->>API: GET /api/auth/github/callback?code=...&state=...
    API->>GH: Exchange code for githubAccessToken + user profile/email
    API->>DB: Save githubId, githubUsername, githubAccessToken on User
    API-->>B: Redirect to FRONTEND_URL/dashboard
```

**Identity Separation Rule (`backend/src/models/model.md`):**
- **Monitor User (`User`)**: Owns connected repositories (`Repository.userId`) and holds the `githubAccessToken` (excluded from default Mongoose queries).
- **GitHub Actor (`GitHubActor`)**: Represents external GitHub senders from webhook payloads; never granted Monitor account privileges or repository ownership.

---

### B. Repository Onboarding & Access Modes

1. **Listing Available Repositories (`GET /api/repositories/available`)**
   - Uses the user's `githubAccessToken` to paginate `GET /user/repos` (`affiliation=owner,collaborator,organization_member`), filtering out already-connected `githubId`s and tagging `fork` and `canAdmin` flags.
2. **Connecting a Repository (`POST /api/repositories`)**
   - Accepts either `githubId` (from dropdown) or `fullName` (`owner/repo` or GitHub URL, useful for private forks or repos not listed by `/user/repos`).
   - Ensures the repository is not already owned by another Monitor user (`409` if taken).
   - Attempts to configure a wildcard `["*"]` GitHub webhook at `<BACKEND_PUBLIC_URL>/api/webhooks/github` signed with `GITHUB_WEBHOOK_SECRET`.
   - **Read-Only Fallback:** If webhook creation fails due to missing admin rights (`403`/`404`, common on forked or collaborator repos) or unconfigured `BACKEND_PUBLIC_URL` (`503`), the repository still connects in **read-only mode** (`monitoringEnabled: false`) with RAG and branch analytics enabled.
3. **Updating, Pausing, or Deleting**
   - `POST /api/repositories/:id/webhook`: Enables `["*"]` webhook monitoring.
   - `PATCH /api/repositories/:id/pause`: Deactivates webhook on GitHub and sets `monitoringEnabled: false`.
   - `DELETE /api/repositories/:id/webhook`: Deletes the GitHub webhook while keeping the repository record.
   - `DELETE /api/repositories/:id`: Deletes the GitHub webhook (if present), removes the `Repository` document, deletes associated `Event`, `Commit`, `Branch`, `BranchCommit`, and `RagChunk` records, and unlinks `ChatSession.repositoryId`.

---

### C. Real-Time GitHub Webhook Pipeline

```mermaid
flowchart TD
    A["GitHub POST /api/webhooks/github"] --> B{"Headers x-github-event & x-github-delivery present?"}
    B -- No --> B1["400 Bad Request"]
    B -- Yes --> C{"HMAC-SHA256 x-hub-signature-256 valid?"}
    C -- No --> C1["401 Unauthorized"]
    C -- Yes --> D{"Event == ping?"}
    D -- Yes --> D1["200 Ignored"]
    D -- No --> E["eventdispatcher.service.dispatch"]

    E -->|push| F["push.Handler.js"]
    E -->|pull_request| G["pull.Handler.js"]
    E -->|issues| H["issue.Handler.js"]
    E -->|all other events| I["generic.Handler.js"]

    F --> J["Upsert Event by deliveryId + BulkWrite Commit by eventId+sha"]
    G --> K["Upsert Event by deliveryId + bodySnippet"]
    H --> K
    I --> K

    J --> L["enqueueRepositoryRagIndex with changed/removed paths"]
    K --> L
```

- **Signature Verification**: `webhook.controller.js` computes HMAC-SHA256 over the raw request buffer (`req.rawBody`) and compares with `crypto.timingSafeEqual`.
- **Idempotency**: Events upsert by GitHub's unique `deliveryId`; push commits upsert by `(eventId, sha)` before marking the event `processed`.
- **Ownership Guard**: Unmonitored repositories are logged and ignored—webhooks never create repositories.

---

### D. Branch & Commit History Sync

1. Triggered via `POST /api/repositories/:id/branches/sync` (`repositories.controller.js`).
2. Runs asynchronously in the background (`branchAnalytics.service.js`), tracking progress on `Repository` (`branchSyncStatus`, `branchSyncBranchCount`, `branchSyncBranchesProcessed`, `branchSyncCommitCount`) polled by `GET /api/repositories/:id/branches/sync`.
3. Paginates GitHub's `/branches` and `/commits` endpoints, deduplicating commits per `(repositoryId, branchName, sha)` in `BranchCommit` and computing per-branch webhook stats + creator metadata in `Branch`.
4. Enqueues a background RAG index refresh upon completion (`enqueueRepositoryRagIndex`).

---

### E. Dashboard, Events & AI Assistant

- **Dashboard (`/dashboard`)**: Aggregates 7-day activity, total events, pushes, PRs, issues, and recent events via `GET /api/events/dashboard`.
- **Events (`/events`)**: Filterable/searchable paginated log (`GET /api/events`, `GET /api/events/filters`, `GET /api/events/:id`) showing commit diffs and changed files. Use **From**/**To** for inclusive local calendar days (either date may be left open), or choose a rolling quick range. **Clear dates** leaves other filters intact.
- **Branches (`/branches`)**: Branch inventory, sync controls, and paginated per-branch commits and contributor rankings.
- **AI Chat & RAG (`/ai`)**: Dual-mode streaming assistant handling general OpenAI-style conversation and grounded repository RAG + statistical analysis (detailed in [RAG_FLOW.md](file:///e:/gitmonitor/docs/RAG_FLOW.md)).

---

## 3. Open-Source CI/CD & Release Flow

```mermaid
flowchart LR
    F["Contributor Forks Repo & Creates Branch (fix/... or feat/...)"] --> PR["Opens Pull Request -> main"]
    PR --> CI1["CI: Secret & .env Hygiene Check"]
    CI1 --> CI2["CI: Backend npm ci + npm test"]
    CI1 --> CI3["CI: Frontend npm ci + lint + build"]
    CI2 --> GATE["Required Check: CI Passed"]
    CI3 --> GATE
    GATE --> MRG["Maintainer Reviews & Merges to main"]
    MRG --> CD["CD (.github/workflows/cd.yml): Package frontend-dist & Trigger Deploy Hooks"]
```

- **Fork PR Safety (`ci.yml`):** Runs with `permissions: contents: read` and zero access to repository deployment secrets.
- **Post-Merge CD (`cd.yml`):** Runs on `push` to `main`, uploads the verified `frontend/dist` artifact, and triggers optional `RENDER_DEPLOY_HOOK_URL` / `VERCEL_DEPLOY_HOOK_URL` webhooks.
