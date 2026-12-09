# GitHub Monitor — API Documentation

- **Base URL:** `http://localhost:5000/api` *(or `https://<your-domain>/api` in production)*
- **Authentication:** Protected endpoints require `Authorization: Bearer <jwt_token>` in request headers (verified by `auth.middleware.js`).
- **Content-Type:** `application/json` (except `POST /api/ai/chat/stream` response, which is `text/event-stream`).

---

## Common Error Responses

| Status | Meaning |
| :--- | :--- |
| `400` | Invalid ID format, missing required parameter, or invalid input range. |
| `401` | Missing/invalid JWT token or invalid GitHub webhook signature. |
| `403` | GitHub denied permission for the requested repository action. |
| `404` | Resource not found or not owned by the signed-in Monitor user. |
| `409` | Conflict (e.g., repository linked to another Monitor user, GitHub token missing/expired, or incomplete repository metadata). |
| `429` | Rate limit reached (GitHub, NVIDIA, or per-user AI rate limiter; includes `Retry-After` header for AI limits). |
| `502` | Upstream GitHub or NVIDIA API failure. |
| `503` | Required server configuration missing (`GITHUB_WEBHOOK_SECRET`, `BACKEND_PUBLIC_URL`) or MongoDB unavailable. |

---

## 1. Health Check

### `GET /`
Root health check (no `/api` prefix).

**Response `200`:**
```json
{ "message": "App is Running" }
```

### `GET /api/health`
Lightweight API health endpoint for uptime monitors and Render health checks.

**Response `200`:**
```json
{ "ok": true, "status": "healthy", "uptimeSeconds": 120 }
```

---

## 2. Authentication & GitHub OAuth (`/api/auth`)

### `POST /api/auth/register`
Create a Monitor account.

**Body:**
```json
{
  "username": "ragul023",
  "email": "user@example.com",
  "password": "strongpassword"
}
```
**Response `201`:**
```json
{
  "message": "User Created Successfully",
  "token": "<jwt>",
  "user": { "id": "...", "username": "ragul023", "email": "user@example.com" }
}
```

### `POST /api/auth/login`
Authenticate an existing Monitor account.

**Body:** `{ "email": "user@example.com", "password": "strongpassword" }`  
**Response `200`:** `{ "message": "Login successful", "token": "<jwt>", "user": { "id", "username", "email", "avatarUrl" } }`

### `GET /api/auth/me` *(Auth required)*
Return the currently authenticated Monitor user and linked GitHub profile metadata.

**Response `200`:**
```json
{
  "user": {
    "id": "...",
    "username": "ragul023",
    "email": "user@example.com",
    "githubId": 123456,
    "githubUsername": "ragul023",
    "avatarUrl": "https://...",
    "profileUrl": "https://github.com/ragul023"
  }
}
```

### `GET /api/auth/github/start` *(Auth required)*
Starts GitHub OAuth flow (`read:user user:email repo`), sets `github_oauth` HTTP-only cookie, and returns the GitHub authorization redirect URL.

**Response `200`:** `{ "url": "https://github.com/login/oauth/authorize?..." }`

### `GET /api/auth/github/callback`
GitHub OAuth callback (`?code=...&state=...`). Exchanges code for token, links GitHub account to the Monitor user, and redirects to `FRONTEND_URL/dashboard` (or `/connect-github?error=...`).

---

## 3. GitHub Webhooks (`/api/webhooks`)

### `POST /api/webhooks/github`
Receives GitHub repository webhook deliveries.

**Required Headers:**
- `x-github-event`: GitHub event name (`push`, `pull_request`, `issues`, `ping`, etc.)
- `x-github-delivery`: Unique delivery UUID
- `x-hub-signature-256`: `sha256=<hmac_hex>` computed with `GITHUB_WEBHOOK_SECRET` over raw body

**Responses:**
- `200`: `{ "message": "Webhook processed" }` or `{ "message": "Webhook received but ignored" }` (`ping` or unmonitored repo)
- `400`: Missing event header, delivery ID, or body
- `401`: Invalid `x-hub-signature-256`

---

## 4. Repositories & Branch Analytics (`/api/repositories`)

All routes require `Authorization: Bearer <jwt_token>`.

### `GET /api/repositories`
List repositories connected by the signed-in user with event counts and `lastActivity`.

**Response `200`:**
```json
{
  "repositories": [
    {
      "id": "...",
      "githubId": 12345,
      "name": "gitmonitor",
      "fullName": "ragul023/gitmonitor",
      "owner": "ragul023",
      "defaultBranch": "main",
      "visibility": "private",
      "private": true,
      "language": "JavaScript",
      "description": "...",
      "htmlUrl": "https://github.com/ragul023/gitmonitor",
      "stargazersCount": 0,
      "forksCount": 0,
      "webhookEvents": ["*"],
      "webhookConfigured": true,
      "webhookActive": true,
      "monitoringEnabled": true,
      "eventCount": 42,
      "lastActivity": "2026-12-08T10:00:00.000Z"
    }
  ]
}
```

