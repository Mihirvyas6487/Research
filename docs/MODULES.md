# PainRadar — SRS Analysis & Modular Architecture Breakdown

> **Source Document:** `docs/SRS PainRadar (Pain-Point Mining Web App).pdf` (v1.0 draft)  
> **Stack:** MERN + TypeScript (`MongoDB 7+`, `Express`, `React 18 + Vite`, `Node.js 20 LTS+`), `Redis 7+` + `BullMQ`, `Nginx`, `Docker Compose`  
> **Users:** Private 2-founder workspace (max 1–5 users, no public sign-up, shared `owner` role)

---

## 1. Executive Summary & Architectural Principles

PainRadar is a private, read-only pain-point mining research platform. It ingests public discussions from **Hacker News**, **Stack Exchange**, **Reddit** (feature-flagged), and **Manual Imports**, filters them deterministically using signal phrases and engagement metrics, extracts structured pain points via **Anthropic Claude** with strict verbatim evidence verification, clusters recurring problems, and feeds a human-curated **Problem Log** with 7-criteria scoring, notifications, and exports.

### Non-Negotiable Guiding Principles
1. **Read-only & Compliant:** Zero writes/posts/votes on external platforms. Strict adherence to API terms, rate limits, and attribution (e.g., Stack Exchange CC BY-SA).
2. **Evidence Over Opinion:** Every AI-extracted pain point must include a verbatim `evidenceQuote` (≥ 40 chars) verified as a substring of the source item/comments.
3. **Human in the Loop:** Nothing enters the Problem Log automatically; founders promote, score, and track entries manually.
4. **Lean & Cost-Controlled:** Single small VPS (2 vCPU, 2–4 GB RAM). Mandatory daily LLM token/USD caps, input truncation, and `contentHash` caching.
5. **Pluggable & Untrusted-Input Safe:** Adding a source = one connector file. All collected text is treated as untrusted (prompt-injection hardened, sanitized in UI, no raw HTML). No author usernames/profiles stored.

---

## 2. Monorepo Structure

```text
painradar/
├── apps/
│   ├── server/          # Express REST API, auth, Mongoose models, Zod validation
│   ├── worker/          # BullMQ workers & schedulers (fetch, filter, extract, cluster, digest, notify)
│   └── web/             # React 18 + Vite + Tailwind + TanStack Query + Recharts + PWA
├── packages/
│   └── shared/          # Shared Zod schemas, TypeScript types, constants, i18n strings
├── docker-compose.yml   # mongo, redis, server, worker, web/nginx
├── .env.example
└── README.md
```

---

## 3. Project Module Breakdown

The system is divided into **8 cohesive modules**, ordered to match the SRS Delivery Plan (Section 14) so each module runs end-to-end before the next begins.

---

### Module 1: Foundation, Monorepo & Workspace Auth *(SRS Phase 0)*
**Goal:** Establish the TypeScript monorepo, containerized infrastructure, database/cache connections, authentication, and core API/UI shell.

- **Scope & Requirements:**
  - Monorepo workspaces (`apps/server`, `apps/worker`, `apps/web`, `packages/shared`) with strict TypeScript, ESLint, Prettier, and conventional commits.
  - Docker Compose stack: `mongo` (7+), `redis` (7+), `server`, `worker`, `web`, `nginx` (TLS/reverse proxy).
  - **Authentication (`FR-AUTH-1` to `FR-AUTH-5`):**
    - Pre-created users seeded via CLI script / env vars (`SEED_USER_1_*`, `SEED_USER_2_*`); no public registration.
    - Argon2id or bcrypt (cost ≥ 12) password hashing.
    - Short-lived JWT access token (15 min, in-memory) + rotating refresh token in `httpOnly`, `secure`, `SameSite` cookie.
    - CSRF protection for cookie flows, Helmet headers, strict CORS, login rate limiting + account lockout, audit logging.
    - Optional TOTP 2FA (`FR-AUTH-4`).
  - **Core Models:** `users`, `settings` (singleton), `jobRuns`.
  - **Observability & CI:** `/health`, `/ready`, Pino structured JSON logging with correlation IDs, Bull Board (behind auth), GitHub Actions CI (`lint`, `typecheck`, `test`, `npm audit`).
  - **Web Shell:** Login page, authenticated app shell, light/dark theme, responsive layout (≥ 360px), WCAG 2.1 AA contrast, single English translation file (`i18n`), global search bar shell (`/` shortcut).

---

### Module 2: Source Connectors, Scheduler & Signal Filtering — HN First *(SRS Phase 1)*
**Goal:** Build the pluggable connector architecture, Hacker News ingestion, BullMQ scheduling, deterministic signal filtering, and initial Explore & Dashboard views.

