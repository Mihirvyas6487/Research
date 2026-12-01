# PainRadar — End-to-End Testing Guide & Test Cases

This guide covers everything needed to test **PainRadar** from start to finish: environment setup, automated tests, and step-by-step manual end-to-end test cases across all 8 modules.

---

## 1. Test Environment Setup

### 1.1 Prerequisites
- **Node.js** 20 LTS+ (tested on Node 22)
- **pnpm** 9+ (`npx pnpm@9 ...`)
- **Redis 7+** (via Docker Compose or local Redis)
- **MongoDB Atlas M0** URI (or local MongoDB 7 via Docker Compose `--profile local-db`)

### 1.2 Configure `.env`
```bash
cp .env.example .env
```
Set at minimum:
- `MONGO_URI` (your MongoDB Atlas URI, or `mongodb://localhost:27017/painradar` with `local-db`)
- `REDIS_URL=redis://localhost:6379`
- `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (distinct 32+ character secrets)
- `CLIENT_ORIGIN=http://localhost:5173`
- `SEED_USER_1_EMAIL` / `SEED_USER_1_PASSWORD` (≥ 12 chars)
- `SEED_USER_2_EMAIL` / `SEED_USER_2_PASSWORD` (≥ 12 chars)
- Optional for full integration: `ANTHROPIC_API_KEY`, `STACKEXCHANGE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (generate via `npx web-push generate-vapid-keys`)

### 1.3 Start Services & Seed Database
```bash
# 1. Install dependencies & build shared packages
pnpm install
pnpm --filter @painradar/shared build
pnpm --filter @painradar/db build

# 2. Start Redis (and optionally local MongoDB)
docker compose up -d redis
# OR with local MongoDB:
# docker compose --profile local-db up -d mongo redis

# 3. Seed the 2 founder accounts, singleton settings, and default HN targets
pnpm seed

# 4. Start API server, worker, and web client
pnpm dev
```
- **Web Client:** `http://localhost:5173`
- **API Server:** `http://localhost:4000`

---

## 2. Automated Test Suite

Run all automated checks before manual QA:

```bash
# Typecheck all 5 packages (shared, db, server, worker, web)
pnpm typecheck

# Lint all TypeScript / React files (zero warnings allowed)
pnpm lint

# Run all 17 Vitest test files (41 tests)
pnpm test

# Build production web bundle
pnpm --filter @painradar/web build
```

### Automated Test Inventory (41 Tests across 17 Files)

| Package | Test File | Tests | What It Verifies |
| :--- | :--- | :---: | :--- |
| `shared` | `src/__tests__/schemas.test.ts` | 3 | Login validation, cursor pagination defaults, i18n dictionary |
| `shared` | `src/__tests__/csv.test.ts` | 1 | RFC-4180 CSV parsing (quoted commas, escaped quotes, multiline cells) |
| `server` | `src/__tests__/auth.test.ts` | 4 | `/health`, `/ready`, 401 guard, login + CSRF refresh rotation + logout, 5-attempt lockout |
| `server` | `src/__tests__/routes.test.ts` | 5 | Sources, targets, bulk targets, items, paste/CSV import, pain points, usage, clusters, log, CSV export, notifications |
| `server` | `src/__tests__/totp.test.ts` | 1 | RFC 6238 TOTP secret, `otpauth://` URI, 6-digit code verification |
| `worker` | `src/__tests__/registry.test.ts` | 1 | Core BullMQ queue registry (`fetch`, `filter`, `extract`, `cluster`, `notify`, `digest`) |
| `worker` | `src/__tests__/hn.test.ts` | 1 | Algolia HN normalization, HTML stripping, zero author storage |
| `worker` | `src/__tests__/signalFilter.test.ts` | 4 | Phrase matching, threshold routing, age/blocklist/spam exclusions |
| `worker` | `src/__tests__/googlesheets.test.ts` | 2 | Sheet URL/GID parsing, CSV row normalization |
| `worker` | `src/__tests__/stackexchange.test.ts` | 3 | Site/tag parsing, `CC BY-SA 4.0` attribution, `quota_remaining <= 20` stop guard |
| `worker` | `src/__tests__/evidence.test.ts` | 5 | Verbatim quote substring matching, `< 40` char rejection, hallucination rejection, precision/recall |
| `worker` | `src/__tests__/extractJob.test.ts` | 2 | Daily USD cap queue pause, JSON repair retry + evidence filtering |
| `worker` | `src/__tests__/clustering.test.ts` | 2 | Token-vector cosine similarity, explainable `computeClusterScore()` |
| `worker` | `src/__tests__/notify.test.ts` | 2 | Midnight wrap-around quiet hours, HTTP `410` subscription cleanup |
| `worker` | `src/__tests__/reddit.test.ts` | 3 | `REDDIT_ENABLED` flag guard, subreddit mode parsing, `429` `Retry-After` backoff & author stripping |
| `worker` | `src/__tests__/retention.test.ts` | 1 | Raw `Item` pruning older than `retentionDays` |
| `web` | `src/__tests__/client.test.ts` | 1 | In-memory access token storage & clearing |

---

