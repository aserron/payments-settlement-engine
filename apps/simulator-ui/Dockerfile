# syntax=docker/dockerfile:1

FROM node:24-alpine AS builder
WORKDIR /app

RUN --mount=type=cache,target=/root/.npm \
    npm install -g pnpm@12.31.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/simulator-ui/package.json ./apps/simulator-ui/package.json

RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter simulator-ui...

COPY apps/simulator-ui ./apps/simulator-ui
RUN pnpm --filter simulator-ui run build

FROM nginx:1.27-alpine AS runtime
COPY apps/simulator-ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/simulator-ui/dist /usr/share/nginx/html/sim

EXPOSE 5174
CMD ["nginx", "-g", "daemon off;"]
