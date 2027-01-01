# Payments Settlement Engine — Business Problem & Domain Specification

## 1. Executive Summary & Dual Mandate

Modern payment gateways and acquiring platforms face a fundamental operational challenge: **authorization is fast and ephemeral, while settlement is slow, legally binding, and unforgiving of error.**

`payments-settlement-engine` models a real-world slice of a fintech payment gateway and banking settlement core. It solves the downstream problem of turning raw, asynchronous, multi-currency merchant sales into **immutable, double-entry accounting records, netted settlement batches, and auditable payouts**—continuously verified under realistic and adversarial traffic.

Beyond modeling real fintech operations, this repository carries a **dual mandate**: it is intentionally engineered as a **complex polyglot monorepo** designed for AI coding agent research, SWE-bench-style evaluation, and long-horizon software engineering benchmarks. Every business rule is chosen to require reasoning across multiple programming languages, distinct bounded contexts, strict financial invariants, and distant code paths where local, single-file patches fail.

---

## 2. The Business Problem

In commerce and digital payments, accepting a customer's payment (`Sale`) does not immediately put usable money in a merchant's bank account. Between the moment a customer pays and the moment funds settle to the merchant, a platform must solve six interconnected business problems:

### 2.1 Financial Immutability & Idempotency

Network retries, client timeouts, and upstream replays guarantee that the same payment event will be delivered more than once.

* **The Risk:** Processing a duplicate sale double-credits the merchant and drains platform funds. Conversely, silently overwriting an existing sale destroys the audit trail.
* **The Requirement:** Every commercial capture identified by `(merchant_id, transaction_id)` must be treated as an **immutable financial fact**. Exact replays must return the original outcome (`200 OK`) without re-executing ledger postings. Conflicting replays attempting to alter amount or currency for the same business key must be hard-rejected (`409 Conflict`).

### 2.2 Exact Multi-Currency Valuation & FX Exposure

Customers often pay in a **Presentment Currency** (e.g., `EUR`) that differs from the merchant's **Settlement Currency** (e.g., `USD` or `UYU`).

