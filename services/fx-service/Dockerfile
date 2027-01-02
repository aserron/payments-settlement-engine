# syntax=docker/dockerfile:1

FROM golang:1.26-alpine AS builder
WORKDIR /src

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod \
    go mod download

COPY . .
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/fx-service ./cmd/fx-service

FROM alpine:3.21 AS runtime
RUN apk add --no-cache ca-certificates wget \
    && addgroup -S appgroup \
    && adduser -S appuser -G appgroup

COPY --from=builder /out/fx-service /usr/local/bin/fx-service

USER appuser

ENV PORT=8082 \
    REDIS_ADDR=redis:6379 \
    FX_SPREAD_BPS=50 \
    FX_CACHE_TTL_SECONDS=30 \
    FX_PRIMARY_PROVIDER=frankfurter \
    FX_FRANKFURTER_BASE_URL=https://api.frankfurter.dev \
    FX_FRANKFURTER_TIMEOUT_MS=3000

EXPOSE 8082

ENTRYPOINT ["/usr/local/bin/fx-service"]
