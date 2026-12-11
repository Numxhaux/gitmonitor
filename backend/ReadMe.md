# GitHub Monitor

GitHub Monitor is a project to monitor the activities happening in a GitHub repository.

In this project, we use GitHub Webhooks to receive repository events automatically. When something happens in the repository, GitHub sends a POST request to our backend with the event details.

---

## Local setup and environment configuration

The backend and frontend are separate Node.js applications. Install dependencies
from each directory and keep the real environment files local:

```powershell
Set-Location backend
npm install
Copy-Item .env.example .env
```

Edit `backend/.env` with values for your machine. The example contains
placeholders only:

| Variable | Purpose |
| --- | --- |
| `PORT` | Backend HTTP port. The sample uses `5000`; the frontend API URL and local tunnel must use the same port. |
| `MONGODB_URI` | MongoDB connection string. The sample targets a local database; use a private database user and TLS for hosted MongoDB. |
| `JWT_SECRET_KEY` | High-entropy signing key for Monitor login tokens. Use a different secret for each environment. |
| `GITHUB_CLIENT_ID` | GitHub OAuth App client ID. |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App secret. Keep this on the backend only. |
| `GITHUB_CALLBACK_URL` | Exact OAuth callback registered in GitHub, normally `http://localhost:5000/api/auth/github/callback` locally. |
| `FRONTEND_URL` | Frontend origin used for OAuth redirects and backend CORS, without a trailing slash. Local default: `http://localhost:5173`. |
| `BACKEND_PUBLIC_URL` | Public backend origin, such as `https://api.example.com`. Used to configure each repository webhook at `<BACKEND_PUBLIC_URL>/api/webhooks/github`. |
| `GITHUB_WEBHOOK_SECRET` | Strong secret shared with GitHub webhook configuration. The backend verifies each `X-Hub-Signature-256` header before processing a delivery. |
| `NVIDIA_API_KEY` | Backend-only key for NVIDIA's hosted chat and embeddings API. Selected repository snippets and aggregate analytics, including private repositories, are sent to NVIDIA. |
| `NVIDIA_API_BASE_URL` | NVIDIA API base. Default: `https://integrate.api.nvidia.com/v1`. |
| `NVIDIA_CHAT_MODEL` | Chat model slug. Default: `nvidia/nemotron-3.5-lightning-30b-a3b`. |
| `NVIDIA_EMBEDDING_MODEL` | Embedding model slug (`input_type`: `passage` / `query`). Default: `nvidia/nv-embedqa-e5-v5`. |
| `PGVECTOR_DATABASE_URL` | Optional PostgreSQL + `pgvector` connection string (e.g., Neon). Enables HNSW + `tsvector` RRF hybrid RAG search and `user_memories`. |
| `PGVECTOR_EMBEDDING_DIM` | Vector dimension used for `pgvector` tables. Default: `1024`. |

For local GitHub OAuth, create a GitHub OAuth App and register the exact value
of `GITHUB_CALLBACK_URL`. For deployment, register the HTTPS callback URL for
that environment, for example
`https://api.example.com/api/auth/github/callback`.

The GitHub webhook delivery URL is:

```text
<BACKEND_PUBLIC_URL>/api/webhooks/github
```

Use the same strong webhook secret in GitHub and the backend environment. Do not put OAuth secrets, JWT
signing keys, database credentials, or webhook secrets in frontend variables:
Vite exposes variables prefixed with `VITE_` to browser code.

## Repository onboarding and live data

After creating a Monitor account and linking a GitHub account, use **Add
Repository** in the application. The backend lists repositories accessible to
that linked GitHub account. Selecting one creates or updates a repository
webhook subscribed to all GitHub event types, then stores the repository as
owned by the signed-in Monitor user. Existing active repositories can be
updated with **Enable all events** on their repository card. The public backend
URL must be reachable by GitHub over HTTPS outside local development.

The dashboard, repository list, event list, event details, and recent activity
are loaded from MongoDB-backed API endpoints. Pushes, pull requests, issues, and
other repository webhook deliveries are stored with their contributor and
branch metadata where available. The AI page analyzes repository files and
stored webhook/commit activity for repositories connected to the Monitor user.

Authenticated API routes:

