# settlement-service

Core transactional engine owning immutable sales ingestion, canonical SHA-256 idempotency, append-only double-entry ledger journals, cut-off batch netting, simulated bank disbursement, and rejected-batch retry APIs.

## Bounded Contexts & Ubiquitous Language

- **Sale**: Immutable commercial capture keyed externally by `(merchant_id, transaction_id)` and internally by a monotonic UUIDv7 `id`. Never updated or deleted after acceptance. Its `status` (`POSTED`, `LOCKED`, `PAID`) and `active_batch_id` are derived live from `settlement_batch_items (is_active = TRUE)` joined with `settlement_batches`.
- **LedgerJournal**: Atomic group of balanced double-entry `LedgerEntry` lines (`SUM(DEBIT) == SUM(CREDIT)` per `(journal_id, currency)`).
- **SettlementBatch**: Netted payout batch per `(merchant_id, settlement_currency)` transitioning `LOCKED` -> `PAID` (posts `DEBIT MERCHANT_PAYABLE:{id}` / `CREDIT SETTLEMENT_OUTFLOW`) or `REJECTED` (records `failure_reason`, leaves payable intact). `POST /v1/settlements/batches/{batch_id}/retry` flips `is_active = FALSE` on rejected batch items without mutating `sales`.
- **Chart of Accounts**:
  - `CLEARING_RECEIVABLE` (Debit normal)
  - `MERCHANT_PAYABLE:{merchant_id}` (Credit normal)
  - `PLATFORM_FEE_REVENUE` (Credit normal)
  - `ROUNDING_VARIANCE` (Debit/Credit sub-cent remainder from `RoundingMode.HALF_EVEN`)
  - `SETTLEMENT_OUTFLOW` (Credit normal)

## Invariants

- PostgreSQL `BEFORE UPDATE OR DELETE` triggers block all mutations on `settlement.sales`, `settlement.ledger_journals`, and `settlement.ledger_entries` (`ERRCODE '55000'`).
- Flyway V2 partial unique index `uq_active_sale_settlement ON settlement_batch_items (sale_id) WHERE is_active = TRUE` guarantees 1:1 active sale-to-batch mapping.
- Exact `int64` (`BIGINT`) ISO 4217 minor units and `BigDecimal` (`RoundingMode.HALF_EVEN`) — zero IEEE-754 floats.
- Idempotency enforced via canonical SHA-256 `payload_hash` and `INSERT ... ON CONFLICT (merchant_id, transaction_id) DO NOTHING`: `201 Created` (new), `200 OK` (exact replay), `409 Conflict` (mutation attempt).
- Runs on Java 25 virtual threads (`spring.threads.virtual.enabled=true`).
- Connects using least-privilege `settlement_app` role (RW on `settlement.*`, Flyway owner).

## Contracts

- OpenAPI 3.1 contract: [contracts/settlement.openapi.yaml](../../contracts/settlement.openapi.yaml)
- Common RFC 9457 schema: [contracts/common/problem-details.yaml](../../contracts/common/problem-details.yaml)

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8083` | HTTP listen port |
| `DB_URL` | `jdbc:postgresql://localhost:5432/payments_settlement?currentSchema=settlement` | PostgreSQL JDBC URL |
| `DB_USERNAME` | `settlement_app` | PostgreSQL role |
| `DB_PASSWORD` | `settlement_dev_pass` | PostgreSQL password |
| `MERCHANT_SERVICE_URL` | `http://localhost:8081` | `merchant-service` base URL |
| `FX_SERVICE_URL` | `http://localhost:8082` | `fx-service` base URL |
| `SETTLEMENT_BANK_ENABLED` | `true` | Enable simulated bank disbursement during `POST /v1/settlements/run` |
| `SETTLEMENT_BANK_REJECT_MERCHANT_PREFIX` | `mrc_reject_` | Merchant ID prefix deterministically rejected by simulated bank |
| `SETTLEMENT_BANK_REJECT_MERCHANTS` | _(empty)_ | Comma-separated merchant IDs rejected by simulated bank |
| `SETTLEMENT_BANK_REJECT_CURRENCIES` | _(empty)_ | Comma-separated ISO 4217 currencies rejected by simulated bank |
| `SETTLEMENT_BANK_REJECT_EXACT_AMOUNT_MINOR` | _(empty)_ | Exact payout minor-unit amount rejected by simulated bank |
| `SETTLEMENT_BANK_MAX_PAYOUT_MINOR` | _(empty)_ | Maximum single payout amount allowed by simulated bank |

## Local Commands

```bash
mvn -f services/settlement-service/pom.xml test
```
