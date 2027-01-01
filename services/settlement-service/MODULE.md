# settlement-service

Core transactional engine owning immutable sales ingestion, canonical SHA-256 idempotency, append-only double-entry ledger journals, and future cut-off batch netting.

## Bounded Contexts & Ubiquitous Language

- **Sale**: Immutable commercial capture keyed externally by `(merchant_id, transaction_id)` and internally by a monotonic UUIDv7 `id`. Never updated or deleted after acceptance.
- **LedgerJournal**: Atomic group of balanced double-entry `LedgerEntry` lines (`SUM(DEBIT) == SUM(CREDIT)` per `(journal_id, currency)`).
- **Chart of Accounts**:
  - `CLEARING_RECEIVABLE` (Debit normal)
  - `MERCHANT_PAYABLE:{merchant_id}` (Credit normal)
  - `PLATFORM_FEE_REVENUE` (Credit normal)
  - `ROUNDING_VARIANCE` (Debit/Credit sub-cent remainder from `RoundingMode.HALF_EVEN`)
  - `SETTLEMENT_OUTFLOW` (Credit normal)

## Invariants

- PostgreSQL `BEFORE UPDATE OR DELETE` triggers block all mutations on `settlement.sales`, `settlement.ledger_journals`, and `settlement.ledger_entries` (`ERRCODE '55000'`).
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

## Local Commands

```bash
mvn -f services/settlement-service/pom.xml test
```