| Method and path | Purpose |
| --- | --- |
| `GET /api/repositories` | List repositories connected to the Monitor user, with event counts. |
| `GET /api/repositories/available` | List repositories available to the linked GitHub account. |
| `POST /api/repositories` | Connect a repository and configure its webhook. |
| `POST /api/repositories/:id/webhook` | Update a connected repository webhook to receive all event types. |
| `GET /api/repositories/:id/branches` | Read the repository's synced branch inventory and repository-wide branch analytics. |
| `GET /api/repositories/:id/branches/sync` | Read background branch-sync progress. |
| `POST /api/repositories/:id/branches/sync` | Start a background sync of all branches and complete commit history. |
| `GET /api/repositories/:id/branch-commits?branch=<name>` | Read paginated commit history for a branch. |
| `GET /api/repositories/:id/branch-contributors?branch=<name>` | Read paginated contributor totals for a branch. |
| `PATCH /api/repositories/:id/pause` | Pause monitoring while keeping the GitHub webhook configured. |
| `DELETE /api/repositories/:id/webhook` | Delete the GitHub webhook and pause event collection. |
| `DELETE /api/repositories/:id` | Legacy alias to delete the webhook and pause event collection. |
| `GET /api/events` | List owned repository events with type, branch, actor, search, date, and pagination filters. |
| `GET /api/events/filters` | List available event types, branches, and contributors for filtering. |
| `GET /api/events/:id` | Load an event and its persisted commit details. |
| `GET /api/events/dashboard` | Return dashboard totals, weekly activity, and recent events. |
| `GET /api/ai/repositories` | List repositories connected to the signed-in Monitor user from MongoDB. |
| `POST /api/ai/chat` | Analyze repository file context and stored activity for an owned repository (non-streaming). |
| `POST /api/ai/chat/stream` | Stream dual-mode AI chat and repository RAG responses via Server-Sent Events (`text/event-stream`). |
| `GET /api/ai/sessions` | List saved chat sessions for the signed-in user (`POST`, `GET /:sessionId`, and `DELETE /:sessionId` also supported). |
| `POST /api/ai/sessions/:sessionId/messages/:messageId/feedback` | Record thumbs-up/down feedback and optional correction reports (`user_memories` / MongoDB) to guide future responses. |

## Repository activity analysis

The AI page uses a dual-mode assistant (general chat vs. repository RAG +
statistics) backed by PostgreSQL **`pgvector`** (HNSW cosine + `tsvector` GIN
hybrid search with Reciprocal Rank Fusion) and a **MongoDB** fallback. During
indexing, it reads the selected repository's default-branch tree using the
signed-in user's GitHub OAuth access token, **indexes all `README*` and
Markdown docs in full** (`.md`, `.mdx`, `.rst`, up to 500 KB using
structure-aware chunking), and indexes up to 120 prioritized manifest, test,
and source code files (`<= 80 KB`) alongside dynamic MongoDB activity chunks
(recent events, commits, and branches). It skips generated, dependency,
fixture, lock, and `.env`/credential files, redacts common secret formats
before persistence, and packs top reranked chunks within a 4,200-token context
budget. It also reads MongoDB webhook/commit analytics: recent activity covers
the last 30 UTC calendar days, while historical branch analytics use the stored
branch inventory and deduplicated branch commits. Contributor rankings are based
on unique stored branch commits. Full contributor history requires a completed
branch sync. Answers cite the repository paths and line ranges used as context
when applicable.

The user's question, selected repository file snippets, and aggregate statistics
are sent to NVIDIA's hosted chat and embeddings APIs for both public and private
repositories. This is disclosed in the AI page; do not enable this integration
for repositories whose content must not leave your environment. Set
`NVIDIA_API_KEY`, `NVIDIA_API_BASE_URL`, `NVIDIA_CHAT_MODEL`, and
`NVIDIA_EMBEDDING_MODEL` (plus optional `PGVECTOR_DATABASE_URL` and
`PGVECTOR_EMBEDDING_DIM`) in `backend/.env`; keep the API key backend-only. The
default chat model is `nvidia/nemotron-3.5-lightning-30b-a3b` and the default
embedding model is `nvidia/nv-embedqa-e5-v5`. Trial availability, model access,
and rate limits depend on the NVIDIA account; check the current catalog terms
and quota rather than assuming unlimited free usage. The repository must be
connected to the signed-in Monitor user to run RAG queries and provide
analytics.

User thumbs-up confirmations and thumbs-down correction reports are stored in
MongoDB and `pgvector` (`user_memories`) to guide future answers. Never place
the NVIDIA key or database credentials in frontend configuration.

