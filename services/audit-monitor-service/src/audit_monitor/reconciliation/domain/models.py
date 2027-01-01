"""Pure domain models for financial invariant reconciliation."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True)
class InvariantResult:
    passed: bool
    violation_count: int
    details: tuple[str, ...] = ()


@dataclass(frozen=True)
class ReconciliationReport:
    id: UUID
    passed: bool
    zero_sum_ledger: InvariantResult
    merchant_payable_integrity: InvariantResult
    active_sale_batch_1to1: InvariantResult
    fx_quote_expiry_compliance: InvariantResult
    created_at: datetime


@dataclass(frozen=True)
class SaleSnapshot:
    id: UUID
    merchant_id: str
    presentment_currency: str
    settlement_currency: str
    settlement_gross_minor: int
    fee_minor: int
    net_merchant_minor: int
    fx_quote_id: str | None
    locked_rate: str
    created_at: datetime


@dataclass(frozen=True)
class LedgerEntrySnapshot:
    id: UUID
    journal_id: UUID
    account: str
    currency: str
    direction: str
    amount_minor: int
    reference_id: str | None
    created_at: datetime


@dataclass(frozen=True)
class BatchSnapshot:
    id: UUID
    merchant_id: str
    currency: str
    item_count: int
    total_net_minor: int
    status: str
    failure_reason: str | None
    cutoff_at: datetime
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class BatchItemSnapshot:
    id: UUID
    batch_id: UUID
    sale_id: UUID
    net_merchant_minor: int
    is_active: bool
    created_at: datetime
    released_at: datetime | None


@dataclass(frozen=True)
class FxQuoteSnapshot:
    quote_id: str
    base_currency: str
    quote_currency: str
    effective_rate: str
    quoted_at: datetime
    expires_at: datetime
