# PainRadar

Private pain-point mining research workspace built with the MERN stack (`MongoDB`, `Express`, `React`, `Node.js`), `TypeScript`, `Redis`, and `BullMQ`.

See [docs/MODULES.md](docs/MODULES.md) for the full 8-module architecture breakdown derived from the SRS.

## Prerequisites

- Node.js 20 LTS+ (tested on Node 22)
- `pnpm` 9+ (`corepack enable`)
- MongoDB Atlas Free Tier (M0) URI (or Docker with `--profile local-db`)
- Redis 7+ (or Docker Compose)

## Quick Start (Local Development)

1. Copy environment variables and configure `MONGO_URI`, `REDIS_URL`, `JWT_*_SECRET`, and `SEED_USER_*`:
   ```bash
   cp .env.example .env
   ```
2. Install workspace dependencies:
   ```bash
   pnpm install
   ```
3. Build the shared package:
   ```bash
   pnpm --filter @painradar/shared build
   ```
4. Seed the two founder accounts and singleton settings document:
   ```bash
   pnpm seed
   ```
5. Start the API server, worker, and web client:
   ```bash
   pnpm dev
   ```

## Docker Compose

```bash
# With MongoDB Atlas M0:
docker compose up --build

# Or with local MongoDB 7:
docker compose --profile local-db up --build
```

## Verification Commands

```bash
pnpm lint
pnpm typecheck
pnpm test
```

## Module Status

- **Module 1 (Foundation & Workspace Auth):** Implemented (monorepo, shared Zod/i18n, Express auth + refresh rotation + CSRF + rate limit/lockout, worker bootstrap, React shell, Docker/Nginx/CI).
- **Module 2 (Source Connectors, Scheduler & Signal Filtering — HN First):** Implemented (`packages/db`, pluggable `Connector` interface, `HackerNewsConnector` via Algolia API, deterministic `evaluateSignal` filter, BullMQ `fetch`/`filter` workers & scheduler, Sources/Targets/Items/Dashboard APIs, and Sources/Explore/Dashboard React pages).
- **Module 3 (Manual Import, Google Sheets & Stack Exchange):** Implemented (RFC-4180 CSV parser, `GoogleSheetsConnector` via link-shared CSV export, `StackExchangeConnector` with `backoff`/`quota_remaining` & CC BY-SA attribution, `POST /items/import` paste/CSV, `POST /targets/bulk`, `ManualImportPage`, and enhanced Sources/Explore UI).
- **Modules 4–8:** Pending (AI extraction, Clustering & Problem Log, Notifications & PWA, Reddit connector, Hardening & backups).
