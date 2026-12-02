# PainRadar — Deployment, Backup & Free Hosting Guide

---

## Option A: $0/Month Free Hosting (No Credit Card Required)
**Stack:** MongoDB Atlas M0 + Upstash Redis + Render Free Web Service (`server` + `worker` combined) + Vercel (`web`) + cron-job.org (keep-awake).

### Step 1: Create Free Upstash Redis (No Card)
1. Go to [upstash.com](https://upstash.com) and sign in with GitHub.
2. Click **Create Database** -> choose a region near your Render region -> **Free**.
3. Copy the **`rediss://default:...@....upstash.io:6379`** URL (this is your `REDIS_URL`).

### Step 2: Push Code to GitHub (Without `.env`)
1. Verify `.env` is ignored (`git status` should NOT list `.env`).
2. Push your repository to a private GitHub repo.

### Step 3: Deploy Backend + Worker on Render (No Card)
1. Sign in at [render.com](https://render.com) with GitHub.
2. Click **New -> Blueprint** (or **Web Service**) and select your PainRadar repo (`render.yaml` is auto-detected).
3. If creating a Web Service manually, set:
   - **Build Command:** `pnpm install --frozen-lockfile && pnpm --filter @painradar/shared build && pnpm --filter @painradar/db build && pnpm --filter @painradar/worker build && pnpm --filter @painradar/server build`
   - **Start Command:** `node apps/server/dist/index.js`
   - **Health Check Path:** `/health`
4. Add Environment Variables in Render:
   - `NODE_ENV=production`
   - `RUN_WORKER=true` *(runs BullMQ workers + scheduler inside the API service)*
   - `MONGO_URI=<your MongoDB Atlas M0 URI>`
   - `REDIS_URL=<your Upstash rediss://... URI>`
   - `JWT_ACCESS_SECRET=<random 32+ chars>`
   - `JWT_REFRESH_SECRET=<different random 32+ chars>`
   - `CLIENT_ORIGIN=https://<your-vercel-app>.vercel.app`
   - `SEED_USER_1_EMAIL`, `SEED_USER_1_PASSWORD`, `SEED_USER_2_EMAIL`, `SEED_USER_2_PASSWORD`
   - `STACKEXCHANGE_KEY`, `ANTHROPIC_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
5. Once deployed, copy your Render URL (e.g. `https://painradar-api.onrender.com`).

### Step 4: Keep Render Awake (cron-job.org, Free & No Card)
1. Sign up at [cron-job.org](https://cron-job.org).
2. Create a cron job hitting `https://painradar-api.onrender.com/health` every **10 minutes** (`*/10 * * * *`).
   - This prevents Render's 15-minute idle sleep so scheduled HN/Stack Exchange fetches and nightly clustering keep running.

### Step 5: Deploy Frontend on Vercel (No Card)
1. Edit `apps/web/vercel.json` and replace `https://REPLACE_WITH_YOUR_RENDER_APP.onrender.com` with your actual Render URL, then commit and push.
   - This proxy rewrite keeps `/api/v1/*` **same-origin**, so `httpOnly` `SameSite=Lax` auth cookies work cleanly.
2. Go to [vercel.com](https://vercel.com) -> **Add New Project** -> import your GitHub repo.
3. Set **Root Directory** to `apps/web`.
4. **Build Command:** `cd ../.. && pnpm --filter @painradar/shared build && pnpm --filter @painradar/web build`
5. **Output Directory:** `dist`
6. Click **Deploy**, then update `CLIENT_ORIGIN` on Render to your exact Vercel URL.

### Step 6: Seed Production Database
In your local terminal (with `.env` pointing to your Atlas `MONGO_URI`), run:
```bash
npx pnpm@9 seed
```
Open your Vercel URL and log in with your founder credentials!

---

## Option B: VPS Provisioning (2 vCPU, 2–4 GB RAM)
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
