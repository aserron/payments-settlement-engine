# Payments Settlement Engine

A polyglot distributed payments settlement platform and fintech accounting core—built with **Java 25**, **Go**, **Node 22 / TypeScript**, **Python 3.13**, **React / Vite**, **PostgreSQL 17**, **Redis 7**, and **Caddy 2**.

Beyond modeling real-world payment settlement (idempotent immutable sales, FX quote locking, double-entry ledger, cut-off batch netting, independent audit, and seeded chaos testing), this repository is designed as a multi-language monorepo for long-horizon engineering benchmarks and evaluation.

---

## System Overview

```mermaid
flowchart LR
    GW["gateway (Caddy :8080)"] --> AuditUI["audit-ui (:5173)"]
    GW --> SimUI["simulator-ui (:5174)"]
    GW --> M["merchant-service (:8081)<br/>NestJS + SQLite WAL"]
    GW --> FX["fx-service (:8082)<br/>Go + Chi + Redis"]
    GW --> S["settlement-service (:8083)<br/>Java 25 + Spring Boot + PG"]
    GW --> A["audit-monitor-service (:8084)<br/>Python 3.13 + FastAPI + PG"]
    GW --> SIM["traffic-simulator (:8085)<br/>Fastify + SQLite WAL"]

    S --> M
    S --> FX
    SIM --> M
    SIM --> S
    SIM --> A
    SIM --> FX
```

---

## Services & Port Map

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

## Prerequisites & Quickstart

Install pinned toolchains with [`mise`](https://mise.jdx.dev/) (Java 25, Go, Node 22, `pnpm`, Python 3.13, `uv`, `just`) and Docker:

```bash
# 1. Install all pinned polyglot runtimes and CLI tools
mise trust && mise install

# 2. Resolve the JS/TS pnpm workspace
mise exec -- pnpm install

# 3. List all available repository commands
mise exec -- just --list
```

### Common `just` Workflow

| Command | Description |
| :--- | :--- |
| `just contracts-check` | Validate OpenAPI 3.1 contracts and RFC 9457 error schemas (wired in `PSE-004`) |
| `just test-unit` | Run unit tests across initialized polyglot services |
| `just up` | Boot the headless core stack (PostgreSQL, Redis, backend services) |
| `just up-ui` | Boot the full stack including Caddy gateway (`:8080`) and both Web UIs |
| `just down` | Stop and remove all Compose services and UI profile containers |
| `just verify [preset]` | Run headless end-to-end ground-truth verification (default: `steady-state`, wired in `PSE-016`) |

---

## Documentation

- [Business Specification](docs/BUSINESS_SPEC.md) — domain model, business rules, chart of accounts, invariants, and authoritative API catalog (Sections 1–7).
- [System Architecture](docs/ARCHITECTURE.md) — topology, DB-per-service role isolation, port map, Docker Compose profiles, and cross-language arithmetic/serialization rules.
- [Monorepo Folder Structure](docs/reference/repository-structure.md) — directory layout and orchestration boundaries.
- [Engineering Standards](docs/engineering-standards.md) — DDD/Hexagonal layout, TDD, typing, linters, and cross-platform scripting.
- [Implementation Plan](docs/implementation-plan.md) — GitHub Project #21 roadmap (`PSE-001`–`PSE-019`) and dependency DAG.
- [Architecture Decision Records](docs/adr/README.md) — accepted ADRs (`0001`–`0003`).
- [Contributing & Git Workflow](CONTRIBUTING.md) — Git Flow, signed commits, PR template, and Issue Engagement Protocol.