Webhook deliveries are signature-verified and associated only with a
repository already connected to the Monitor user. GitHub senders are stored as
actors, not treated as Monitor account owners. Redelivered webhook events are
deduplicated by GitHub's delivery ID.

Branch analytics sync paginates GitHub's branch and commit APIs. Large
repositories can take time or encounter GitHub API rate limits; the sync status
endpoint reports progress and any failure. The original creator and creation
date of an existing branch are not available from GitHub's current branch API.
Those fields are recorded only for branch-creation webhooks received after
monitoring is enabled.

Start the backend:

```powershell
npm run dev
```

In another terminal, configure and start the frontend:

```powershell
Set-Location frontend
npm install
Copy-Item .env.example .env
npm run dev
```

`frontend/.env` should set `VITE_API_BASE_URL` to the backend API base, including
`/api` and omit a trailing slash (local example:
`http://localhost:5000/api`). For production, set it to
the public HTTPS API base URL, such as `https://api.example.com/api`, and set
the backend's `FRONTEND_URL` to the deployed frontend origin. Configure
`BACKEND_PUBLIC_URL` as the deployed backend origin. Use separate credentials
and URLs for development, staging, and production.

Never commit `.env` files. Commit only the placeholder `.env.example` files;
production secrets should be injected using the deployment platform's secret
manager.

---

## Project Overview

Instead of continuously checking GitHub for changes, we use Webhooks.

```text
GitHub Repository
       |
       | Event happens
       v
GitHub Webhook
       |
       | HTTP POST
       v
GitHub Monitor API
       |
       v
Event Processing
       |
       v
MongoDB
       |
       v
Authenticated REST API
       |
       v
React Dashboard
```

> **Note:** Webhooks are used to get repository events automatically. When an event happens in GitHub, GitHub sends the webhook request to our backend.

---

## Initial Plan

The first thing I want to do is receive the webhook body from GitHub, find which event it is, and then normalize the required data.

The initial flow is:

```text
GitHub
   |
   | POST Webhook
   v
Webhook Route
   |
   v
Webhook Controller
   |
   v
processWebhook()
   |
   v
Event Dispatcher
   |
   +-------> Push Handler
   |
   +-------> Pull Request Handler
   |
   +-------> Review Handler
   |
   +-------> Issue Handler
   |
   +-------> CI/CD Handler
   |
   v
Normalized Event
   |
   v
Service / Model
   |
   v
MongoDB
```

---

## GitHub Webhook

GitHub sends the webhook to our backend using a POST request.

The Express application receives the request through the webhook route.

We can get the event type from the request header:

```javascript
req.headers["x-github-event"]
```

We can get the webhook body using:

```javascript
req.body
```

For example:

```javascript
const createwebhook = (req, res) => {
    const event = req.headers["x-github-event"];
    const payload = req.body;

    console.log("Event:", event);
    console.log("Payload:", payload);

    res.status(200).json({
        message: "Webhook received"
    });
};
```

---

## Webhook Payload

For example, a GitHub `push` event contains data like:

```json
{
    "ref": "refs/heads/testbranch",
    "before": "...",
    "after": "...",
    "repository": {},
    "pusher": {},
    "commits": [],
    "head_commit": {}
}
```

The payload contains a lot of information. We don't need to use everything from the payload.

We will take the important details and convert them into our own format.

### Important Push Payload Fields

| Field | What it contains |
| :--- | :--- |
| `ref` | The branch or reference where the push happened |
| `before` | Commit SHA before the push |
| `after` | Commit SHA after the push |
| `repository` | Repository details like ID, name and owner |
| `pusher` | Details about the person who pushed |
| `commits` | All commits included in the push |
| `head_commit` | Details about the latest commit |
| `compare` | URL to compare the changes |
| `forced` | Tells whether the push was forced |
| `created` | Tells whether a branch or tag was created |
| `deleted` | Tells whether a branch or tag was deleted |

---

## Event Processing

After receiving the webhook, the controller will pass the event to `processWebhook()`.

`processWebhook()` will send the event to the correct handler using the event dispatcher.

```text
Controller
    |
    v
processWebhook()
    |
    v
Event Dispatcher
    |
    +---- push ------------> Push Handler
    |
    +---- pull_request ----> Pull Request Handler
    |
    +---- review ----------> Review Handler
    |
    +---- issues ----------> Issue Handler
    |
    +---- other events ----> Generic Event Handler
```

This keeps the controller simple instead of putting all event processing code inside it.

---

## Event Types

