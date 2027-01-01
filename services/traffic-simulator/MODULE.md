# traffic-simulator

Deterministic seeded workload generator and independent ground-truth verifier for `payments-settlement-engine`.

## Bounded Contexts & Ubiquitous Language

- **Seeded Workload**: Reproducible sequence of merchants and sale requests driven by a deterministic PRNG (`SplitMix32` + `Mulberry32`), Zipf merchant skew, log-normal ticket sizes, and weighted currencies.
- **Ground Truth**: Every `201 Created` sale recorded in isolated SQLite WAL (`sim_accepted_sales`) for exact minor-unit reconciliation.

## Invariants

- SQLite enforces `journal_mode = WAL`, `busy_timeout = 5000`, and `foreign_keys = ON`.
- Same seed produces identical merchant pools and request sequences across runs.
- Minor-unit totals use exact integer / `BigInt` math — zero floating-point drift.
- All HTTP `4xx`/`5xx` error responses conform to RFC 9457 `application/problem+json`.

## Contracts

- OpenAPI 3.1 contract: [contracts/simulator.openapi.yaml](../../contracts/simulator.openapi.yaml)
- Common RFC 9457 schema: [contracts/common/problem-details.yaml](../../contracts/common/problem-details.yaml)

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8085` | HTTP listen port |
| `DATABASE_PATH` | `./data/simulator.db` | SQLite WAL database path |
| `PRESETS_DIR` | `../../presets` | Directory containing YAML scenario presets |
| `MERCHANT_SERVICE_URL` | `http://localhost:8081` | `merchant-service` base URL |
| `FX_SERVICE_URL` | `http://localhost:8082` | `fx-service` base URL |
| `SETTLEMENT_SERVICE_URL` | `http://localhost:8083` | `settlement-service` base URL |
| `AUDIT_SERVICE_URL` | `http://localhost:8084` | `audit-monitor-service` base URL |

## Local Commands

```bash
pnpm --filter @pse/traffic-simulator run lint
pnpm --filter @pse/traffic-simulator run typecheck
pnpm --filter @pse/traffic-simulator run build
pnpm --filter @pse/traffic-simulator test
```