- **Scope & Requirements:**
  - **Connector Interface:** `name`, `isEnabled()`, `fetch(target, since) -> NormalizedItem[]`, `rateLimit`.
  - **Hacker News Connector (`hn`):** Algolia HN Search API (`ask_hn`, keyword queries, `/items/:id` comments), Redis caching, self-imposed cap (< 10,000 req/hr), skip already-stored items.
  - **Normalized `items` Collection:** Upsert by `(source, externalId)`, cross-source `contentHash` deduplication, privacy rule (no author names/links), text indexes on `title` & `body`.
  - **Source & Target Management (`FR-SRC-1` to `FR-SRC-4`):** `sources` and `watchTargets` CRUD, enable/disable toggles, fetch frequency (default 6h, min 1h), "Run now" queue trigger with live status.
  - **Ingestion & Signal Filter (`FR-ING-1` to `FR-ING-5`):** Idempotent/resumable jobs; deterministic `signalScore` from editable signal phrases, community-normalized engagement, and question/complaint patterns; exclusion rules (age, blocklist, spam/self-promo). Routes items to `queued_for_extraction` or `filtered_out`.
  - **UI Pages:** Sources & Targets page, Explore page (cursor pagination, search, filters, row expansion with source link), Dashboard Overview (basic KPIs, items/day line chart, connector health).

---

### Module 3: Manual Import, Google Sheets & Stack Exchange Connector *(SRS Phase 2)*
**Goal:** Enable zero-scraping manual ingestion (paste & CSV), connect Google Sheets as a live data source, and add the Stack Exchange connector with strict quota management.

- **Scope & Requirements:**
  - **Manual Import (`manual`):** Paste URL/raw text (`POST /items/import`) and CSV upload (`title, text, url, source_label, date`) feeding into the standard `items` + filter pipeline.
  - **Google Sheets Connector (`googlesheets`):** Connect a Google Sheet (via Sheet URL/ID — supporting both public/link-shared CSV export and optional Service Account API v4 for private sheets) with columns `title, text, url, source_label, date`, scheduled or triggered via "Run now", feeding into the standard `items` + filter pipeline.
  - **Stack Exchange Connector (`stackexchange`):** API v2.3 with `STACKEXCHANGE_KEY`, site + optional tag targets, sorted by votes/activity + unanswered/low-answer, answers/comments for context, `backoff` field & `quota_remaining` tracking (auto-stop and resume next day), CC BY-SA license attribution + link back.
  - **Target & Health Enhancements (`FR-SRC-3`, `FR-SRC-5`):** Bulk target import (one per line), full Connector Health panel (last run, last error, quota remaining, 7-day count).
  - **UI Pages:** Manual Import page (paste, CSV upload, and Google Sheet URL quick-import/connect), enhanced Sources & Targets health UI.

---

### Module 4: AI Extraction Pipeline & Cost Controls *(SRS Phase 3)*
**Goal:** Extract structured, evidence-backed pain points from queued items using Anthropic Claude with strict schema validation and budget enforcement.

- **Scope & Requirements:**
  - **LLM Extraction (`FR-AI-1`, `FR-AI-2`, `FR-AI-5`):** Process `queued_for_extraction` items (title, body, up to 10 top comments) via Anthropic API (`claude-haiku-5-5` default, temperature 0–0.2, configurable max output tokens, 2–3 few-shot examples in config, prompt-injection defense).
  - **Validation & Repair:** Zod validation against Section 8.1 schema; retry once with repair prompt on invalid JSON; mark `extraction_failed` with error on second failure.
  - **Evidence Verification (`FR-AI-3`):** Enforce `evidenceQuote.length >= 40` and case-insensitive, whitespace-normalized substring match in item text/comments; discard unverified pain points.
  - **Cost Controls (`FR-AI-4`, `FR-AI-6`):** `llmUsage` collection, daily USD/token budget check before every call, input truncation, `contentHash` result caching, auto-pause queue + notification on cap reached.
  - **Evaluation Mode (`FR-AI-7`):** Run extraction on a founder-labelled sample and report precision/recall.
  - **UI:** Pain-point views in Explore & Dashboard feed, re-extract trigger (`POST /items/:id/reextract`), LLM usage/budget settings.

---

### Module 5: Clustering, Scoring & Problem Log *(SRS Phase 4)*
**Goal:** Group recurring pain points into scored clusters and provide the human-in-the-loop Problem Log workflow and exports.