Connected repository webhooks subscribe to all GitHub event types. Pushes,
pull requests, and issues use specialized handlers; other repository events
are stored by the generic handler, including their actor and available branch
metadata. Ping deliveries are ignored because they only validate webhook setup.

---

## Payload Normalization

Different GitHub events have different payload structures.

For example:

```text
push
 |
 +-- repository
 +-- ref
 +-- commits
 +-- pusher
```

while a pull request event looks more like:

```text
pull_request
 |
 +-- repository
 +-- action
 +-- pull_request
 +-- sender
```

Because of this, each handler will take the useful information from the GitHub payload and convert it into a format that our application can use.

For example, a normalized push event could look like:

```javascript
{
    type: "push",

    repository: {
        id: 123,
        name: "username/repository"
    },

    actor: {
        username: "developer"
    },

    branch: "main",

    timestamp: "2026-08-23T10:30:00Z",

    data: {
        commitCount: 2,
        commits: []
    }
}
```

This normalized data can then be passed to the service or model layer.

---

## Backend Architecture

```mermaid
flowchart TD

subgraph API["API Layer"]
    A[GitHub] -->|POST Webhook| B[Webhook Route]
    B --> C[Webhook Controller]
end

subgraph PROCESSING["Processing Layer"]
    C --> D[processWebhook]
    D --> E{Event Dispatcher}

    E -->|push| F[Push Handler]
    E -->|pull_request| G[Pull Request Handler]
    E -->|pull_request_review| H[Review Handler]
    E -->|issues| I[Issue Handler]
    E -->|workflow_run| J[CI/CD Handler]
end

subgraph DATA["Data Layer"]
    F --> K[Service / Model]
    G --> K
    H --> K
    I --> K
    J --> K
    K --> L[(MongoDB)]
end
```

---

## MongoDB

After processing and normalizing the event, the useful data will be stored in MongoDB.

I don't want to store the whole GitHub payload and use it everywhere. Instead, I want to store the data that GitHub Monitor actually needs.

For example:

```text
Event
 |
 +-- Type
 +-- Repository
 +-- Actor
 +-- Timestamp
 +-- Branch
 +-- Commit Information
 +-- Pull Request Information
 +-- Issue Information
 +-- CI/CD Information
```

This data can later be used for the activity page and analytics.

---

## REST API

The frontend will get the stored information through REST APIs.

Some planned APIs are:

```text
GET /api/repositories
GET /api/repositories/:id
GET /api/events
GET /api/events/:id
GET /api/repositories/:id/activity
GET /api/repositories/:id/analytics
```

These APIs will be used to get repository activity, old events, and analytics.

---

## Monitoring Dashboard

The frontend will show the activities happening in the repository.

For example:

```text
Repository Overview
----------------------------

Commits              128
Pull Requests         34
Open Issues           12
CI Success Rate       91%
Deployments             8
```

It can also show an activity timeline:

```text
Recent Activity
----------------------------

10:42  Push
       2 commits pushed to main

10:35  Pull Request
       PR #42 merged

10:21  Review
       PR #43 approved

09:58  Issue
       Issue #18 opened

09:40  CI/CD
       Build succeeded
```

---

## Repository Analytics

After collecting enough events, the project can show some repository statistics.

Some possible metrics are:

- Total commits
- Commit activity
- Pull Requests
- Pull Request merge rate
- Open issues
- Closed issues
- Contributor activity
- CI success rate
- CI failure rate
- Workflow duration
- Deployment status
- Repository activity trends

The idea is to convert the raw GitHub events into useful information about the repository.

---

## Real-Time Updates

One of the planned features is to update the dashboard without refreshing the page.

Without WebSocket, the frontend would need to request the backend again to check whether something new happened.

With WebSocket, the backend can directly send the new event to the connected frontend.

```text
GitHub
   |
   v
Webhook
   |
   v
Event Processing
   |
   +----------------> MongoDB
   |
   +----------------> WebSocket
                          |
                          v
                    React Dashboard
```

For example:

```text
GitHub Push
     |
     v
Webhook
     |
     v
Event Processing
     |
     v
MongoDB
     |
     v
WebSocket
     |
     v
React
     |
     v
Dashboard updates instantly
```

This means the user does not need to refresh the page to see a new repository activity.

---

## Planned Real-Time Architecture

```mermaid
flowchart TD

A[GitHub] -->|Webhook POST| B[Webhook Controller]

B --> C[Event Processing]

C --> D[Event Handler]

D --> E[(MongoDB)]

D --> F[WebSocket / Socket.IO]

F --> G[React Client]

G --> H[Real-Time Dashboard]
```

