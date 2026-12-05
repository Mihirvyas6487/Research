# PainRadar Manual QA & Regression Checklist

Use this checklist before releases or after deploying changes to Vercel (`apps/web`) and Render (`apps/server`, `apps/worker`).

## 1. Authentication & Session Security
- [ ] **Login without Remember Me**: Sign in with "Remember me for 30 days" unchecked. Verify `pr_refresh` cookie has no `Max-Age` (session-only) and expires when the browser is closed.
- [ ] **Login with Remember Me**: Sign in with "Remember me for 30 days" checked. Verify `pr_refresh` cookie has `Max-Age=2592000` (30 days), `HttpOnly`, and `Secure` + `SameSite=None` in production.
- [ ] **Password & Form UX**: Toggle Show/Hide password, submit via `Enter`, verify inline errors on invalid credentials, verify browser `autocomplete` works.
- [ ] **Sign Out All Sessions**: In **Settings → Two-Factor Authentication / Sessions**, click **Sign out of all sessions** and confirm all active refresh tokens are invalidated.
- [ ] **Cross-Site Cookie Check (Chrome & Safari)**: On production Vercel → Render, verify session refresh works in Chrome. Note Safari ITP may block third-party cookies unless frontend and API share a custom apex domain or proxy `/api` through Vercel rewrites.

## 2. Theme, Layout & Accessibility
- [ ] **No-Flash Theme Persistence**: Toggle Light/Dark mode on Login and inside the app, then hard-reload. Confirm no white/dark flash on load and `localStorage.pr_theme` persists.
- [ ] **Fixed Chrome & Mobile Drawer**: On `1280px`, confirm sidebar and top bar remain fixed while only `<main>` scrolls, and wide tables scroll inside their own `overflow-x-auto` container. On `360px` (`<768px`), confirm sidebar opens as a drawer and closes via backdrop click or `Escape`.
- [ ] **Buttons & Touch Targets**: Verify every button/control has `>= 40px` height, visible hover/focus-visible/active press feedback, loading spinner + double-submit guard during mutations, and toast feedback.
- [ ] **Contrast & Charts**: In both Light and Dark themes, confirm Dashboard chart tooltips, X/Y axes, legends, truncated cluster labels (full title on tooltip hover), badges, and input placeholders meet WCAG AA (`>= 4.5:1`).

## 3. Core Workflows
- [ ] **Global Search (`/`)**: Press `/` from any page, type a query (`>= 2` chars), verify grouped results (Items, Pain Records, Clusters, Briefs, Problem Log) and keyboard navigation (`↑/↓/Enter/Esc`).
- [ ] **Sources & Targets**: Check Stack Exchange card shows enabled sites (`softwarerecs`, `pm`, `webapps`), last success time, last error, items fetched last run, idle reason, and **Run now** triggers a job without error.
- [ ] **Dashboard Yield Table**: Toggle `7 days` / `30 days` on the Per-Source Yield table and confirm Stack Exchange sites are reported separately (`stackexchange:<site>`).
- [ ] **Clusters & Brain**: Run clustering on **Clusters**, trigger a **Dry-run analysis** on **Brain**, and verify loading/error/empty states.
- [ ] **Human Review & Kill Log**: On a Brief detail page, verify **Reject** and **Kill** require a reviewer note. Kill a brief and confirm it appears under **Kill Log** with `human_kill` badge alongside `auto_drop` entries (`auto-dropped (can be re-evaluated)`), and filter by origin. Add a dated **Field Evidence Note** (`reddit | upwork | survey | interview | other`).
- [ ] **Manual Import**: Paste a thread/review on **Manual Import**, submit, and verify toast + creation count.

## 4. Post-Deploy Real-Environment Smoke Test (Read-Only)
Run after each Vercel/Render deploy against a dedicated test account (never writes data):
```bash
SMOKE_BASE_URL="https://your-app.vercel.app" \
SMOKE_EMAIL="smoke-test@example.com" \
SMOKE_PASSWORD="your-test-password" \
pnpm --filter @painradar/web test:smoke
```
PowerShell:
```powershell
$env:SMOKE_BASE_URL="https://your-app.vercel.app"
$env:SMOKE_EMAIL="smoke-test@example.com"
$env:SMOKE_PASSWORD="your-test-password"
pnpm --filter @painradar/web test:smoke
```
This logs in, visits all 11 pages, asserts zero `console.error` / `pageerror` events, and asserts zero mutating (`POST`/`PATCH`/`PUT`/`DELETE`) API requests after login.

## 5. Full JSON Backup & Restore CLI
```bash
# Export timestamped JSON backup to ./backups/
pnpm --filter @painradar/server backup

# Restore idempotently from a backup file
pnpm --filter @painradar/server restore ./backups/painradar-backup-YYYY-MM-DDTHH-MM-SS-SSSZ.json
```
