# ADR-0001: Polyglot Microservices Architecture and Database-per-Service Isolation

- **Status:** Accepted
- **Date:** 2027-01-01
- **Context Sources:** [docs/problem-statement.md](../problem-statement.md), [docs/business-problem-domain-specification.md](../business-problem-domain-specification.md), [docs/engineering-standards.md](../engineering-standards.md)

## Context

`payments-settlement-engine` has a dual mandate:

1. Model a realistic fintech payment gateway and banking settlement core (merchant rules, FX quoting, double-entry ledger, batch netting, independent audit, and adversarial traffic simulation).
2. Serve as a complex polyglot monorepo for AI coding agent research and long-horizon engineering benchmarks where changes require reasoning across multiple languages, bounded contexts, and distant code paths.

## Decision

1. **Five Autonomous Services + Two Web UIs behind Caddy:**
   - `services/merchant-service` (TypeScript / NestJS + SQLite WAL): Source of truth for merchant profiles, fee schedules, payout thresholds, and status gates (`ACTIVE`, `SUSPENDED`, `PAYOUT_HOLD`).
   - `services/fx-service` (Go / Chi + Redis): Currency conversion quotes with TTL cache, `singleflight` stampede protection, commercial spread, failover, and fault-injection hooks.
   - `services/settlement-service` (Java 25 + PostgreSQL `settlement.*` schema via Flyway): Core transactional ledger, sale ingestion, double-entry postings, cut-off batch netting, and simulated bank payout/retry.
   - `services/audit-monitor-service` (Python 3.13 / FastAPI + PostgreSQL `audit.*` schema): Independent read-only financial invariant verification (read-only access to `settlement.*`, read/write to `audit.*`), sale trace, stuck-state alerts, and metrics.
   - `services/traffic-simulator` (TypeScript + SQLite): Seeded adversarial workload generator and independent ground-truth reconciliation.
   - `apps/audit-ui` & `apps/simulator-ui` (React + TypeScript + Vite): Operator and simulator dashboards routed through Caddy.
2. **Strict Database-per-Service & Role Isolation:**
   - Services never share mutable database tables.
   - PostgreSQL enforces least-privilege roles (`settlement_app` vs. `audit_app` with read-only access to `settlement.*`).
   - SQLite services (`merchant-service`, `traffic-simulator`) run in WAL mode (`journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`).
3. **Contracts-First & Screaming + Hexagonal Architecture:**
   - Service boundaries are defined upfront via OpenAPI 3.1 contracts (`contracts/`) and RFC 9457 Problem Details (`contracts/common/problem-details.yaml`).
   - Each service separates `domain/`, `application/`, and `infrastructure/` layers and documents its bounded context in a local `MODULE.md`.

## Consequences

- Cross-cutting changes (e.g., FX quote schema or rounding rules) intentionally span multiple runtimes and require contract alignment.
- Independent auditability is guaranteed at the database-role level: `audit-monitor-service` cannot mutate `settlement.*` state.
- Tooling and CI must support polyglot builds (`mise.toml`, `pnpm-workspace.yaml`, `justfile`, Docker Compose).
