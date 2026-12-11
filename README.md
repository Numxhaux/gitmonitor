# GitHub Monitor

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI Verification](https://github.com/ragul023/gitmonitor/actions/workflows/ci.yml/badge.svg)](https://github.com/ragul023/gitmonitor/actions/workflows/ci.yml)
[![Contributors](https://img.shields.io/github/contributors/ragul023/gitmonitor?color=brightgreen)](CONTRIBUTORS.md)

A full-stack GitHub repository activity monitor, branch/contributor analytics platform, and dual-mode **AI Chat + Repository RAG** assistant.

---

## Screenshots

| AI Chat & Repository RAG | Dashboard Overview |
| :---: | :---: |
| ![AI Chat and Repository RAG](docs/screenshots/ai-assistant.jpg) | ![Dashboard Overview](docs/screenshots/dashboard.png) |

| Real-Time Webhook Events | Branch Analytics |
| :---: | :---: |
| ![Webhook Events Log](docs/screenshots/events.png) | ![Branch Analytics](docs/screenshots/branches.png) |

---

## Key Features

- **GitHub OAuth & Repository Onboarding:** Connect owned, collaborator, or forked private repositories (automatic wildcard `*` webhook setup when admin rights exist, or read-only mode for RAG & branch analytics when webhook permissions are unavailable).
- **Real-Time Webhook Processing & Sleep Recovery:** Verifies `X-Hub-Signature-256` (HMAC-SHA256), deduplicates deliveries by `deliveryId`, normalizes `push`, `pull_request`, `issues`, and all other GitHub event types into MongoDB, and automatically recovers missed/timed-out GitHub webhook deliveries on wake-up (`POST /api/repositories/:id/webhooks/recover`).
- **Branch & Contributor Analytics:** Background sync paginates all branches and historical commits to compute per-branch and repository-wide contributor rankings and commit timing trends.
- **Dual-Mode AI Chat & Hybrid RAG (`pgvector` + MongoDB):**
  - **General Chat Mode:** Normal OpenAI-style multi-turn conversation via NVIDIA API without touching repository data.
  - **Repo/GitHub RAG + Stats Mode:** Agentic tool-calling and hybrid search (PostgreSQL `pgvector` HNSW + `tsvector` RRF fusion, or MongoDB fallback) indexing **all `README*` and Markdown docs in full**, source code chunks, and live MongoDB commits, PRs, issues, and branches—paired with 30-day & all-time statistics.
  - **Feedback-Trained Assistant:** Thumbs-up confirmations (`verified_correct`) and thumbs-down correction reports (`user_correction`) are stored in MongoDB and `pgvector` (`user_memories`) to guide future responses.
  - **Production UX:** Live SSE token streaming, shining project-aware thinking status indicator, persistent chat sessions, clickable source previews with GitHub line links, Markdown + GFM tables, one-click copy, **Dark & Light theme switching**, telemetry, and per-user rate limiting.

---

## Project Structure

```text
gitmonitor/
├── .github/
│   ├── workflows/            # GitHub Actions CI verification (PRs) & CD release/deploy (main)
│   ├── ISSUE_TEMPLATE/       # Bug report & feature request templates
│   └── PULL_REQUEST_TEMPLATE.md
├── backend/
│   ├── scripts/              # MongoDB -> pgvector migration script
│   ├── src/                  # Express 5 REST + SSE API, Mongoose models, webhooks, RAG engine
│   └── test/                 # Node.js built-in test runner unit & RAG evaluation tests
├── frontend/                 # React 19 + Vite SPA (Dark & Light themes)
├── docs/
│   ├── screenshots/          # Application UI screenshots used in README
│   ├── OVERALL_FLOW.md       # System architecture, end-to-end flows & CI/CD pipeline
│   ├── RAG_FLOW.md           # Dual-mode routing, indexing, retrieval & feedback training
│   ├── API_DOCUMENTATION.md  # Complete REST & SSE API reference
│   └── FUTURE_PLAN.md        # Product & technical roadmap
├── scripts/                  # Utility scripts
├── CONTRIBUTING.md           # Fork -> branch -> PR -> CI/CD contributor guide
├── CONTRIBUTORS.md           # Maintainers & community contributors
└── LICENSE                   # MIT License
```

---

## Prerequisites

- **Node.js 22+** and **npm**
- **MongoDB** (local MongoDB or MongoDB Atlas)
- **PostgreSQL + `pgvector`** *(optional, recommended — e.g., [Neon](https://neon.tech) free tier)* for HNSW + `tsvector` RRF hybrid search and `user_memories`
- **GitHub OAuth App** (`Client ID` and `Client Secret` from *GitHub → Settings → Developer settings → OAuth Apps*)
- **NVIDIA API Key** (`NVIDIA_API_KEY` from NVIDIA NIM / `integrate.api.nvidia.com`)

---

## Local Development Setup

### 1. Create a GitHub OAuth App
In **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**:
- **Homepage URL:** `http://localhost:5173`
- **Authorization callback URL:** `http://localhost:5000/api/auth/github/callback`

### 2. Configure & Start the Backend
```powershell
cd backend
npm install
cp .env.example .env
```

Edit `backend/.env`:
```env
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/gitmonitor
JWT_SECRET_KEY=<64-char-random-hex>

GITHUB_CLIENT_ID=<your-github-oauth-client-id>
GITHUB_CLIENT_SECRET=<your-github-oauth-client-secret>
GITHUB_CALLBACK_URL=http://localhost:5000/api/auth/github/callback

FRONTEND_URL=http://localhost:5173
BACKEND_PUBLIC_URL=https://<your-ngrok-or-public-https-url>
GITHUB_WEBHOOK_SECRET=<strong-random-webhook-secret>

NVIDIA_API_KEY=<your-nvidia-api-key>
NVIDIA_API_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_CHAT_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
NVIDIA_EMBEDDING_MODEL=nvidia/nv-embedqa-e5-v5
```

> **Local Webhooks Note:** GitHub requires a public HTTPS URL to deliver webhooks. Run `npm run webhost` (uses `ngrok http 5000`) and set `BACKEND_PUBLIC_URL` to the HTTPS tunnel URL. If `BACKEND_PUBLIC_URL` is not set, repositories still connect in read-only mode for RAG & branch analytics.

Start the backend:
```powershell
npm run dev
```

### 3. Configure & Start the Frontend
In a second terminal:
```powershell
cd frontend
npm install
cp .env.example .env
```

Verify `frontend/.env`:
```env
VITE_API_BASE_URL=http://localhost:5000/api
```

Start the frontend:
```powershell
npm run dev
```
Open **`http://localhost:5173`**.

---

## Optional Environment Variables (`backend/.env`)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `NVIDIA_RERANK_URL` | *(unset)* | Optional NVIDIA NIM reranking endpoint for Stage 2 RAG reranking. |
| `NVIDIA_RERANK_MODEL` | `nvidia/nv-rerankqa-mistral-4b-v3` | Reranker model identifier. |
| `NVIDIA_TOOLS_ENABLED` | `true` | Enables LLM tool-calling routing between general chat and RAG. |
| `MONGODB_VECTOR_SEARCH_ENABLED` | `false` | Set `true` on MongoDB Atlas to query `$vectorSearch` on `ragchunks`. |
| `MONGODB_VECTOR_INDEX_NAME` | `rag_vector_index` | Atlas Vector Search index name. |
| `PGVECTOR_DATABASE_URL` | *(unset)* | Optional PostgreSQL + `pgvector` URL (e.g., Neon). Enables HNSW + full-text RRF hybrid RAG and per-user memory. |
| `PGVECTOR_EMBEDDING_DIM` | `1024` | Vector dimension for `pgvector` tables (`1024` for `nvidia/nv-embedqa-e5-v5`). |

### Migrating Existing MongoDB RAG Data to `pgvector`

After setting `PGVECTOR_DATABASE_URL` in `backend/.env`:
```powershell
cd backend
npm run migrate:pgvector
```
*(Pass `-- --prune-mongo` once verified if you want to strip stored `embedding` arrays from MongoDB `RagChunk` documents.)*

---

## Testing & Verification

Run backend unit & RAG evaluation tests:
```bash
cd backend
npm test
```

Run frontend linter and production build:
```bash
cd frontend
npm run lint
npm run build
```

---

## Open-Source CI/CD Workflow

1. Contributors **fork** this repository, create a dedicated branch (`fix/...` or `feat/...`), and open a **Pull Request** to `main`.
2. **CI (`.github/workflows/ci.yml`)** automatically verifies secret hygiene, backend unit/RAG tests (`npm test`), frontend ESLint (`npm run lint`), and Vite production build (`npm run build`) via the **`CI Passed`** gate.
3. Once CI passes, the maintainer reviews and merges into `main`.
4. **Contributor Sync (`.github/workflows/contributors.yml`)** automatically adds the merged PR author to [CONTRIBUTORS.md](CONTRIBUTORS.md).
5. **CD (`.github/workflows/cd.yml`)** automatically packages the production `frontend-dist` artifact and triggers optional `RENDER_DEPLOY_HOOK_URL` / `VERCEL_DEPLOY_HOOK_URL` deployment hooks.

See [CONTRIBUTING.md](CONTRIBUTING.md) for fork setup and branch protection details.

---

## Further Documentation

- [Overall System Flow](docs/OVERALL_FLOW.md)
- [RAG & Dual-Mode AI Chat Flow](docs/RAG_FLOW.md)
- [REST & SSE API Documentation](docs/API_DOCUMENTATION.md)
- [Future Plan & Roadmap](docs/FUTURE_PLAN.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Contributors](CONTRIBUTORS.md)

---

## Contributors

Thanks to everyone who has contributed to **GitHub Monitor** — see [CONTRIBUTORS.md](CONTRIBUTORS.md) for full details.

<!-- CONTRIBUTORS:START -->
| Avatar | GitHub | Role | Focus |
| :---: | :--- | :--- | :--- |
| <a href="https://github.com/ragul023"><img src="https://github.com/ragul023.png?size=80" width="40" height="40" alt="@ragul023" /></a> | [@ragul023](https://github.com/ragul023) | Creator & Maintainer | Full-stack architecture, GitHub OAuth & webhooks, branch analytics, hybrid RAG (`pgvector`), and AI chat UI |
| <a href="https://github.com/lb1192176991-lab"><img src="https://github.com/lb1192176991-lab.png?size=80" width="40" height="40" alt="@lb1192176991-lab" /></a> | [@lb1192176991-lab](https://github.com/lb1192176991-lab) | Contributor | PR #9: Export Chat as Markdown button in AI Assistant; PR #10: Vitest + React Testing Library setup |
| <a href="https://github.com/thevidhipandey"><img src="https://avatars.githubusercontent.com/u/281605404?v=4&s=80" width="40" height="40" alt="@thevidhipandey" /></a> | [@thevidhipandey](https://github.com/thevidhipandey) | Contributor | PR #15: docs: update backend/ReadMe.md for pgvector RAG, env vars, and AI routes |
| <a href="https://github.com/Numxhaux"><img src="https://avatars.githubusercontent.com/u/116252429?v=4&s=80" width="40" height="40" alt="@Numxhaux" /></a> | [@Numxhaux](https://github.com/Numxhaux) | Contributor | PR #48: fix(ui): make event and repository dialogs keyboard accessible |
<!-- CONTRIBUTORS:END -->

---

## License

This project is open source under the [MIT License](LICENSE).
