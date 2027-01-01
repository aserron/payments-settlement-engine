# Payments Settlement Engine — Business Specification

## 1. Executive Summary & Dual Mandate

Modern payment gateways and acquiring platforms face a fundamental operational challenge: **authorization is fast and ephemeral, while settlement is slow, legally binding, and unforgiving of error.**

`payments-settlement-engine` models a real-world slice of a fintech payment gateway and banking settlement core. It turns raw, asynchronous, multi-currency merchant sales into **immutable, double-entry accounting records, netted settlement batches, and auditable payouts**—continuously verified under realistic and adversarial traffic.

Beyond modeling real fintech operations, this repository carries a **dual mandate**: it is engineered as a **complex polyglot monorepo** for AI coding agent research, SWE-bench-style evaluation, and long-horizon software engineering benchmarks. Every business rule spans multiple programming languages, distinct bounded contexts, strict financial invariants, and distant code paths where local, single-file patches fail.

---

## 2. The Business Problem

Between the moment a customer pays and the moment funds settle to the merchant, a platform must solve six interconnected business problems:

### 2.1 Financial Immutability & Idempotency

Network retries, client timeouts, and upstream replays guarantee that the same payment event will be delivered more than once.

- **Risk:** Duplicate processing double-credits the merchant and drains platform funds; silently overwriting an existing sale destroys the audit trail.
- **Requirement:** Every commercial capture identified by `(merchant_id, transaction_id)` is an **immutable financial fact**. Exact replays return `200 OK` without re-executing ledger postings. Conflicting replays attempting to alter amount or currency for the same business key are rejected with `409 Conflict`.

### 2.2 Exact Multi-Currency Valuation & FX Exposure

Customers often pay in a **Presentment Currency** (e.g., `EUR`) that differs from the merchant's **Settlement Currency** (e.g., `USD` or `UYU`).

