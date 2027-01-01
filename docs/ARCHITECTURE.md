# System Architecture

`payments-settlement-engine` is a polyglot distributed system composed of five autonomous microservices, two React web applications, a Caddy reverse proxy, PostgreSQL 17, and Redis 7 (see [ADR-0001](adr/0001-polyglot-microservices-and-data-isolation.md) and [docs/BUSINESS_SPEC.md](BUSINESS_SPEC.md)).

---

## 1. System Topology

```mermaid
flowchart TB
    User["Operator / Browser"] --> Gateway["gateway (Caddy 2 :8080)<br/>--profile ui"]

    subgraph UI["Web UIs (--profile ui)"]
        AuditUI["audit-ui (:5173)<br/>React + Vite"]
        SimUI["simulator-ui (:5174)<br/>React + Vite"]
    end

    Gateway -->|/audit| AuditUI
    Gateway -->|/sim| SimUI
    Gateway -->|/api/merchants/*| Merchant["merchant-service (:8081)<br/>TypeScript / NestJS"]
    Gateway -->|/api/fx/*| FX["fx-service (:8082)<br/>Go / Chi + singleflight"]
    Gateway -->|/api/settlement/*| Settlement["settlement-service (:8083)<br/>Java 25 / Spring Boot 4.2"]
    Gateway -->|/api/audit/*| Audit["audit-monitor-service (:8084)<br/>Python 3.13 / FastAPI + uv"]
    Gateway -->|/api/sim/*| Sim["traffic-simulator (:8085)<br/>TypeScript / Fastify"]

    Settlement -->|HTTP| Merchant
    Settlement -->|HTTP| FX
    Sim -->|HTTP bulk seed| Merchant
    Sim -->|HTTP sales| Settlement
    Sim -->|HTTP verify| Audit
    Sim -->|HTTP faults| FX

    Merchant --> MerchantDB[("SQLite WAL<br/>merchant_sqlite_data")]
    FX --> Redis[("Redis 7 (:6379)<br/>TTL cache")]
    Settlement --> PGSettlement[("PostgreSQL 17 (:5432)<br/>settlement.* (settlement_app)")]
    Audit -.->|SELECT only| PGSettlement
    Audit --> PGAudit[("PostgreSQL 17 (:5432)<br/>audit.* (audit_app)")]
    Sim --> SimDB[("SQLite WAL<br/>sim_sqlite_data")]
```

---

## 2. Polyglot Stack & Bounded Contexts

Every backend service follows **DDD + Screaming Architecture + Hexagonal (Ports & Adapters)** as defined in [docs/engineering-standards.md](engineering-standards.md), separating `domain/`, `application/`, and `infrastructure/` with a local `MODULE.md`.

| Service | Runtime & Framework | Responsibility | Key Patterns |
| :--- | :--- | :--- | :--- |
| `merchant-service` | Node 22 / TypeScript / NestJS | Merchant onboarding, bulk seeding, fee rules, payout thresholds, status gates | SQLite WAL, RFC 9457 validation |
| `fx-service` | Go / Chi | FX quotes, commercial spread, immutable snapshots, fault injection | Redis TTL cache, `singleflight` stampede protection, failover |
| `settlement-service` | Java 25 / Spring Boot 4.2 / Flyway | Immutable sale intake, double-entry ledger, batch netting, simulated bank & retry | Virtual threads, DB immutability triggers, partial unique index, `BigDecimal` |
| `audit-monitor-service` | Python 3.13 / FastAPI / `uv` | Independent invariant engine, sale trace, stuck-state alerts, telemetry | Read-only DB role (`audit_app`), `Decimal(ROUND_HALF_EVEN)` |
| `traffic-simulator` | Node 22 / TypeScript / Fastify | Seeded adversarial workloads, presets, SSE stream, ground-truth verification | Seeded PRNG (Zipf/log-normal), independent SQLite WAL ground truth |
| `audit-ui` | React / TypeScript / Vite | System health, reconciliation console, sale/ledger explorer, alerts queue | Consumes `audit-monitor-service` & `settlement-service` |
| `simulator-ui` | React / TypeScript / Vite | Scenario launcher, live SSE telemetry, chaos bar, ground-truth diff | Consumes `traffic-simulator` SSE stream |

---

## 3. Database-per-Service & Least-Privilege Isolation

- **No shared mutable tables.** Each service owns its own schema or database file.
- **PostgreSQL 17 (`postgres_data`):** Bootstrapped by `infra/postgres/init/01-roles.sql`:
  - `settlement` schema is owned by **`settlement_app`** (read/write for `settlement-service`, Flyway V1/V2 migrations).
  - `audit` schema is owned by **`audit_app`** (read/write for `audit-monitor-service`).
  - `audit_app` has **`SELECT`-only** privileges on `settlement.*`—it cannot `INSERT`, `UPDATE`, or `DELETE` settlement state.