### `GET /api/repositories/available`
List GitHub repositories accessible to the user's linked GitHub account that are not yet connected. Includes `fork` and `canAdmin` flags.

### `POST /api/repositories`
Connect a repository by `githubId` or `fullName` (`"owner/repo"` or GitHub URL). Automatically configures a wildcard `["*"]` webhook when admin permissions and `BACKEND_PUBLIC_URL` are present, or connects in read-only mode (RAG + branch analytics) when webhook creation returns `403`/`404`/`503`.

**Body (provide one):**
```json
{ "githubId": 12345 }
```
or
```json
{ "fullName": "owner/forked-private-repo" }
```
**Response `201` (new) / `200` (updated):** `{ "repository": { ... }, "warning": "..." }` (`warning` included only in read-only fallback)

### `POST /api/repositories/:id/webhook`
Create or update the GitHub webhook for a connected repository to subscribe to `["*"]`.

### `POST /api/repositories/:id/webhooks/recover`
Inspect recent GitHub webhook deliveries (last 7 days) for an active monitored repository and directly ingest any missed or unstored events (`push`, `issues`, `pull_request`, etc.) into MongoDB.

**Response `200`:**
```json
{ "checked": 12, "missed": 2, "recovered": 2, "redelivered": 0, "skipped": false }
```

### `POST /api/repositories/webhooks/recover-all`
Recover missed webhook deliveries across all active monitored repositories for the signed-in user.

**Response `200`:**
```json
{ "repositoriesChecked": 2, "recovered": 3, "redelivered": 0, "authExpired": false }
```

### `PATCH /api/repositories/:id/pause`
Deactivate the GitHub webhook and pause monitoring (`monitoringEnabled: false`).

### `DELETE /api/repositories/:id/webhook`
Delete the webhook on GitHub and clear webhook fields while keeping the repository record.

### `DELETE /api/repositories/:id`
Delete the GitHub webhook (if configured), remove the repository from MongoDB, delete all associated `Event`, `Commit`, `Branch`, `BranchCommit`, and `RagChunk` records (plus `rag_chunks` rows in `pgvector` when `PGVECTOR_DATABASE_URL` is configured), and unlink `ChatSession` references.

**Response `200`:**
```json
{ "message": "Repository deleted", "deletedRepositoryId": "..." }
```

### `GET /api/repositories/:id/branches`
Return synced `branches`, `sync` status object, and repository-wide branch `analytics` (`branchCount`, `uniqueCommitCount`, `uniqueContributorCount`, `totalEvents`, `pushes`, `pullRequests`, `mergedPullRequests`, `issues`).

### `GET /api/repositories/:id/branches/sync`
Return current background branch-sync progress (`status`: `never | syncing | completed | failed`, `branchCount`, `branchesProcessed`, `commitsProcessed`, `error`).

### `POST /api/repositories/:id/branches/sync`
Start background branch & commit history sync (`202 Accepted` with `{ "sync": { ... } }`). Automatically triggers a RAG index refresh on completion.

### `GET /api/repositories/:id/branch-commits?branch=<name>&page=1&limit=25`
Return paginated commits (`limit` 1–100) for the given branch.

### `GET /api/repositories/:id/branch-contributors?branch=<name>&page=1&limit=25`
Return paginated contributor commit counts for the given branch.

---

## 5. Events & Dashboard (`/api/events`)

All routes require `Authorization: Bearer <jwt_token>`.

### `GET /api/events/dashboard?repositoryId=<optional>`
Return summary counts (`totalEvents`, `pushes`, `pullRequests`, `issues`), 7-day UTC `weeklyActivity`, and the 6 most recent events (`recentActivity`).

### `GET /api/events/filters?repositoryId=<optional>`
Return distinct `branches`, `eventTypes`, and actor `users` across owned repositories.

### `GET /api/events`
Paginated, filterable event list.

**Query Parameters:**
- `repositoryId` (optional)
- `type` (`all` or event type e.g. `push`, `pull_request`, `issue`/`issues`)
- `branch` (`all` or branch name; matches `branch` or `baseBranch`)
- `actor` (`all` or GitHub username)
- `search` (matches title, branch, baseBranch, actor username, or repository fullName)
- `from`, `to` (ISO date strings)
- `page` (default `1`), `limit` (default `25`, max `100`)

**Response `200`:** `{ "events": [...], "page": 1, "limit": 25, "total": 100, "totalPages": 4 }`

### `GET /api/events/:id`
Return full event details along with associated `commits` and deduplicated `changedFiles`. Pull request events include `pullRequestAuthor` and `bodySnippet` (the PR description, which may explain the linked issue or purpose).

---