- **Risk:** Floating-point arithmetic introduces sub-cent drift; expired or unavailable exchange rates expose the platform to silent FX losses or thundering-herd outages against upstream rate providers.
- **Requirement:** All money is represented in exact ISO 4217 minor units (`int64`) with deterministic **half-even (banker's rounding)**. Cross-currency sales lock a time-bounded **FX Quote** with an explicit commercial spread. If rates are unavailable or stale, the engine fails fast (`503 Service Unavailable`) rather than guessing.

### 2.3 Double-Entry Accounting Integrity

A mutable `merchant.balance += amount` column is unacceptable in regulated fintech.

- **Risk:** Silent balance drift, orphaned fees, unexplainable rounding losses, and failed financial audits.
- **Requirement:** Every movement of value is recorded as an immutable, append-only **Ledger Journal** where total debits strictly equal total credits (`SUM(debits) == SUM(credits)`) per `(journal_id, currency)`. Sub-cent rounding remainders are explicitly booked to `ROUNDING_VARIANCE`.

### 2.4 Controlled Settlement, Cut-Offs & Payout Risk

Merchants cannot be wired money per individual transaction due to banking rail fees, operational cut-off windows, and risk controls.

- **Risk:** Paying out below minimum thresholds wastes rail fees; paying out merchants under compliance review (`PAYOUT_HOLD`) creates irrecoverable losses; bank rejections after submission can cause double-payouts if state transitions are poorly isolated.
- **Requirement:** Sales are netted periodically against a deterministic **Cut-Off** timestamp per `(merchant_id, settlement_currency)`. Merchants on `PAYOUT_HOLD` continue accepting sales into `MERCHANT_PAYABLE` but are excluded from outbound batches. Sub-threshold balances roll over automatically. Failed/rejected batches allow clean retries without ever mutating the underlying `Sale` record.

### 2.5 Independent Auditability & Observability

The system that moves money cannot be the sole judge of whether the money moved correctly.

- **Risk:** A latent bug in the transactional core corrupts both business tables and its own internal summary metrics simultaneously.
- **Requirement:** A separate, read-only **Audit & Monitor** service (`audit-monitor-service`) connects with least-privilege `audit_app` credentials (read-only on `settlement.*`) to independently verify financial invariants and detect stuck operational states without false positives on held or sub-threshold merchants.

### 2.6 Deterministic Stress & Ground-Truth Verification

Real-world settlement failures emerge under skew, concurrency, and partial outages—not single happy-path requests.

- **Risk:** Passing unit tests while failing under Zipf merchant contention, FX cache-expiry stampedes, or concurrent duplicate storms.
- **Requirement:** An external **Traffic Simulator** (`traffic-simulator`) with its own independent SQLite persistence generates reproducible, seeded adversarial workloads and performs **ground-truth reconciliation**, comparing every `201 Created` sale against the core ledger to the exact minor unit.

---

## 3. Ubiquitous Business Language

| Term | Business Definition |
| :--- | :--- |
| **Merchant** | A commercial counterparty onboarded with a settlement currency, blended fee schedule (`bps` + fixed minor units), minimum payout threshold, and operational status (`ACTIVE`, `SUSPENDED`, `PAYOUT_HOLD`). |
| **Sale** | An immutable, finalized commercial capture identified externally by `(merchant_id, transaction_id)` and internally by a time-ordered UUIDv7 `id`. Never updated or deleted after acceptance. |
| **Presentment Currency** | The ISO 4217 currency in which the end customer paid for the sale. |
| **Settlement Currency** | The ISO 4217 currency in which the merchant is owed funds and paid out. |
| **FX Quote** | A time-bounded exchange rate (`base` → `quote`) with an applied commercial spread, locked at the moment a cross-currency sale is accepted. |
| **Fee** | Platform commercial revenue deducted from a sale's settlement gross amount, computed deterministically at ingestion from the merchant's active fee schedule. |
| **Ledger Journal** | An atomic, append-only group of balanced `DEBIT` and `CREDIT` entries (`SUM(debits) == SUM(credits)` per `(journal_id, currency)`). |
| **Cut-Off** | The deterministic time boundary closing a settlement window and selecting eligible, unbatched sales for netting. |
| **Settlement Batch** | A netted aggregation of eligible sales for a single `(merchant_id, settlement_currency)` prepared for outbound disbursement (`LOCKED` → `PAID` or `REJECTED`). |
| **Reconciliation** | The independent, read-only audit process verifying financial invariants and surfacing operational anomalies. |
| **Ground Truth** | The external record of accepted (`201 Created`) sales stored by `traffic-simulator` to prove zero dropped, duplicated, or corrupted funds. |

---

## 4. Scope & Non-Goals (v1)

| In Scope (v1) | Explicitly Out of Scope (v1) |
| :--- | :--- |
| Single-step **Sale** ingestion, immutability, & detail inspection | Refunds, partial captures, chargebacks, disputes |
| **Merchants** (onboarding, bulk seed, blended fees, status gates) | KYC/AML document workflows, marketplace split payouts |
| **FX Rates** (TTL cache, singleflight, spread, failover, fault hooks) | FX hedging, multi-leg treasury swaps |
| **Double-Entry Ledger** & **Cut-Off Batch Settlement** | Real banking rails (ISO 20022, NACHA, SEPA), PCI-DSS/PAN handling |
| **Audit & Monitor** service + **Audit React Web UI** (`audit-ui`) | External ERP exports, tax withholding |
| **Traffic Simulator** (seeded load, chaos, SQLite ground truth) + **Simulator React Web UI** (`simulator-ui`) | Live production payment gateway traffic |

---

## 5. End-to-End Business Rules & Error Semantics

1. **Merchant Gate:** `SUSPENDED` merchants are rejected immediately on sale ingestion (`422 Unprocessable Entity`). `PAYOUT_HOLD` merchants continue accepting sales into `MERCHANT_PAYABLE` but are excluded from outbound batches.
2. **Fee Rule Immutability:** Updating a merchant's fee schedule or minimum payout threshold applies strictly to future sales and batches; historical ledger records are never retroactively altered.
3. **Non-Positive Net Rejection:** If computed `fee_minor >= settlement_gross_minor` (`net_merchant_minor <= 0`), the sale is rejected (`422`).
4. **Same-Currency Bypass:** Domestic sales (`presentment_currency == settlement_currency`) bypass FX resolution with `fx_quote_id = null` and `locked_rate = "1"`.
5. **Idempotency & Conflict Semantics:**
   - First valid capture for `(merchant_id, transaction_id)` → `201 Created`.
   - Exact replay with identical canonical SHA-256 `payload_hash` → `200 OK` (no duplicate ledger postings).
   - Conflicting replay with different `payload_hash` → `409 Conflict` (RFC 9457 Problem Details).
   - Same `transaction_id` across different `merchant_id` values is isolated → `201 Created`.
6. **Fail-Fast FX Availability:** Outages or stale/expired quotes (`expires_at < sale.created_at`) reject cross-currency ingestion with `503 Service Unavailable`.
7. **1:1 Active Settlement:** A `Sale` belongs to at most one active (`LOCKED` or `PAID`) `SettlementBatch`. Only when a batch is `REJECTED` and explicitly released via retry may its sales re-enter a new batch.
8. **Exact Ground-Truth Parity:** At the end of any valid simulation run, the sum of `201 Created` sales recorded by `traffic-simulator` (count and minor units per currency) matches `audit-monitor-service`'s ledger totals exactly.
9. **Standardized Errors (RFC 9457):** All HTTP error responses (`4xx`/`5xx`) conform to `contracts/common/problem-details.yaml`.

---

## 6. Financial Data Model, Chart of Accounts & Invariants

### 6.1 Core Tables (`settlement` schema — owned by `settlement_app`)

- **`sales`:** Immutable table keyed by UUIDv7 `id`, with `UNIQUE (merchant_id, transaction_id)`, canonical SHA-256 `payload_hash`, exact `int64` minor-unit amounts, optional `fx_quote_id`, `locked_rate`, and `created_at`. Protected by a PostgreSQL `BEFORE UPDATE OR DELETE` trigger raising an exception.
- **`ledger_entries`:** Append-only double-entry table grouped by `journal_id`, keyed with `account`, `currency`, `direction` (`DEBIT` / `CREDIT`), and positive `amount_minor` (`int64`). Protected by a PostgreSQL `BEFORE UPDATE OR DELETE` trigger raising an exception.
- **`settlement_batches`:** Tracks netted payout runs per `(merchant_id, settlement_currency)` through `LOCKED` → `PAID` or `REJECTED` (with `failure_reason` on rejection).
- **`settlement_batch_items`:** Links `sale_id` to `batch_id` with `is_active` boolean and partial unique index `uq_active_sale_settlement ON (sale_id) WHERE is_active = TRUE`. On retry of a `REJECTED` batch, `is_active` is flipped to `FALSE` without mutating `sales`.

### 6.2 Chart of Accounts

| Account | Normal Balance | Purpose |
| :--- | :--- | :--- |
| `CLEARING_RECEIVABLE` | Debit | Gross receivable captured from customer payments |
| `MERCHANT_PAYABLE:{merchant_id}` | Credit | Net funds owed to a specific merchant |
| `PLATFORM_FEE_REVENUE` | Credit | Platform blended fee revenue deducted from gross |
| `ROUNDING_VARIANCE` | Debit / Credit | Sub-cent rounding remainder from `ROUND_HALF_EVEN` conversions |
| `SETTLEMENT_OUTFLOW` | Credit | Outbound funds disbursed when a batch transitions to `PAID` |

### 6.3 Four Independent Audit Invariants

Verified by `audit-monitor-service` using Python `Decimal(ROUND_HALF_EVEN)`:

1. **Zero-Sum Ledger:** For every `(journal_id, currency)`, `SUM(DEBIT) == SUM(CREDIT)`.
2. **`MERCHANT_PAYABLE` Balance Integrity:** Each merchant's payable balance equals net credited sales minus `PAID` payout debits.
3. **1:1 Active Sale-to-Batch Mapping:** No `sale_id` appears in more than one active (`is_active = TRUE`) batch item.
4. **FX Quote Expiry Compliance:** Every cross-currency sale satisfies `fx_quote.expires_at >= sale.created_at`.

---

## 7. Authoritative Service API Endpoint Catalog

All internal ports sit on Docker network `settlement-net` and are proxied under `http://localhost:8080` by Caddy when `--profile ui` is active. Every service exposes `GET /health`.

### 7.1 `merchant-service` (`:8081`, Caddy `/api/merchants/*`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/v1/merchants` | Onboard a new merchant |
| `POST` | `/v1/merchants/bulk` | Bulk-seed merchants deterministically |
| `GET` | `/v1/merchants` | List merchants |
| `GET` | `/v1/merchants/{id}` | Retrieve merchant profile, rules, and status |
| `PATCH` | `/v1/merchants/{id}/rules` | Update fee schedule and `min_payout_minor` (future only) |
| `PATCH` | `/v1/merchants/{id}/status` | Transition status (`ACTIVE`, `SUSPENDED`, `PAYOUT_HOLD`) |
| `GET` | `/health` | Service health check |

### 7.2 `fx-service` (`:8082`, Caddy `/api/fx/*`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/v1/fx/quote?from=&to=` | Obtain a spread-adjusted, cached FX quote (singleflight) |
| `GET` | `/v1/fx/quotes/{quote_id}` | Fetch an immutable persisted quote snapshot |
| `GET` | `/v1/fx/rates` | List current cached rates |
| `DELETE` | `/v1/fx/admin/cache` | Flush Redis FX cache (stampede testing) |
| `PUT` | `/v1/fx/admin/faults` | Configure fault injection (outage 503, latency, failover) |
| `GET` | `/health` | Service health check |

### 7.3 `settlement-service` (`:8083`, Caddy `/api/settlement/*`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/v1/sales` | Ingest immutable sale and post double-entry journal (`201`/`200`/`409`/`422`/`503`) |
| `GET` | `/v1/sales` | Cursor-paginated sale search (UUIDv7 order + filters) |
| `GET` | `/v1/sales/{sale_id}` | Retrieve immutable sale and derived settlement status |
| `GET` | `/v1/merchants/{merchant_id}/sales/{transaction_id}` | Lookup sale by external business key |
| `GET` | `/v1/ledger/entries` | Query append-only ledger entries |
| `GET` | `/v1/ledger/balances` | Query aggregated account balances per currency |
| `POST` | `/v1/settlements/run` | Trigger parallel per-merchant netting up to `cutoff_at` |
| `GET` | `/v1/settlements/batches` | List settlement batches |
| `GET` | `/v1/settlements/batches/{batch_id}` | Inspect a specific settlement batch |
| `POST` | `/v1/settlements/batches/{batch_id}/retry` | Release items from a `REJECTED` batch for re-batching |
| `GET` | `/health` | Service health check |

### 7.4 `audit-monitor-service` (`:8084`, Caddy `/api/audit/*`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/v1/audit/reconcile` | Run independent invariant verification and persist report |
| `GET` | `/v1/audit/reconciliations` | List historical reconciliation reports |
| `GET` | `/v1/audit/reconciliations/{id}` | Retrieve a specific reconciliation report |
| `GET` | `/v1/audit/trace/sales/{sale_id}` | Return end-to-end lineage (Sale, FxQuote, Journal, Batch) |
| `GET` | `/v1/audit/alerts` | List stuck-state operational alerts |
| `PATCH` | `/v1/audit/alerts/{id}` | Acknowledge or update an alert |
| `GET` | `/v1/metrics/summary` | Retrieve KPI summary metrics |
| `GET` | `/v1/metrics/timeseries` | Retrieve time-series telemetry |
| `GET` | `/health` | Service health check |

### 7.5 `traffic-simulator` (`:8085`, Caddy `/api/sim/*`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/v1/sim/presets` | List YAML adversarial presets from `presets/` |
| `POST` | `/v1/sim/setup/merchants` | Seed merchants via `merchant-service` bulk endpoint |
| `POST` | `/v1/sim/runs` | Start a seeded simulation run |
| `GET` | `/v1/sim/runs` | List simulation runs |
| `GET` | `/v1/sim/runs/{run_id}` | Retrieve simulation run details |
| `POST` | `/v1/sim/runs/{run_id}/stop` | Stop an active simulation run |
| `GET` | `/v1/sim/runs/{run_id}/stream` | Stream live run telemetry over SSE |
| `POST` | `/v1/sim/runs/{run_id}/verify` | Verify SQLite ground truth against `audit-monitor-service` |
| `POST` | `/v1/sim/actions/settlement` | Proxy action to trigger `settlement-service` netting |
| `POST` | `/v1/sim/actions/faults` | Proxy action to toggle `fx-service` faults |
| `GET` | `/health` | Service health check |
