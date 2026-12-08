# GitHub Monitor — Future Plan & Roadmap

This document outlines the planned evolution of **GitHub Monitor** across retrieval quality, scalability, and next-generation AI capabilities.

---

## Current Baseline (Implemented)

- GitHub OAuth account linking + repository onboarding (with read-only fallback when webhook admin rights are unavailable).
- HMAC-SHA256 verified webhook ingestion (`push`, `pull_request`, `issues`, and generic events) with `deliveryId` deduplication.
- Full branch & commit history background sync with contributor rankings and timing trends.
- Dual-mode AI Chat + Hybrid RAG (`pgvector` HNSW cosine + `tsvector` GIN full-text RRF fusion, plus MongoDB fallback).
- Full `README*` & Markdown doc chunking (`<= 500 KB`, `200` chunks/file) and `"Not sufficient knowledge from your repository..."` grounding guardrails.
- Feedback-driven in-context training (`"up"` verified examples + `"down"` user correction reports stored in MongoDB & `pgvector` `user_memories`).
- Shining AI thinking status indicator, Dark & Light themes, and persistent chat sessions.

---

## Phase 1: Retrieval & Operational Hardening (Node.js)

- **Code-Aware Lexical Scoring:**
  - Split `camelCase` and `snake_case` identifiers in `tokenize` (`rag.service.js`).
  - Add corpus-wide Inverse Document Frequency (IDF) weighting and Reciprocal Rank Fusion (RRF) to the in-process fallback ranker.
- **Contextual Chunk Enrichment:**
  - Prepend enclosing file/symbol/heading breadcrumbs to mid-file chunks before embedding.
  - Break monolithic `mongodb/recent-events` and `mongodb/recent-commits` blobs into per-PR, per-issue, and per-branch documents with structured metadata filters.
- **Diversity & Token Optimization:**
  - Cap chunks per file in Stage 2 (`rerankChunks`) to prevent one large file from consuming the full 4,200-token context window.
- **Multi-Instance Scaling:**
  - Move in-memory `rateLimit.middleware.js` buckets and `rag-queue.service.js` job tracking to **Redis** so multiple backend workers can scale horizontally.

---

## Phase 2: Python AI & Code Intelligence Sidecar (Next Level)

Keep Express + MongoDB + Neon `pgvector` as the core platform while introducing a **Python FastAPI** microservice sharing `PGVECTOR_DATABASE_URL` and `MONGODB_URI`:

- **AST & Symbol-Graph Parsing (`tree-sitter`):**
  - Replace regex code boundaries with true Abstract Syntax Tree chunking across JS/TS, Python, Go, Rust, and Java.
  - Build a cross-file call/import graph so queries like *"How does auth connect to webhooks?"* follow exact symbol relationships.
- **Automated PR Review & Risk Detection:**
  - On `pull_request` webhook events, trigger a Python worker (`LangGraph` / `ARQ`) to inspect diffs against the repository AST and summarize breaking changes, missing tests, or security risks.
- **Neural Local Reranking:**
  - Integrate a dedicated cross-encoder reranker (e.g., `bge-reranker` or `FlashRank`) for higher precision across large monorepos.

---

## Phase 3: Continuous Evaluation & Custom Model Training

- **Automated RAG Benchmarks (`Ragas` / `DeepEval`):**
  - Build a regression harness using anonymized golden queries and `"down"` feedback cases to track Recall@8, MRR, and faithfulness on every RAG change.
- **Model Fine-Tuning from User Feedback:**
  - Export aggregated `"up"` confirmations and `"down"` correction reports from `ChatSession` and `AiTelemetry` to fine-tune custom embedding, reranker, or LoRA chat adapters tailored to repository Q&A.
- **Team & Organization Workspaces:**
  - Shared repository dashboards, team-scoped vector namespaces, and role-based access control.
