"""Outbound ports for reconciliation."""

from contextlib import AbstractContextManager
from typing import Protocol
from uuid import UUID

from audit_monitor.reconciliation.domain.models import (
    BatchItemSnapshot,
    BatchSnapshot,
    FxQuoteSnapshot,
    LedgerEntrySnapshot,
    ReconciliationReport,
    SaleSnapshot,
)


class SettlementSnapshotSession(Protocol):
    """Consistent read-only snapshot view across settlement tables."""

    def list_sales(self) -> list[SaleSnapshot]: ...

    def list_ledger_entries(self) -> list[LedgerEntrySnapshot]: ...

    def list_batches(self) -> list[BatchSnapshot]: ...

    def list_batch_items(self) -> list[BatchItemSnapshot]: ...


class SettlementReadPort(Protocol):
    def open_snapshot(self) -> AbstractContextManager[SettlementSnapshotSession]: ...


class ReconciliationRepositoryPort(Protocol):
    def save_report(self, report: ReconciliationReport) -> None: ...

    def get_report(self, report_id: UUID) -> ReconciliationReport | None: ...

    def list_reports(self, before_id: UUID | None, limit: int) -> list[ReconciliationReport]: ...


class FxQuoteClientPort(Protocol):
    def get_quote(self, quote_id: str) -> FxQuoteSnapshot | None: ...
