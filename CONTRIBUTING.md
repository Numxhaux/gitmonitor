# Contributing to GitHub Monitor

Thank you for considering contributing to **GitHub Monitor**! Contributions of all kinds—bug fixes, new features, RAG improvements, tests, and documentation—are welcome.

---

## Ways to Contribute

- **Report bugs:** Open an issue with reproduction steps, expected vs. actual behavior, and environment details (Node version, OS, MongoDB/pgvector setup).
- **Improve RAG & AI accuracy:** Add golden retrieval test cases in `backend/test/rag.service.test.js`, improve chunking/reranking, or refine prompt grounding.
- **UI/UX enhancements:** Ensure all new UI works cleanly in **both Dark and Light themes** (`data-theme="dark"` and `data-theme="light"`).
- **Documentation:** Keep [README.md](README.md), [API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md), [RAG_FLOW.md](docs/RAG_FLOW.md), and [FUTURE_PLAN.md](docs/FUTURE_PLAN.md) accurate when behavior changes.

---

## Local Development Setup

### Prerequisites
- **Node.js 22+** and **npm**
- **MongoDB** (local or Atlas)
- Optional: **PostgreSQL with `pgvector`** (e.g., [Neon](https://neon.tech) free tier)
- **GitHub OAuth App** & **NVIDIA API Key** (see [README.md](README.md))

### Setup Steps
1. **Fork & clone** the repository:
   ```bash
   git clone https://github.com/ragul023/gitmonitor.git
   cd gitmonitor
   ```
2. **Create a feature branch:**
   ```bash
   git checkout -b feat/your-feature-name
   ```
3. **Backend setup:**
   ```bash
   cd backend
   npm install
   cp .env.example .env
   npm run dev
   ```
4. **Frontend setup (new terminal):**
   ```bash
   cd frontend
   npm install
   cp .env.example .env
   npm run dev
   ```

---

## Code & Security Guidelines

- **Never commit secrets:** Keep `.env`, API keys, JWT secrets, OAuth client secrets, and database URIs out of git.
- **Preserve identity & ownership boundaries:**
  - Never grant `GitHubActor` records Monitor user privileges or repository ownership.
  - Always scope repository, event, branch, and AI endpoints by `req.user.user_id`.
- **Maintain secret redaction:** Any new RAG indexing or AI context pipeline must continue redacting keys/tokens and excluding credential/env files.
- **Theme compatibility:** Use CSS custom properties from `frontend/src/index.css` (and add `[data-theme="light"]` overrides if needed).

---

## Required Checks Before Opening a Pull Request

Run all backend tests and frontend lint + production build locally:

```bash
# Backend tests (Node.js built-in test runner)
cd backend
npm test

# Frontend lint & build
cd ../frontend
npm run lint
npm run build
```

---

## Pull Request Process

1. Keep PRs focused and scoped to one logical change.
2. Include unit tests for backend logic, controllers, or RAG changes.
3. Update relevant documentation (`README.md`, `docs/*.md`) if endpoints, env vars, or workflows change.
4. Reference any related issue in your PR description and summarize what you tested.

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
