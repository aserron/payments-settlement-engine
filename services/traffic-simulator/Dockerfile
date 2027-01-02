# syntax=docker/dockerfile:1

FROM node:24-alpine AS builder
WORKDIR /app

RUN --mount=type=cache,target=/root/.npm \
    npm install -g pnpm@12.31.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY services/traffic-simulator/package.json ./services/traffic-simulator/package.json

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @pse/traffic-simulator...

COPY services/traffic-simulator ./services/traffic-simulator
RUN pnpm --filter @pse/traffic-simulator run build
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm --filter @pse/traffic-simulator --prod deploy --legacy /app/deploy

FROM node:24-alpine AS runtime
WORKDIR /app

RUN mkdir -p /data /app/presets && chown -R node:node /data /app/presets

COPY --from=builder --chown=node:node /app/deploy/package.json ./package.json
COPY --from=builder --chown=node:node /app/deploy/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/deploy/dist ./dist
COPY --chown=node:node presets ./presets

USER node

ENV NODE_ENV=production \
    PORT=8085 \
    DATABASE_PATH=/data/simulator.db \
    PRESETS_DIR=/app/presets

EXPOSE 8085

CMD ["node", "--no-warnings=ExperimentalWarning", "dist/main.js"]
