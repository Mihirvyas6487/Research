# PainRadar — Production Deployment, Backup & Restore Guide

## 1. VPS Provisioning (2 vCPU, 2–4 GB RAM)
1. Install Docker Engine, Docker Compose v2, and MongoDB Database Tools (`mongodump` / `mongorestore`).
2. Clone the repository and copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
3. Configure production secrets in `.env`:
   - `NODE_ENV=production`
   - `MONGO_URI` (MongoDB Atlas M0 connection string)
   - `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (distinct 32+ char random strings)
   - `CLIENT_ORIGIN=https://your-domain.com`
   - `SEED_USER_1_EMAIL` / `SEED_USER_1_PASSWORD`, `SEED_USER_2_EMAIL` / `SEED_USER_2_PASSWORD`
   - `ANTHROPIC_API_KEY` & `LLM_DAILY_BUDGET_USD`
   - Generate VAPID keys for Web Push:
     ```bash
     npx web-push generate-vapid-keys
     ```
4. Build and start the stack:
   ```bash
   docker compose up -d --build
   ```
5. Seed founder accounts and default sources/targets:
   ```bash
   docker compose exec server node apps/server/dist/scripts/seed.js
   ```

## 2. Daily Automated MongoDB Backups
Add a daily cron job (e.g. `crontab -e`) running at 03:30 UTC:
```cron
30 3 * * * cd /opt/painradar && MONGO_URI="$(grep ^MONGO_URI= .env | cut -d= -f2-)" ./scripts/backup-mongo.sh >> /var/log/painradar-backup.log 2>&1
```

## 3. Clean-Machine Restore Procedure
1. Provision a fresh MongoDB target and `.env`.
2. Run:
   ```bash
   MONGO_URI="mongodb+srv://..." ./scripts/restore-mongo.sh ./backups/painradar-YYYYMMDDTHHMMSSZ.archive.gz
   ```
3. Start `docker compose up -d` and verify `/health` and `/ready` return `200 OK`.
