"""Application service orchestrating independent financial invariant reconciliation."""

from uuid import UUID

from audit_monitor.reconciliation.domain.invariants import evaluate_all_invariants
from audit_monitor.reconciliation.domain.models import FxQuoteSnapshot, ReconciliationReport
from audit_monitor.reconciliation.domain.ports import (
    FxQuoteClientPort,
    ReconciliationRepositoryPort,
    SettlementReadPort,
)
from audit_monitor.shared.domain.clock import ClockPort
from audit_monitor.shared.domain.cursor import decode_uuid_cursor, encode_uuid_cursor
from audit_monitor.shared.domain.errors import DomainError
from audit_monitor.shared.domain.uuidv7 import generate_uuidv7

DEFAULT_LIMIT = 50
MAX_LIMIT = 200


class ReconciliationService:
    """Runs, persists, and queries independent reconciliation reports."""

    def __init__(
        self,
        *,
        settlement_reader: SettlementReadPort,
        report_repository: ReconciliationRepositoryPort,
        fx_client: FxQuoteClientPort,
        clock: ClockPort,
    ) -> None:
        self._settlement_reader = settlement_reader
        self._report_repository = report_repository
        self._fx_client = fx_client
        self._clock = clock

    def run_reconciliation(self) -> ReconciliationReport:
        """Evaluate all four invariants against current settlement state and persist report."""
        sales = self._settlement_reader.list_sales()
        entries = self._settlement_reader.list_ledger_entries()
        batches = self._settlement_reader.list_batches()
        batch_items = self._settlement_reader.list_batch_items()

        quote_ids = sorted(
            {
                sale.fx_quote_id
                for sale in sales
                if sale.presentment_currency != sale.settlement_currency and sale.fx_quote_id
            }
        )
        fx_quotes: dict[str, FxQuoteSnapshot] = {}
        for quote_id in quote_ids:
            quote = self._fx_client.get_quote(quote_id)
            if quote is not None:
                fx_quotes[quote_id] = quote

        zero_sum, payable, sale_batch_1to1, fx_expiry = evaluate_all_invariants(
            sales=sales,
            entries=entries,
            batches=batches,
            batch_items=batch_items,
            fx_quotes=fx_quotes,
        )
        now = self._clock.now()
        passed = (
            zero_sum.passed
            and payable.passed
            and sale_batch_1to1.passed
            and fx_expiry.passed
        )
        report = ReconciliationReport(
            id=generate_uuidv7(int(now.timestamp() * 1000)),
            passed=passed,
            zero_sum_ledger=zero_sum,
            merchant_payable_integrity=payable,
            active_sale_batch_1to1=sale_batch_1to1,
            fx_quote_expiry_compliance=fx_expiry,
            created_at=now,
        )
        self._report_repository.save_report(report)
        return report

    def list_reconciliations(
        self,
        *,
        cursor: str | None = None,
        limit: int | None = None,
    ) -> tuple[list[ReconciliationReport], str | None]:
        """Return newest-first cursor-paginated reconciliation reports."""
        resolved_limit = DEFAULT_LIMIT if limit is None else limit
        if resolved_limit < 1 or resolved_limit > MAX_LIMIT:
            raise DomainError.bad_request(
                "INVALID_LIMIT",
                f"Limit must be between 1 and {MAX_LIMIT}.",
            )

        before_id = decode_uuid_cursor(cursor)
        rows = self._report_repository.list_reports(before_id=before_id, limit=resolved_limit + 1)
        has_next = len(rows) > resolved_limit
        items = rows[:resolved_limit] if has_next else rows
        next_cursor = encode_uuid_cursor(items[-1].id) if has_next and items else None
        return items, next_cursor

    def get_reconciliation(self, report_id: UUID) -> ReconciliationReport:
        """Retrieve a single reconciliation report by UUID or raise 404."""
        report = self._report_repository.get_report(report_id)
        if report is None:
            raise DomainError.not_found(
                "RECONCILIATION_NOT_FOUND",
                f"Reconciliation report '{report_id}' was not found.",
            )
        return report
