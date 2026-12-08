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

### Setup & Fork Workflow
1. **Fork the repository** on GitHub (`ragul023/gitmonitor` → `<your-username>/gitmonitor`) and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/gitmonitor.git
   cd gitmonitor
   git remote add upstream https://github.com/ragul023/gitmonitor.git
   ```
2. **Sync `main` and create a dedicated branch** for the specific fix or feature:
   ```bash
   git checkout main
   git pull upstream main
   git checkout -b fix/your-issue-or-feature
   ```
   *(Use prefixes like `fix/...`, `feat/...`, `docs/...`, or `test/...`—never open a PR directly from `main`.)*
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

## Pull Request & CI/CD Verification Process

1. Push your branch to **your fork**:
   ```bash
   git push origin fix/your-issue-or-feature
   ```
2. Open a **Pull Request** targeting `ragul023/gitmonitor:main` and fill out the [Pull Request Template](.github/PULL_REQUEST_TEMPLATE.md).
3. **Automated CI Verification (`.github/workflows/ci.yml`):**
   Every PR automatically runs:
   - **Secret & Config Hygiene (`hygiene-check`)**: Fails if `.env` or private key files are committed.
   - **Backend Tests (`backend-test`)**: Runs `npm ci`, migration syntax check, and `npm test` on Node 22.
   - **Frontend Lint & Build (`frontend-build`)**: Runs `npm ci`, `npm run lint`, and `npm run build` on Node 22.
   - **Required Gate (`CI Passed`)**: Confirms all checks passed before maintainer review.
4. **Review & Merge:**
   Once CI is green and the maintainer approves and merges your PR into `main`:
   - **Contributor Recognition (`.github/workflows/contributors.yml`)** automatically adds your GitHub username and PR summary to [CONTRIBUTORS.md](CONTRIBUTORS.md).
   - **CD (`.github/workflows/cd.yml`)** automatically builds the production bundle and triggers configured deployment hooks.

---

## Maintainer Repository Setup (Branch Protection & Deploy Secrets)

To enforce CI verification before merging community PRs on GitHub:
1. Go to **Repository Settings → Branches → Add branch protection rule** for `main` (or **Settings → Rules → Rulesets**).
2. Enable **Require a pull request before merging**.
3. Enable **Require status checks to pass before merging** and select **`CI Passed`**.
4. Under **Settings → Actions → General → Workflow permissions**, ensure **Read and write permissions** (and **Allow GitHub Actions to create and approve pull requests**, in case `main` rulesets require PR fallback for [contributors.yml](.github/workflows/contributors.yml)) are enabled.
5. *(Optional CD hooks)* Under **Settings → Secrets and variables → Actions**, add:
   - `RENDER_DEPLOY_HOOK_URL` (backend auto-deploy webhook)
   - `VERCEL_DEPLOY_HOOK_URL` (frontend auto-deploy webhook)
   - `VITE_API_BASE_URL` (Actions variable for the production API URL during CD builds)

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
