# Implementation Plan & GitHub Project Roadmap

## 1. GitHub Project Tracking

All backlog items are managed in **GitHub Project #21**:

- **Project:** [@aserron's Payments Settlement Engine](https://github.com/users/aserron/projects/21) (`PVT_kwHOABImDs4Bx0cB`, Project `#21`)
- **Repository:** [aserron/payments-settlement-engine](https://github.com/aserron/payments-settlement-engine)
- **Dependency Enforcement:** Native GitHub `blocked_by` / `blocking` issue dependencies mirror the phase DAG below.

---

## 2. Issue Engagement Protocol

Before implementing any issue (`PSE-001` .. `PSE-019`), follow this sequence (see [CONTRIBUTING.md](../CONTRIBUTING.md) and [ADR-0003](adr/0003-git-workflow-and-issue-engagement-protocol.md)):

1. **Check Dependencies:** Confirm all `blocked_by` issues are resolved.
2. **Assign, Link Branch & Fill Metadata:** Assign the issue to `@aserron` by default, populate all GitHub Project #21 metadata (`Status`, `Priority`, `Size`, `Estimate`, `Iteration`, labels), and link the issue with its working branch (e.g., `gh issue develop <num> --name <branch>`).
3. **Interrogation:** Run a focused interrogation on the issue's scope, edge cases, invariants, error semantics, and acceptance criteria.
4. **ADR (If Needed):** Create an ADR under [docs/adr/](adr/README.md) whenever the issue introduces or changes an architectural, schema, protocol, or financial invariant decision.
5. **TDD & Sub-Goal Commits:** Branch from `main`, write failing tests first, commit signed Conventional Commits per sub-goal, verify linters/type checks/tests, and open a PR assigned to `@aserron` (`Closes #<num>`).

---

## 3. Phase Dependency Graph

```text
Phase 0 (Repo & Docs)
  PSE-001 ──► PSE-002 ──► PSE-003
                            │
Phase 1 (Contracts & Infra) ▼
              ┌────────── PSE-004 (OpenAPI Contracts)
              └────────── PSE-005 (Postgres Roles + Redis + Compose + Caddy)
                            │
Phase 2 (Leaf Services)     ▼
              ┌────────── PSE-006 (merchant-service: NestJS + SQLite WAL)
              └────────── PSE-007 (fx-service: Go + Chi + singleflight + Redis)
                            │
Phase 3 (Sales & Ledger)    ▼
                          PSE-008 (settlement-service: Flyway V1 + Immutability)
                            │
                          PSE-009 (settlement-service: POST /v1/sales + Ledger)
                            │
                          PSE-010 (settlement-service: Sales & Ledger Read APIs)
                            │
Phase 4 (Batch Settlement)  ▼
                          PSE-011 (settlement-service: Flyway V2 + Batch Netting)
                            │
                          PSE-012 (settlement-service: Simulated Bank + Retry API)
                            │
Phase 5 (Audit & Monitor)   ▼
                          PSE-013 (audit-monitor-service: Core + Invariants)
                            │
                          PSE-014 (audit-monitor-service: Trace, Alerts, Metrics)
                            │
Phase 6 (Traffic Simulator) ▼
                          PSE-015 (traffic-simulator: SQLite + Seeded Generator)
                            │
                          PSE-016 (traffic-simulator: Presets, SSE, Ground Truth)
                            │
Phase 7 (Web UIs & CI)      ▼
              ┌────────── PSE-017 (audit-ui: React + Vite)
              ├────────── PSE-018 (simulator-ui: React + Vite)
              └────────── PSE-019 (Caddy UI Routing + GitHub Actions CI)
```

---

## 4. Issue Summary by Phase

### Phase 0 — Repo & Docs

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-001** | [#2](https://github.com/aserron/payments-settlement-engine/issues/2) | Initialize monorepo directory structure and Git hygiene | Root / Infra | None | Top-level directories (`docs/`, `contracts/common/`, `services/`, `apps/`, `packages/shared-types/`, `infra/`, `presets/`), `.gitignore`, `.editorconfig`. |
| **PSE-002** | [#17](https://github.com/aserron/payments-settlement-engine/issues/17) | Pin polyglot runtimes and add workspace tooling | Root / Tooling | PSE-001 | `mise.toml` (Java 25, Go, Node 22, pnpm, Python 3.13, uv, just), `pnpm-workspace.yaml`, root `justfile` (`contracts-check`, `test-unit`, `up`, `up-ui`, `down`, `verify`). |
| **PSE-003** | [#9](https://github.com/aserron/payments-settlement-engine/issues/9) | Author architecture and repository documentation | `docs/` | PSE-002 | Architecture docs, bounded context boundaries, and repository onboarding guides. |

### Phase 1 — Contracts & Infra

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-004** | [#16](https://github.com/aserron/payments-settlement-engine/issues/16) | Define OpenAPI 3.1 contracts and RFC 9457 errors | `contracts/` | PSE-003 | `contracts/common/problem-details.yaml`, `merchant.openapi.yaml`, `fx.openapi.yaml`, `settlement.openapi.yaml`, `audit.openapi.yaml` (`int64` minor units, fixed-scale FX rates); `just contracts-check` passes. |
| **PSE-005** | [#5](https://github.com/aserron/payments-settlement-engine/issues/5) | Add base Compose stack, PostgreSQL roles, and Caddy gateway | `infra/` | PSE-003 | Base Docker Compose stack (PostgreSQL 17, Redis, Caddy), least-privilege DB roles (`settlement_app`, `audit_app`), and API gateway routing. |

### Phase 2 — Leaf Services

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-006** | [#18](https://github.com/aserron/payments-settlement-engine/issues/18) | Implement merchant-service with NestJS and SQLite WAL | `services/merchant-service` | PSE-004, PSE-005 | NestJS + SQLite WAL (`journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`), merchant CRUD/bulk/rules/status endpoints, RFC 9457 errors, Dockerfile + Compose healthcheck. |
| **PSE-007** | [#14](https://github.com/aserron/payments-settlement-engine/issues/14) | Implement fx-service with Go, singleflight, and Redis | `services/fx-service` | PSE-004, PSE-005 | Go + Chi + Redis TTL cache, `singleflight` stampede protection, commercial spread, failover, chaos/fault hooks, `go test -race ./...` + Compose healthcheck. |

### Phase 3 — Sales & Ledger

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-008** | [#11](https://github.com/aserron/payments-settlement-engine/issues/11) | Scaffold settlement-service and Flyway V1 immutable tables | `services/settlement-service` | PSE-006, PSE-007 | Java 25 service scaffold + Flyway V1 schema for immutable `sales`, `ledger_journals`, and `ledger_entries` with DB-level immutability enforcement. |
| **PSE-009** | [#7](https://github.com/aserron/payments-settlement-engine/issues/7) | Implement sale ingestion and double-entry ledger posting | `services/settlement-service` | PSE-008 | `POST /v1/sales` with idempotency (`201`/`200`/`409`), merchant status/fee checks, FX quote locking, banker's rounding + `ROUNDING_VARIANCE`, zero-sum double-entry journals. |
| **PSE-010** | [#4](https://github.com/aserron/payments-settlement-engine/issues/4) | Implement sales and ledger read APIs | `services/settlement-service` | PSE-009 | Read endpoints for sales inspection, ledger journals, and account balances per currency. |

### Phase 4 — Batch Settlement

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-011** | [#15](https://github.com/aserron/payments-settlement-engine/issues/15) | Add settlement batch schema and parallel netting worker | `services/settlement-service` | PSE-010 | Flyway V2 batch schema, deterministic cut-off selection, `PAYOUT_HOLD` & minimum threshold exclusion, 1:1 active sale-to-batch mapping, parallel netting worker. |
| **PSE-012** | [#1](https://github.com/aserron/payments-settlement-engine/issues/1) | Implement simulated bank, payout posting, and batch retry APIs | `services/settlement-service` | PSE-011 | Simulated bank rail (`LOCKED` → `PAID` / `REJECTED`), payout ledger posting, and clean batch retry/release APIs without mutating `Sale` records. |

### Phase 5 — Audit & Monitor

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-013** | [#19](https://github.com/aserron/payments-settlement-engine/issues/19) | Scaffold audit-monitor-service and financial invariant engine | `services/audit-monitor-service` | PSE-012 | Python 3.13 + FastAPI + uv + `audit_app` role; `POST /v1/audit/reconcile` with `Decimal(ROUND_HALF_EVEN)` checks for zero-sum ledger, payable balance, 1:1 batching, and FX expiry; `GET` reports. |
| **PSE-014** | [#8](https://github.com/aserron/payments-settlement-engine/issues/8) | Add sale trace, stuck-state alerts, and telemetry APIs | `services/audit-monitor-service` | PSE-013 | End-to-end sale trace API, stuck-state alerting (excluding `PAYOUT_HOLD` and sub-threshold rollovers), and telemetry metrics endpoints. |

### Phase 6 — Traffic Simulator

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-015** | [#13](https://github.com/aserron/payments-settlement-engine/issues/13) | Scaffold traffic-simulator and seeded generator | `services/traffic-simulator` | PSE-014 | TypeScript service with independent SQLite persistence and deterministic seeded workload generator (Zipf skew, multi-currency, duplicate replays). |
| **PSE-016** | [#6](https://github.com/aserron/payments-settlement-engine/issues/6) | Add adversarial presets, SSE stream, and ground-truth verification | `services/traffic-simulator` | PSE-015 | Adversarial presets (`presets/`), live SSE event stream, and ground-truth reconciliation comparing `201 Created` sales against `audit-monitor-service`. |

### Phase 7 — Web UIs & CI

| Code | GH # | Title | Component | Depends On | Summary & Key Acceptance |
|---|---|---|---|---|---|
| **PSE-017** | [#12](https://github.com/aserron/payments-settlement-engine/issues/12) | Build audit-ui with React, TypeScript, and Vite | `apps/audit-ui` | PSE-016 | React + TypeScript + Vite dashboard for reconciliation reports, invariant status, sale traces, and stuck-state alerts. |
| **PSE-018** | [#10](https://github.com/aserron/payments-settlement-engine/issues/10) | Build simulator-ui with React, TypeScript, and Vite | `apps/simulator-ui` | PSE-016 | React + TypeScript + Vite UI for launching simulation presets, streaming SSE telemetry, and viewing ground-truth parity. |
| **PSE-019** | [#3](https://github.com/aserron/payments-settlement-engine/issues/3) | Finalize Caddy UI routing and GitHub Actions CI | `infra/` & `.github/` | PSE-016 | Caddy routing for both Web UIs + APIs and full polyglot GitHub Actions CI pipeline. |
