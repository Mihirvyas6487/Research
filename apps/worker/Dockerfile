FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/worker/package.json apps/worker/
RUN pnpm install --filter @painradar/worker... --frozen-lockfile || pnpm install --filter @painradar/worker...

COPY packages/shared packages/shared
COPY packages/db packages/db
COPY apps/worker apps/worker
RUN pnpm --filter @painradar/shared build && pnpm --filter @painradar/db build && pnpm --filter @painradar/worker build

CMD ["node", "apps/worker/dist/index.js"]
