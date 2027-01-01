# fx-service

Time-bounded FX quoting microservice backed by Redis TTL caching, `golang.org/x/sync/singleflight` stampede protection, commercial spread application, provider failover, and deterministic fault-injection hooks.

## Bounded Context & Ubiquitous Language

- **FxQuote**: Immutable, time-bounded exchange rate snapshot (`base_currency` -> `quote_currency`) with `base_rate`, commercial `spread_bps`, `effective_rate`, `provider`, `quoted_at`, and `expires_at`.
- **Singleflight Coalescing**: Concurrent cache-miss requests for the same `(from, to)` pair collapse into a single upstream rate fetch via `golang.org/x/sync/singleflight`, returning the identical `quote_id` and `effective_rate`.
- **Immutable Quote Snapshot**: Persisted separately from the volatile TTL rate cache (`fx:quote:{quote_id}` vs. `fx:rate:{FROM}:{TO}`). Flushing the rate cache (`DELETE /v1/fx/admin/cache`) never deletes historical quote snapshots.
- **Provider Failover**: Primary (`frankfurter` via `https://api.frankfurter.dev`, configurable via `FX_PRIMARY_PROVIDER`) automatically falls back to `fallback-mock` on upstream errors, timeouts, unsupported currency pairs (e.g. `UYU`, `ARS`, `CLP`, `COP`, `PEN`), or when `primary_failover` is enabled.
- **Fault Injection**: Deterministic runtime controls (`outage_enabled`, `latency_ms`, `primary_failover`) for chaos and resilience testing.

## Invariants

- All FX rate calculations use exact fixed-scale 8-decimal integer arithmetic (`math/big.Int`, scale `10^8`) with deterministic **half-even (banker's rounding)** — zero IEEE-754 floats.
- `effective_rate = round_half_even(base_rate * (10000 - spread_bps) / 10000)`.
- Formatted rates always match `^[0-9]+(\.[0-9]{1,8})?$`.
- When `outage_enabled = true`, quote and rate endpoints fail fast with HTTP `503 Service Unavailable` (RFC 9457 `application/problem+json`) even if the cache is warm.
- Same-currency quotes (`from == to` for supported ISO 4217 codes) return identity rate `1.00000000` with `spread_bps = 0`.
- Singleflight fetches use a detached bounded context so canceling one caller does not abort coalesced peers.

## Architecture (DDD + Hexagonal)

```text
cmd/fx-service/main.go
internal/quoting/
├── domain/                  # FixedDecimal math, FxQuote, FaultConfig, errors, port interfaces
├── application/             # QuotingService with singleflight coalescing and fault orchestration
└── infrastructure/
    ├── cache/               # RedisStore (TTL cache + persistent snapshots) & MemoryStore
    ├── faults/              # Thread-safe FaultController
    ├── http/                # Chi router, RFC 9457 ProblemDetails writer, JSON slog middleware
    └── provider/            # Live Frankfurter HTTP rate provider (default) + deterministic mocks
```

## Contracts

- OpenAPI 3.1 contract: [contracts/fx.openapi.yaml](../../contracts/fx.openapi.yaml)
- Common RFC 9457 schema: [contracts/common/problem-details.yaml](../../contracts/common/problem-details.yaml)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/v1/fx/quote?from=&to=` | Obtain a spread-adjusted, cached FX quote (singleflight) |
| `GET` | `/v1/fx/quotes/{quote_id}` | Retrieve an immutable historical quote snapshot |
| `GET` | `/v1/fx/rates` | List currently cached FX rates |
| `DELETE` | `/v1/fx/admin/cache` | Flush Redis rate cache (snapshots preserved) |
| `PUT` | `/v1/fx/admin/faults` | Configure outage (503), latency, and primary failover |
| `GET` | `/health` | Service liveness and Redis connectivity probe |

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8082` | HTTP listen port |
| `REDIS_ADDR` | `localhost:6379` | Redis server address (`host:port`) |
| `FX_SPREAD_BPS` | `50` | Commercial spread applied in basis points |
| `FX_CACHE_TTL_SECONDS` | `30` | Rate cache TTL in seconds |
| `FX_PRIMARY_PROVIDER` | `frankfurter` | Primary rate provider (`frankfurter` or `mock`) |
| `FX_FRANKFURTER_BASE_URL` | `https://api.frankfurter.dev` | Frankfurter v1 API origin |
| `FX_FRANKFURTER_TIMEOUT_MS` | `3000` | Upstream HTTP timeout in milliseconds |
| `FX_FAULT_STORE` | `redis` | Runtime fault storage backend (`redis` or `memory`) |

## Local Commands

```bash
gofmt -l services/fx-service
go -C services/fx-service vet ./...
go -C services/fx-service test -race -v ./...
```