- **Scope & Requirements:**
  - **Nightly Clustering (`FR-CLU-1` to `FR-CLU-4`):** Generate embeddings (configurable provider, or LLM-based grouping fallback), cosine similarity grouping, LLM-generated neutral title & 1-sentence summary (regenerated on new members), manual merge/split/rename.
  - **Explainable Scoring (`5.6`):** Configurable weighted `clusterScore` (distinct Items, distinct sources, avg pain level, recency, willingness-to-pay signals) with UI breakdown.
  - **Problem Log (`FR-LOG-1` to `FR-LOG-6`):** One-click promote from pain point/cluster or manual create; status workflow (`new -> shortlisted -> interviewing -> validated | rejected | parked`); 7-question scoring filter (1–5 each, ranked); comments/notes history; interview tracker.
  - **Search & Export (`FR-SRCH-*`, `FR-EXP-1`, `FR-EXP-2`):** Full-text search across items/pain points/notes, saved searches, CSV/JSON/Google-Sheet-CSV export, and optional push sync to a connected Google Sheet.
  - **UI Pages:** Clusters list & detail (cross-source timeline, score breakdown, merge/split), Problem Log (Kanban + table, 7-question form, interview tracker).

---

### Module 6: Notifications, Digest & PWA *(SRS Phase 5)*
**Goal:** Deliver real-time alerts, weekly digests, and an installable PWA experience with Web Push.

- **Scope & Requirements:**
  - **PWA & Web Push (`FR-NOT-1`, `FR-NOT-6`, `FR-NOT-7`, Section 9):** `manifest.webmanifest`, icons, offline fallback, `/sw.js` service worker, `web-push` VAPID flow, per-device subscriptions, 404/410 auto-cleanup, deep-link click handling, iOS home-screen instructions in Settings.
  - **In-App Notification Center (`FR-NOT-2`):** Unread badge, history, mark-all-read.
  - **Alert Rules & Batching (`FR-NOT-3`, `FR-NOT-5`):** Per-user editable rules (cluster score > X, cluster growth, pain ≥ 4 + paying signal, saved-search match, connector failure, LLM budget reached, digest ready), quiet hours, hourly push cap with overflow rolling into digest.
  - **Weekly Digest (`FR-NOT-4`, `FR-NOT-8`):** Monday 09:00 in user's timezone (top 10 clusters, new entries, counts) via in-app + push + optional SMTP email.
  - **UI Pages:** Notifications page (history + rule editor), Settings (push subscription manager, test push, quiet hours, timezone).

---

### Module 7: Reddit Connector *(SRS Phase 6)*
**Goal:** Integrate the official Reddit API behind a feature flag once API approval is granted.

- **Scope & Requirements:**
  - **Feature Flag:** `REDDIT_ENABLED=false` by default; system runs fully without it.
  - **Reddit Connector (`reddit`):** OAuth2 (`https://oauth.reddit.com`), read-only scope, subreddit targets (`top` past month, `new`), descriptive User-Agent, respect `429` & `Retry-After`, exponential backoff with jitter, < 100 req/min cap.
  - Reuses the exact `NormalizedItem` schema, filter, extraction, and clustering pipeline.

---

### Module 8: Production Hardening, Backups & Retention *(SRS Phase 7)*
**Goal:** Ensure production reliability, data lifecycle compliance, performance at scale, and operational documentation.

- **Scope & Requirements:**
  - **Data Retention & Deletion (`FR-RET-1`, `FR-RET-2`):** Configurable raw Item retention (default 180 days, scheduled cleanup), keep extracted pain points & problem log entries until deleted, "delete all data from source X" admin action.
  - **Backups (`FR-EXP-3`, Section 11):** Automated daily `mongodump` script + cron with 14-day retention; documented & tested clean-machine restore procedure.
  - **Performance & Security Verification:** Benchmark dashboard (< 2s) and cursor-paginated APIs (< 500ms p95) at 100,000 Items; worker throughput (≥ 20 extractions/min); security review (HTTPS/HSTS, sanitization, `npm audit`, rate limits); deployment guide.

---

## 4. Module Dependency Graph

```mermaid
flowchart TD
    M1["Module 1: Foundation & Auth"] --> M2["Module 2: HN Connector & Filter"]
    M2 --> M3["Module 3: Manual Import & Stack Exchange"]
    M2 --> M4["Module 4: AI Extraction & Cost Controls"]
    M4 --> M5["Module 5: Clustering, Scoring & Problem Log"]
    M5 --> M6["Module 6: Notifications, Digest & PWA"]
    M2 --> M7["Module 7: Reddit Connector (Flagged)"]
    M5 --> M8["Module 8: Hardening, Backups & Retention"]
    M6 --> M8
```