## 3. End-to-End Manual Test Cases

### Module 1: Infrastructure, Auth & Workspace

#### TC-01: Health & Readiness Probes
- **Steps:**
  1. `GET http://localhost:4000/health`
  2. `GET http://localhost:4000/ready`
- **Expected:** Both return `200 OK`; `/ready` reports `{ status: "ready", checks: { mongo: true, redis: true } }`.

#### TC-02: Login, Session Refresh, Lockout & Bull Board
- **Steps:**
  1. Open `http://localhost:5173/` while logged out. Verify redirect to `/login` (no public sign-up link).
  2. Enter `SEED_USER_1_EMAIL` with a wrong password **5 times**.
  3. Attempt to log in with the correct password immediately after the 5th failure.
  4. Wait 15 minutes (or reset `lockUntil`/`failedLoginAttempts` in DB) and log in with `SEED_USER_1_EMAIL` + `SEED_USER_1_PASSWORD`.
  5. Refresh the browser (`F5`) and confirm the session persists via the `httpOnly` refresh cookie.
  6. Open `http://localhost:4000/api/v1/admin/queues` unauthenticated -> verify `401`.
  7. Click **Sign out** in the sidebar.
- **Expected:**
  - Step 2 returns invalid credentials; Step 3 returns `Account temporarily locked` (`423`).
  - Step 4 redirects to Dashboard; Step 5 keeps user signed in; Step 7 returns to `/login`.

#### TC-03: Two-Factor Authentication (TOTP 2FA)
- **Steps:**
  1. Log in and go to **Settings -> Two-Factor Authentication (TOTP)**.
  2. Click **Setup 2FA**, add the displayed Base32 secret to an authenticator app (e.g., Google Authenticator / Authy).
  3. Enter the 6-digit code and click **Verify & Enable**.
  4. Sign out and sign back in with email + password.
  5. When prompted for **2FA Code**, enter the 6-digit code.
  6. Return to **Settings** and click **Disable 2FA**.
- **Expected:** Login blocks with `TOTP_REQUIRED` until valid 6-digit code is entered; disabling 2FA restores password-only login.

---

### Module 2: Hacker News Connector, Scheduler & Signal Filter

#### TC-04: Watch Targets & Manual "Run Now"
- **Steps:**
  1. Navigate to **Sources & Targets** (`/sources`).
  2. Verify `hn` connector is `Enabled`.
  3. Click **Run now** on the seeded `ask_hn` target.
  4. Observe the **Latest Job** column (polls every 5s).
  5. Add a new keyword target (e.g., `"manual spreadsheet"`) and verify it appears in the table.
- **Expected:** Job transitions to `completed` with `fetched > 0`; new target persists across page reloads.

#### TC-05: Signal Filtering, Explore & Privacy Check
- **Steps:**
  1. Navigate to **Explore** (`/explore`).
  2. Filter by **Hacker News** and status **Queued for extraction**, then **Filtered out**.
  3. Click a row to expand it.
  4. Inspect the expanded details and verify no author username or profile link is stored or displayed.
  5. Click **View original source** to verify external link opens in a new tab.
- **Expected:** Matched signal phrases appear as badges; `signalScore` is displayed; raw HTML tags from HN are stripped into clean plain text.

---

### Module 3: Manual Import, Google Sheets & Stack Exchange

#### TC-06: Manual Paste & CSV Import
- **Steps:**
  1. Navigate to **Manual Import** (`/import`).
  2. On **Paste Text / URL**, enter Title `"Shopify sync pain"`, Source Label `"G2"`, and Text `"We do this manually every week because the CSV export breaks on refunds."`, then submit.
  3. Submit the exact same text a second time.
  4. Switch to **CSV Upload**, paste:
     ```csv
     title,text,url,source_label,date
     "Slow onboarding","Is there a tool to automate client intake forms?",https://example.com/1,Upwork,2026-11-28
     ```
     and submit.
- **Expected:** First paste imports `1 new item`; duplicate paste reports `0 new, 1 skipped`; CSV imports `1 new item` and appears in `/explore`.

#### TC-07: Google Sheets Live Sync
- **Precondition:** Create a Google Sheet with headers `title, text, url, source_label, date` and 2 sample rows. Set sharing to **Anyone with the link can view**.
- **Steps:**
  1. Go to **Manual Import -> Connect Google Sheet**.
  2. Paste the Google Sheet URL and click **Connect & Sync Sheet**.
  3. Wait a few seconds and open **Explore** filtered by **Google Sheets**.
- **Expected:** Both rows appear as `googlesheets` items with `communityLabel` matching `source_label` and deterministic `signalScore`.

#### TC-08: Stack Exchange Connector & Attribution
- **Steps:**
  1. Go to **Sources & Targets** (`/sources`).
  2. Select Source `Stack Exchange`, Type `SE Site (:tags)`, Value `workplace`, and click **Add Target**.
  3. Click **Run now** on `workplace`.
  4. Open **Explore** filtered by **Stack Exchange** and expand an item.
  5. Check the `stackexchange` card in **Sources & Targets**.