- **SQLite WAL services (`merchant-service`, `traffic-simulator`):**
  - Stored on isolated Docker named volumes (`merchant_sqlite_data`, `sim_sqlite_data`).
  - Configured with `journal_mode=WAL`, `busy_timeout=5000`, and `foreign_keys=ON`.
- **Redis 7 (`redis:6379`):**
  - Used exclusively by `fx-service` for short-TTL quote caching, coalesced on cache misses via `golang.org/x/sync/singleflight`.

---

## 4. Authoritative Port Map & Caddy Routing

All services communicate internally over Docker bridge network `settlement-net`.

| Service / Component | Stack | Internal / Host Port | Data Store / Role | Caddy Route (`--profile ui`, `:8080`) |
| :--- | :--- |---:| :--- | :--- |
| `gateway` (Caddy) | Caddy 2 | `8080` | — | Entrypoint (`http://localhost:8080`) |
| `merchant-service` | TypeScript / NestJS (Node 22) | `8081` | SQLite WAL (`merchant_sqlite_data`) | `/api/merchants/*` |
| `fx-service` | Go / Chi + `singleflight` | `8082` | Redis 7 (`redis:6379`) | `/api/fx/*` |
| `settlement-service` | Java 25 / Spring Boot 4.2 + Flyway | `8083` | PostgreSQL 17 (`settlement.*` as `settlement_app`) | `/api/settlement/*` |
| `audit-monitor-service` | Python 3.13 / FastAPI + `uv` | `8084` | PostgreSQL 17 (`audit.*` RW, `settlement.*` RO as `audit_app`) | `/api/audit/*` |
| `traffic-simulator` | TypeScript / Fastify (Node 22) | `8085` | SQLite WAL (`sim_sqlite_data`) | `/api/sim/*` |
| `audit-ui` | React + TypeScript + Vite | `5173` | — | `/audit` |
| `simulator-ui` | React + TypeScript + Vite | `5174` | — | `/sim` |
| `postgres` | PostgreSQL 17 | `5432` | `postgres_data` volume | Internal (`settlement-net`) |
| `redis` | Redis 7 | `6379` | Ephemeral cache | Internal (`settlement-net`) |

---

## 5. Docker Compose Profiles

`infra/docker-compose.yml` supports two operational modes:

1. **Headless Core (default — `just up` / `just verify <preset>`):**
   - Runs `postgres`, `redis`, and the five backend services with healthchecks on `settlement-net`.
   - Optimized for CI, automated verification presets (`steady-state`, `duplicate-storm`, `fx-stampede`, `fx-outage`), and low resource usage.
2. **Full UI Stack (`--profile ui` — `just up-ui`):**
   - Adds `gateway` (Caddy 2 on `:8080`), `audit-ui` (`/audit`), and `simulator-ui` (`/sim`).
   - Single-origin routing eliminates CORS issues; Caddy enables unbuffered SSE flushing for `/api/sim/runs/{run_id}/stream`.

---

## 6. Cross-Language Arithmetic, Serialization & Contract Rules

To prevent drift between Java, Go, TypeScript, and Python (see [ADR-0002](adr/0002-financial-immutability-and-double-entry-ledger.md)):

| Concern | Rule | Enforcement |
| :--- | :--- | :--- |
| **Monetary amounts** | Exact ISO 4217 minor units as `int64` (`BIGINT` in PostgreSQL). Never IEEE-754 float. | OpenAPI 3.1 contracts (`format: int64`), review, tests |
| **FX rates & rounding** | Fixed-scale string/decimal representations. Deterministic **half-even (banker's rounding)**; remainders booked to `ROUNDING_VARIANCE`. | Java `BigDecimal` (`RoundingMode.HALF_EVEN`), Python `Decimal` (`ROUND_HALF_EVEN`), exact decimal/BigInt in Go & TS |
| **Idempotency hash** | Canonical SHA-256 `payload_hash` over normalized sale request fields. | `201 Created` (new), `200 OK` (exact match), `409 Conflict` (mismatch) |
| **Identifiers & ordering** | Time-ordered **UUIDv7** primary keys for `sales` and cursor-paginated queries. | `GET /v1/sales` cursor pagination ordered by UUIDv7 `id` |
| **Currencies & timestamps** | ISO 4217 uppercase 3-letter currency codes; ISO 8601 UTC (`RFC 3339`) timestamps. | OpenAPI schemas & strict request validation |
| **Error payloads** | **RFC 9457 Problem Details** (`application/problem+json`). | Shared `contracts/common/problem-details.yaml` |
| **Cross-service contracts** | Contracts-first OpenAPI 3.1 specs in `contracts/`. | Validated by `just contracts-check` |