* **The Risk:** Using floating-point arithmetic introduces sub-cent drift that breaks accounting balances over millions of transactions. Using expired or unavailable exchange rates exposes the platform to silent FX losses or thundering-herd outages against upstream rate providers.
* **The Requirement:** All money must be represented in exact ISO 4217 minor units (`int64`) with deterministic **half-even (banker's rounding)**. Cross-currency sales must lock a time-bounded **FX Quote** with an explicit commercial spread. If rates are unavailable or stale, the engine must **fail fast** rather than guess.

### 2.3 Double-Entry Accounting Integrity

A simple mutable `merchant.balance += amount` column is unacceptable in regulated fintech. If a crash, bug, or manual adjustment occurs, there is no way to prove where funds came from or where they went.

* **The Risk:** Silent balance drift, orphaned fees, unexplainable rounding losses, and failed financial audits.
* **The Requirement:** Every movement of value must be recorded as an immutable, append-only **Ledger Journal** where total debits strictly equal total credits ($\sum \text{Debits} = \sum \text{Credits}$) per currency. Sub-cent rounding remainders must be explicitly booked to a dedicated `ROUNDING_VARIANCE` account.

### 2.4 Controlled Settlement, Cut-Offs & Payout Risk

Merchants cannot be wired money per individual transaction due to banking rail fees, operational cut-off windows, and risk controls.

* **The Risk:** Paying out below minimum thresholds wastes rail fees; paying out merchants under compliance review (`PAYOUT_HOLD`) creates irrecoverable losses; bank rejections after submission can cause double-payouts if state transitions are poorly isolated.
* **The Requirement:** Sales must be netted periodically against a deterministic **Cut-Off** timestamp per `(merchant_id, settlement_currency)`. Merchants on `PAYOUT_HOLD` continue accepting sales into `MERCHANT_PAYABLE` but are excluded from outbound batches. Sub-threshold balances roll over automatically. Failed/rejected batches must allow clean retries without ever mutating the underlying `Sale` record.

### 2.5 Independent Auditability & Observability

The system that moves money cannot be the sole judge of whether the money moved correctly.

* **The Risk:** A latent bug in the transactional core can corrupt both the business tables and its own internal summary metrics simultaneously.
* **The Requirement:** A separate, read-only **Audit & Monitor** boundary must independently verify financial invariants (zero-sum ledger, payable balance integrity, 1:1 active sale-to-batch mapping, FX quote expiry compliance) and detect stuck operational states without false positives on held or sub-threshold merchants.

### 2.6 Deterministic Stress & Ground-Truth Verification

Real-world settlement failures emerge under skew, concurrency, and partial outages—not single happy-path requests.

* **The Risk:** Passing unit tests while failing under Zipf merchant contention, FX cache-expiry stampedes, or concurrent duplicate storms.
* **The Requirement:** An external **Traffic Simulator** with its own independent persistence must generate reproducible, seeded adversarial workloads and perform **ground-truth reconciliation**, comparing every accepted sale against the core ledger to the exact minor unit.

---

## 3. Ubiquitous Business Language

Every service, schema, API contract, and UI in the repository must adhere strictly to this glossary:

| Term | Business Definition |
| :--- | :--- |
| **Merchant** | A commercial counterparty onboarded with a settlement currency, blended fee schedule (`bps` + fixed minor units), minimum payout threshold, and operational status (`ACTIVE`, `SUSPENDED`, `PAYOUT_HOLD`). |
| **Sale** | An immutable, finalized commercial capture identified externally by `(merchant_id, transaction_id)` and internally by a time-ordered UUIDv7 `id`. Once accepted, it can never be updated or deleted. |
| **Presentment Currency** | The ISO 4217 currency in which the end customer paid for the sale. |
| **Settlement Currency** | The ISO 4217 currency in which the merchant is owed funds and paid out. |
| **FX Quote** | A time-bounded exchange rate (`base` $\rightarrow$ `quote`) with an applied commercial spread, locked at the moment a cross-currency sale is accepted. |
| **Fee** | Platform commercial revenue deducted from a sale's settlement gross amount, computed deterministically at ingestion time from the merchant's active fee schedule. |
| **Ledger Journal** | An atomic, append-only group of balanced `DEBIT` and `CREDIT` entries ($\sum \text{Debits} = \sum \text{Credits}$ per currency) recording movements across clearing, payable, fee, rounding, and payout accounts. |
| **Cut-Off** | The deterministic time boundary that closes a settlement window and selects eligible, unbatched sales for netting. |
| **Settlement Batch** | A netted aggregation of eligible sales for a single `(merchant_id, settlement_currency)` prepared for outbound disbursement (`LOCKED` $\rightarrow$ `PAID` or `REJECTED`). |
| **Reconciliation** | The independent, read-only audit process verifying financial invariants and surfacing operational anomalies. |
| **Ground Truth** | The external record of accepted (`201 Created`) sales stored by the Traffic Simulator to prove zero dropped, duplicated, or corrupted funds. |

---

## 4. Scope & Non-Goals (v1)

| In Scope (v1) | Explicitly Out of Scope (v1) |
| :--- | :--- |
| Single-step **Sale** ingestion, immutability, & detail inspection | Refunds, partial captures, chargebacks, disputes |
| **Merchants** (onboarding, bulk seed, blended fees, status gates) | KYC/AML document workflows, marketplace split payouts |
| **FX Rates** (TTL cache, single-flight, spread, failover, fault hooks) | FX hedging, multi-leg treasury swaps |
| **Double-Entry Ledger** & **Cut-Off Batch Settlement** | Real banking rails (ISO 20022, NACHA, SEPA), PCI-DSS/PAN handling |
| **Audit & Monitor** service + **Audit React Web UI** | External ERP exports, tax withholding |
| **Traffic Simulator** (seeded load, chaos, SQLite ground truth) + **Simulator React Web UI** | Live production payment gateway traffic |

---

## 5. End-to-End Business Rules & Acceptance Guarantees

1. **Merchant Gate:** `SUSPENDED` merchants are rejected immediately on sale ingestion (`422`). `PAYOUT_HOLD` merchants continue accepting sales into `MERCHANT_PAYABLE` but are excluded from outbound batches.
2. **Fee Rule Immutability:** Updating a merchant's fee schedule or minimum payout threshold applies strictly to future sales and batches; historical ledger records are never retroactively altered.
3. **Non-Positive Net Rejection:** If computed `fee_minor >= settlement_gross_minor`, the sale is rejected (`422`).
4. **Same-Currency Bypass:** Domestic sales (`presentment_currency == settlement_currency`) bypass FX resolution with `fx_quote_id = null` and `locked_rate = 1`.
5. **1:1 Active Settlement:** A `Sale` may belong to at most one active (`LOCKED` or `PAID`) `SettlementBatch`. Only when a batch is `REJECTED` and explicitly released/retried may its sales re-enter a new batch.
6. **Exact Ground-Truth Parity:** At the end of any valid simulation run, the sum of `201 Created` sales recorded by `traffic-simulator` (count and minor units per currency) must match `audit-monitor-service`'s ledger totals exactly.
