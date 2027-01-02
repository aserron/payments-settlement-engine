# syntax=docker/dockerfile:1

FROM node:24-alpine AS builder
WORKDIR /app

RUN --mount=type=cache,target=/root/.npm \
    npm install -g pnpm@12.31.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY services/merchant-service/package.json ./services/merchant-service/package.json

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @pse/merchant-service...

COPY services/merchant-service ./services/merchant-service
RUN pnpm --filter @pse/merchant-service run build
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm --filter @pse/merchant-service --prod deploy --legacy /app/deploy

FROM node:24-alpine AS runtime
WORKDIR /app

RUN mkdir -p /data && chown node:node /data

COPY --from=builder --chown=node:node /app/deploy/package.json ./package.json
COPY --from=builder --chown=node:node /app/deploy/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/deploy/dist ./dist

USER node

ENV NODE_ENV=production \
    PORT=8081 \
    DATABASE_PATH=/data/merchants.db

EXPOSE 8081

CMD ["node", "--no-warnings=ExperimentalWarning", "dist/main.js"]
