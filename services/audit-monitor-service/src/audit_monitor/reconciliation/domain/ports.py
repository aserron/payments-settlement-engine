"""Outbound ports for reconciliation."""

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


class SettlementReadPort(Protocol):
    def list_sales(self) -> list[SaleSnapshot]: ...

    def list_ledger_entries(self) -> list[LedgerEntrySnapshot]: ...

    def list_batches(self) -> list[BatchSnapshot]: ...

    def list_batch_items(self) -> list[BatchItemSnapshot]: ...


class ReconciliationRepositoryPort(Protocol):
    def save_report(self, report: ReconciliationReport) -> None: ...

    def get_report(self, report_id: UUID) -> ReconciliationReport | None: ...

    def list_reports(
        self, before_id: UUID | None, limit: int
    ) -> list[ReconciliationReport]: ...


class FxQuoteClientPort(Protocol):
    def get_quote(self, quote_id: str) -> FxQuoteSnapshot | None: ...
