# GitHub Monitor

A full-stack GitHub repository activity monitor, branch/contributor analytics platform, and dual-mode **AI Chat + Repository RAG** assistant.

---

## Key Features

- **GitHub OAuth & Repository Onboarding:** Connect owned, collaborator, or forked private repositories (automatic wildcard `*` webhook setup when admin rights exist, or read-only mode for RAG & branch analytics when webhook permissions are unavailable).
- **Real-Time Webhook Processing:** Verifies `X-Hub-Signature-256` (HMAC-SHA256), deduplicates deliveries by `deliveryId`, and normalizes `push`, `pull_request`, `issues`, and all other GitHub event types into MongoDB.
- **Branch & Contributor Analytics:** Background sync paginates all branches and historical commits to compute per-branch and repository-wide contributor rankings and commit timing trends.
- **Dual-Mode AI Chat & Hybrid RAG:**
  - **General Chat Mode:** Normal OpenAI-style multi-turn conversation via NVIDIA API without touching repository data.
  - **Repo/GitHub RAG + Stats Mode:** Agentic tool-calling and hybrid search (vector embeddings + BM25/path scoring + reranking) over structure-aware code/doc chunks and live MongoDB commits, PRs, issues, and branches, paired with 30-day & all-time statistics.
  - **Production UX:** Live SSE token streaming, persistent chat sessions, clickable source previews with GitHub line links, Markdown + GFM table rendering, thumbs up/down feedback, telemetry, and per-user rate limiting.

---

## Project Structure

```text
gitmonitor/
├── backend/              # Express 5 REST + SSE API, Mongoose models, webhooks, RAG engine
├── frontend/             # React 19 + Vite SPA + Nginx production config
├── docs/
│   ├── OVERALL_FLOW.md       # System architecture & end-to-end data flows
│   ├── RAG_FLOW.md           # Dual-mode routing, indexing, retrieval & reranking pipeline
│   └── API_DOCUMENTATION.md  # Complete REST & SSE API reference
└── docker-compose.yml    # MongoDB + Backend + Frontend Nginx stack
```

---

## Prerequisites

- **Node.js 22+** and **npm** (for local development), **or Docker + Docker Compose** (for containerized deployment)
- **MongoDB** (local MongoDB, MongoDB Atlas, or the included Docker `mongo:7` service)
- **GitHub OAuth App** (`Client ID` and `Client Secret` from *GitHub → Settings → Developer settings → OAuth Apps*)
- **NVIDIA API Key** (`NVIDIA_API_KEY` from NVIDIA NIM / `integrate.api.nvidia.com`)

---

## Option 1: Local Development Setup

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

## Option 2: Production Deployment with Docker

### 1. Configure `backend/.env`
```bash
cp backend/.env.example backend/.env
```
Set `MONGODB_URI` to `mongodb://mongo:27017/gitmonitor` (to use the Compose `mongo` container) or your MongoDB Atlas URI, and set your HTTPS domain for OAuth & webhooks:
```env
PORT=5000
MONGODB_URI=mongodb://mongo:27017/gitmonitor
JWT_SECRET_KEY=<64-char-random-hex>

GITHUB_CLIENT_ID=<your-github-oauth-client-id>
GITHUB_CLIENT_SECRET=<your-github-oauth-client-secret>
GITHUB_CALLBACK_URL=https://<your-https-domain>/api/auth/github/callback

FRONTEND_URL=https://<your-https-domain>
BACKEND_PUBLIC_URL=https://<your-https-domain>
GITHUB_WEBHOOK_SECRET=<strong-random-webhook-secret>

NVIDIA_API_KEY=<your-nvidia-api-key>
NVIDIA_API_BASE_URL=https://integrate.api.nvidia.com/v1
NVIDIA_CHAT_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
NVIDIA_EMBEDDING_MODEL=nvidia/nv-embedqa-e5-v5
```

### 2. Start Containers
```bash
# Expose frontend directly on port 80 (or use APP_PORT=8080 behind Caddy / Nginx / Tunnel)
APP_PORT=8080 docker compose up -d --build
```

Check container health and logs:
```bash
docker compose ps
docker compose logs -f backend
```

### 3. HTTPS & GitHub OAuth
- Serve port `8080` over **HTTPS** using Caddy (`flush_interval -1` for SSE), Nginx (`proxy_buffering off`), Cloudflare Tunnel, or your cloud provider's HTTPS port publisher.
- Update your **GitHub OAuth App** **Homepage URL** (`https://<your-https-domain>`) and **Authorization callback URL** (`https://<your-https-domain>/api/auth/github/callback`).

---

## Optional Environment Variables (`backend/.env`)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `NVIDIA_RERANK_URL` | *(unset)* | Optional NVIDIA NIM reranking endpoint for Stage 2 RAG reranking. |
| `NVIDIA_RERANK_MODEL` | `nvidia/nv-rerankqa-mistral-4b-v3` | Reranker model identifier. |
| `NVIDIA_TOOLS_ENABLED` | `true` | Enables LLM tool-calling routing between general chat and RAG. |
| `MONGODB_VECTOR_SEARCH_ENABLED` | `false` | Set `true` on MongoDB Atlas to query `$vectorSearch` on `ragchunks`. |
| `MONGODB_VECTOR_INDEX_NAME` | `rag_vector_index` | Atlas Vector Search index name. |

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

## Further Documentation

- [Overall System Flow](docs/OVERALL_FLOW.md)
- [RAG & Dual-Mode AI Chat Flow](docs/RAG_FLOW.md)
- [REST & SSE API Documentation](docs/API_DOCUMENTATION.md)