- **Expected:** Items display the `CC BY-SA 4.0` badge alongside the source link; `Quota remaining` updates on the `stackexchange` connector card.

---

### Module 4: AI Extraction & Cost Controls

#### TC-09: AI Extraction, Evidence Verification & Budget Cap
- **Precondition:** `ANTHROPIC_API_KEY` set in `.env`.
- **Steps:**
  1. In **Explore**, expand an item and click **Re-extract**.
  2. Wait a few seconds and re-expand the item.
  3. Check **Dashboard** (`/`) **LLM Spend Today** KPI and **Latest High-Signal Pain Points** feed.
  4. Go to **Settings** (`/settings`), set **Daily LLM Budget Cap (USD)** to `0` and save, then trigger **Re-extract** on another item.
  5. Restore **Daily LLM Budget Cap (USD)** to `2.0`.
- **Expected:**
  - Valid extracted pain points display `Who`, `Pain X/5`, `Paying`, and a verbatim `evidenceQuote` (`>= 40` chars) present in the source text.
  - When cap is `0`, worker skips LLM calls and logs budget cap reached without spending.

---

### Module 5: Clustering, Scoring & Problem Log

#### TC-10: Clustering, Score Breakdown & Promote to Log
- **Steps:**
  1. Navigate to **Clusters** (`/clusters`) and click **Run Clustering Now**.
  2. Refresh after a few seconds and select a cluster from the left list.
  3. Inspect the **Explainable Score Breakdown** (`Items`, `Sources`, `Pain`, `Recency`, `WTP`).
  4. Rename the cluster and click **Split** on a member pain point (if > 1 member).
  5. Click **Promote to log**.
- **Expected:** Cluster score equals the sum of its breakdown components; promoting creates a new entry in `/problem-log` with linked evidence quotes.

#### TC-11: Problem Log Kanban, 7-Question Scoring, Notes, Interviews & Export
- **Steps:**
  1. Navigate to **Problem Log** (`/problem-log`).
  2. Click the promoted entry (or create a new entry) to open its detail panel.
  3. Change **Status** from `new` to `shortlisted` -> verify optimistic move in Kanban view.
  4. Update the **7-Question Filter** inputs (e.g., set all to `4`) -> verify `Total: 28 / 35`.
  5. Add a **Note** and log an **Interview** record.
  6. Toggle to **Table View** and verify the entry shows updated score, note count, and interview count.
  7. Click **Export CSV** and **Export JSON**.
- **Expected:** CSV downloads with Google-Sheet-friendly columns (`Title`, `Status`, `Total Score (35)`, `Who Has It`, `Problem`, etc.); JSON downloads with full entry objects.

---

### Module 6: Notifications, Digest & PWA

#### TC-12: In-App Notifications, Alert Rules & Web Push
- **Precondition:** `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` configured in `.env`.
- **Steps:**
  1. Go to **Settings -> Web Push Notifications & Quiet Hours**.
  2. Click **Enable notifications** and grant browser permission.
  3. Click **Send test notification**.
  4. Click the OS/browser push notification when it arrives.
  5. Go to **Notifications** (`/notifications`), toggle an alert rule, and click **Mark all read**.
- **Expected:** Test push notification displays; clicking it focuses/navigates to `/notifications`; unread badge in sidebar clears when marked read.

---

### Module 7: Feature-Flagged Reddit Connector

#### TC-13: Reddit Disabled by Default & Optional Activation
- **Steps:**
  1. With `REDDIT_ENABLED=false` (default), verify **Sources & Targets** shows `reddit` as `Disabled` and other sources run normally.
  2. *(Optional, once Reddit API keys are approved)* Set `REDDIT_ENABLED=true`, `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, and `REDDIT_USER_AGENT` in `.env`, enable `reddit` in `/sources`, add a `subreddit` target (e.g. `SaaS:top`), and click **Run now**.
- **Expected:** Disabled state causes zero errors; enabled state ingests subreddit posts with `r/<subreddit>` community label and zero author names.

---

### Module 8: Retention, Deletion, Backups & Accessibility

#### TC-14: Admin Source Deletion & Backup/Restore
- **Steps:**
  1. In **Settings -> Data Retention & Source Deletion**, select `manual` and click **Delete Source Data**.
  2. Verify `Deleted N item(s) from manual` and confirm `manual` items are removed from **Explore**.
  3. Run `./scripts/backup-mongo.sh` (with `MONGO_URI` set) and verify a `.archive.gz` file is created in `./backups/`.
  4. Test restoring to a scratch DB using `./scripts/restore-mongo.sh`.
- **Expected:** Source deletion removes only that source's raw items; backup & restore succeed cleanly.

#### TC-15: Theme, Keyboard Shortcut & Mobile Responsiveness
- **Steps:**
  1. Click the Sun/Moon toggle in the top bar to switch between **Light** and **Dark** themes.
  2. Press `/` while not focused in an input -> verify focus jumps to the global search box.
  3. Resize the browser viewport to **360px** width -> open the mobile hamburger menu and navigate between pages.
- **Expected:** Clean contrast in both themes, no horizontal overflow at 360px, and keyboard navigation works across all controls.
