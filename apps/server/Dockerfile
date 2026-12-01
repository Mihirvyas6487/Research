FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY apps/server/package.json apps/server/
RUN pnpm install --filter @painradar/server... --frozen-lockfile || pnpm install --filter @painradar/server...

COPY packages/shared packages/shared
COPY packages/db packages/db
COPY apps/server apps/server
RUN pnpm --filter @painradar/shared build && pnpm --filter @painradar/db build && pnpm --filter @painradar/server build

EXPOSE 4000
CMD ["node", "apps/server/dist/index.js"]
