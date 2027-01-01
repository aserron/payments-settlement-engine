# ADR-0002: Financial Immutability, Exact Minor-Unit Math, and Double-Entry Ledger

- **Status:** Accepted
- **Date:** 2027-01-01
- **Context Sources:** [docs/business-problem-domain-specification.md](../business-problem-domain-specification.md), [docs/engineering-standards.md](../engineering-standards.md)

## Context

In payment settlement, network retries, concurrent requests, floating-point drift, and mutable balance columns lead to silent fund corruption, duplicate credits, and failed audits.

## Decision

1. **Exact Integer Minor-Unit Representation:**
   - All monetary amounts are represented as `int64` ISO 4217 minor units (never IEEE-754 floats).
   - FX rates use fixed-scale string/decimal representations (`Decimal(ROUND_HALF_EVEN)` in Python, `BigDecimal` with `RoundingMode.HALF_EVEN` in Java).
   - Deterministic **half-even (banker's rounding)** is used for all conversions and fee calculations, with sub-cent remainders booked explicitly to a `ROUNDING_VARIANCE` account.
2. **Sale Immutability & Idempotency:**
   - Every sale is keyed externally by `(merchant_id, transaction_id)` and internally by a time-ordered UUIDv7 `id`.
   - Accepted sales (`201 Created`) are permanent financial facts—never updated or deleted (enforced in PostgreSQL).
   - Exact replays return `200 OK` without re-posting ledger entries; conflicting replays (different amount or currency) are rejected with `409 Conflict`.
3. **Append-Only Double-Entry Ledger:**
   - Every value movement is recorded as an atomic `LedgerJournal` where $\sum \text{Debits} = \sum \text{Credits}$ per `(journal_id, currency)`.
   - `Fee` rules and minimum payout thresholds captured at ingestion apply only to future sales/batches; historical ledger entries are never retroactively altered.
   - Non-positive net sales (`fee_minor >= settlement_gross_minor`) are rejected (`422`).
4. **FX Quote Locking & Same-Currency Bypass:**
   - Cross-currency sales lock a valid, non-expired `FX Quote` (`expires_at >= sale.created_at`) at ingestion; stale or unavailable FX fails fast.
   - Domestic sales (`presentment_currency == settlement_currency`) bypass FX with `fx_quote_id = null` and `locked_rate = 1`.
5. **Controlled Settlement & 1:1 Batch Mapping:**
   - `SUSPENDED` merchants are rejected on sale ingestion (`422`). `PAYOUT_HOLD` merchants accrue `MERCHANT_PAYABLE` but are excluded from outbound batches.
   - Sub-threshold balances roll over automatically.
   - A `Sale` belongs to at most one active (`LOCKED` or `PAID`) `SettlementBatch`; only `REJECTED` batches may release sales for retry.

## Consequences

- Both `settlement-service` and `audit-monitor-service` must share identical rounding and invariant definitions.
- `traffic-simulator` can independently verify zero dropped, duplicated, or corrupted funds by comparing its local SQLite ground truth (`201 Created` sales) against `audit-monitor-service`.
