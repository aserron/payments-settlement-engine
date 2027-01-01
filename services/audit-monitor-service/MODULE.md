# audit-monitor-service

Independent read-only audit, financial invariant verification, end-to-end sale tracing, stuck-state alerting, and telemetry service.

## Bounded Contexts & Ubiquitous Language

- **Reconciliation**: Independent verification of the four financial invariants using Python `decimal.Decimal` with `ROUND_HALF_EVEN`:
  1. Zero-Sum Ledger per `(journal_id, currency)`
  2. `MERCHANT_PAYABLE` balance integrity (`credits - debits == sales net - paid payouts`)
  3. 1:1 active Sale-to-Batch mapping (`is_active = TRUE` uniqueness and batch totals)
  4. FX Quote expiry compliance (`expires_at >= sale.created_at` and matching locked rate)
- **Sale Trace**: End-to-end lineage (`GET /v1/audit/trace/sales/{sale_id}`) aggregating immutable sale, FX quote snapshot, ledger entries (`SALE_INGESTION` + `BATCH_PAYOUT`), and full batch history (including released `REJECTED` batches).
- **Stuck-State Alerts**: Detects `POSTED` sales older than `2x` cut-off (excluding `PAYOUT_HOLD` merchants and sub-threshold balances) and overdue `LOCKED` batches; persisted in `audit.alerts` with `OPEN` / `ACKNOWLEDGED` / `RESOLVED` lifecycle.
- **Telemetry**: Read-only KPI summary (`GET /v1/metrics/summary`) and bucketed time-series (`GET /v1/metrics/timeseries`).

## Invariants

- Connects to PostgreSQL using least-privilege `audit_app` role (`SELECT`-only on `settlement.*`, RW on `audit.*`).
- Uses `decimal.Decimal` (`ROUND_HALF_EVEN`) for all financial calculations — zero IEEE-754 floats.
- All HTTP `4xx`/`5xx` error payloads conform to RFC 9457 `application/problem+json`.

## Contracts

- OpenAPI 3.1 contract: [contracts/audit.openapi.yaml](../../contracts/audit.openapi.yaml)
- Common RFC 9457 schema: [contracts/common/problem-details.yaml](../../contracts/common/problem-details.yaml)

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8084` | HTTP listen port |
| `DB_URL` | `postgresql://audit_app:audit_dev_pass@localhost:5432/payments_settlement` | PostgreSQL DSN |
| `FX_SERVICE_URL` | `http://localhost:8082` | `fx-service` base URL |
| `MERCHANT_SERVICE_URL` | `http://localhost:8081` | `merchant-service` base URL |
| `AUDIT_CUTOFF_INTERVAL_SECONDS` | `300` | Cut-off interval used by stuck-state detection |
| `AUDIT_OVERDUE_LOCKED_SECONDS` | `300` | Max age for a `LOCKED` batch before alerting |

## Local Commands

```bash
uv --directory services/audit-monitor-service run ruff check src tests
uv --directory services/audit-monitor-service run mypy src
uv --directory services/audit-monitor-service run pytest
```
