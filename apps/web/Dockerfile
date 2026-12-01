FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable

COPY pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN pnpm install --filter @painradar/web... --frozen-lockfile || pnpm install --filter @painradar/web...

COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @painradar/shared build && pnpm --filter @painradar/web build

FROM nginx:1.27-alpine
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
