# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

RUN npm install -g pnpm@12.31.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/audit-ui/package.json ./apps/audit-ui/package.json

RUN pnpm install --frozen-lockfile --filter audit-ui...

COPY apps/audit-ui ./apps/audit-ui
RUN pnpm --filter audit-ui run build

FROM nginx:1.27-alpine AS runtime
COPY apps/audit-ui/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/audit-ui/dist /usr/share/nginx/html/audit

EXPOSE 5173
CMD ["nginx", "-g", "daemon off;"]