## 6. AI Chat, RAG, Sessions & Telemetry (`/api/ai`)

All routes require `Authorization: Bearer <jwt_token>`.  
**Rate limits:** `30` requests / 60s for `/chat` & `/chat/stream`; `10` requests / 60s for `/repositories/:id/index`.

### `GET /api/ai/repositories`
List monitored repositories available for AI analysis (`repositoryId`, `fullName`, `private`, `branchSyncStatus`, plus optional `defaultBranch`, `htmlUrl`, `ragIndexedAt`, `ragChunkCount`, `ragSyncStatus`).

### `GET /api/ai/repositories/:id/index`
Return RAG indexing status (`repositoryId`, `ragIndexedAt`, `ragChunkCount`, `ragTreeSha`, `ragSyncStatus`, `ragSyncError`).

### `POST /api/ai/repositories/:id/index`
Trigger RAG indexing for a repository (incremental SHA diff by default).

**Body (optional):** `{ "force": true, "forceFull": false }`  
**Response `200`:**
```json
{
  "repositoryId": "...",
  "chunkCount": 172,
  "fileChunkCount": 160,
  "activityChunkCount": 12,
  "updatedFilesCount": 3,
  "reusedFiles": false,
  "usedEmbeddings": true,
  "ragTreeSha": "...",
  "ragIndexedAt": "2026-12-08T10:00:00.000Z"
}
```

### `POST /api/ai/chat`
Non-streaming dual-mode chat endpoint.

**Body:**
```json
{
  "message": "Summarize webhook activity over the last 30 days.",
  "repositoryId": "optional-repo-id",
  "sessionId": "optional-session-id",
  "history": [
    { "role": "user", "content": "Hi" },
    { "role": "assistant", "content": "Hello!", "mode": "general" }
  ]
}
```
**Response `200`:**
```json
{
  "mode": "rag",
  "answer": "...",
  "analytics": { "eventCount": 12, "allTimeEventCount": 40, "...": "..." },
  "sources": [
    {
      "sourceType": "file",
      "path": "README.md",
      "startLine": 1,
      "endLine": 45,
      "score": 0.87,
      "snippet": "..."
    }
  ],
  "ragStats": {
    "indexedChunkCount": 172,
    "usedEmbeddings": true,
    "usedReranker": false,
    "rewrittenQuery": null
  },
  "analysisMode": "nvidia",
  "sessionId": "...",
  "messageId": "..."
}
```
*(In `mode: "general"`, `analytics` is `null` and `sources` is `[]`.)*

### `POST /api/ai/chat/stream`
Server-Sent Events (`text/event-stream`) streaming version of `POST /api/ai/chat`. Accepts the same JSON body.

**SSE Events Emitted:**
- `event: status` -> `{ "status": "Searching repository RAG index..." }`
- `event: delta` -> `{ "delta": "token text..." }`
- `event: done` -> Full final JSON payload (same shape as `POST /api/ai/chat`)
- `event: error` -> `{ "message": "...", "statusCode": 500 }`

### `GET /api/ai/sessions`
List up to 30 most recent saved chat sessions for the signed-in user (`sessionId`, `title`, `repositoryId`, `lastMessageAt`, `messageCount`).

### `POST /api/ai/sessions`
Create a new chat session (`{ "repositoryId"?: "...", "title"?: "..." }`). Returns `201`.

### `GET /api/ai/sessions/:sessionId`
Load a saved chat session with all persisted `messages` (including `mode`, `analytics`, `sources`, `ragStats`, `feedback`, `feedbackReason`, and `feedbackReport`).

### `DELETE /api/ai/sessions/:sessionId`
Delete a saved chat session.

### `POST /api/ai/sessions/:sessionId/messages/:messageId/feedback`
Record user feedback on an assistant message and save it as a training signal (`feedback_up` or `feedback_correction`) in MongoDB and `pgvector` `user_memories` when enabled.

**Body:**
```json
{ "feedback": "up" }
```
or for reporting an issue / correction:
```json
{
  "feedback": "down",
  "reason": "Missed README / code",
  "report": "Should explain both JWT login and GitHub OAuth callback."
}
```
- `reason` (optional string, max `120` chars)
- `report` (optional string, max `600` chars)

**Response `200`:**
```json
{
  "messageId": "...",
  "feedback": "down",
  "feedbackReason": "Missed README / code",
  "feedbackReport": "Should explain both JWT login and GitHub OAuth callback.",
  "trained": true
}
```

### `GET /api/ai/telemetry`
Return aggregated AI usage metrics for the signed-in user:
```json
{
  "telemetry": {
    "totalQueries": 14,
    "ragQueries": 9,
    "generalQueries": 5,
    "avgDurationMs": 1240,
    "avgRetrievalMs": 85,
    "positiveFeedback": 4,
    "negativeFeedback": 0
  }
}
```