WebSocket can be used for:

- New commits
- Pull Request updates
- Review activity
- Issue activity
- CI/CD status changes
- Deployment status changes

---

## Webhook Security

The webhook controller verifies GitHub's SHA-256 signature over the original
request body before dispatching an event. Configure `GITHUB_WEBHOOK_SECRET`
both in the backend environment and in the GitHub webhook. Delivery IDs are
used to make retries idempotent.

```text
GitHub
   |
   | Signed Webhook
   v
Webhook Endpoint
   |
   v
Signature Verification
   |
   +---- Invalid ----> Reject
   |
   +---- Valid ------> Event Processing
```

This will make sure random clients cannot simply send fake GitHub events to the webhook endpoint.

---

## Technology Stack

### Backend

- Node.js
- Express.js
- MongoDB
- Mongoose

### Frontend

- React

### Communication

- REST API
- GitHub Webhooks
- WebSocket / Socket.IO

### Development

- ngrok
- GitHub

---

<!-- ## Planned Backend Structure

```text
backend/
|
+-- src/
|   |
|   +-- routes/
|   |   +-- webhook.routes.js
|   |
|   +-- controllers/
|   |   +-- webhook.controller.js
|   |
|   +-- services/
|   |   +-- webhook.service.js
|   |
|   +-- handlers/
|   |   +-- push.handler.js
|   |   +-- pullRequest.handler.js
|   |   +-- review.handler.js
|   |   +-- issue.handler.js
|   |   +-- workflowRun.handler.js
|   |
|   +-- utils/
|   |   +-- eventDispatcher.js
|   |
|   +-- models/
|   |   +-- event.model.js
|   |
|   +-- config/
|       +-- database.js
|
+-- server.js
```

--- -->

<!-- ## Development Roadmap

### Phase 1 — Webhook Foundation

- [x] Express server
- [x] MongoDB connection
- [x] GitHub Webhook endpoint
- [x] Receive webhook requests
- [x] Detect GitHub event type
- [x] Receive `push` events
- [x] Inspect webhook payload

### Phase 2 — Event Processing

- [ ] Create `processWebhook()`
- [ ] Create event dispatcher
- [ ] Create push handler
- [ ] Normalize push events
- [ ] Add Pull Request handler
- [ ] Add Pull Request Review handler
- [ ] Add Issue handler
- [ ] Add CI/CD handler

### Phase 3 — Persistence

- [ ] Design MongoDB schema
- [ ] Store normalized events
- [ ] Repository queries
- [ ] Activity queries
- [ ] Analytics queries

### Phase 4 — REST API

- [ ] Repository API
- [ ] Activity API
- [ ] Event filtering
- [ ] Analytics API

### Phase 5 — Frontend

- [ ] Repository dashboard
- [ ] Activity timeline
- [ ] Event filtering
- [ ] Repository analytics
- [ ] CI/CD monitoring
- [ ] Charts and visualizations

### Phase 6 — Real-Time Monitoring

- [ ] WebSocket / Socket.IO server
- [ ] Client connection management
- [ ] Event broadcasting
- [ ] Real-time activity updates
- [ ] Live CI/CD status
- [ ] Real-time dashboard updates

### Phase 7 — Production Improvements

- [ ] GitHub webhook signature verification
- [ ] Request validation
- [ ] Error handling
- [ ] Logging
- [ ] Rate limiting
- [ ] Deployment
- [ ] Environment configuration

--- -->

<!-- ## Current Status

**Current Phase: Phase 1 — Webhook Foundation**

Currently implemented:

- GitHub Webhook integration
- Express webhook endpoint
- ngrok local development
- GitHub event detection
- `push` event reception
- Webhook payload inspection

### Current Next Step

```text
Push Event
    |
    v
processWebhook()
    |
    v
Event Dispatcher
    |
    v
Push Handler
    |
    v
Normalize Payload
    |
    v
MongoDB
```

--- -->

## Project Purpose

I am building GitHub Monitor as a showcase project to learn and demonstrate:

- Webhook integration
- Event-driven backend
- REST APIs
- Event dispatching
- Payload normalization
- MongoDB
- Service-layer architecture
- GitHub integration
- CI/CD monitoring
- Real-time communication
- WebSocket
- Data analytics
- Frontend and backend integration

---

## Project Status

This project is currently under development.

The plan may change as I build more features and learn from the implementation.
