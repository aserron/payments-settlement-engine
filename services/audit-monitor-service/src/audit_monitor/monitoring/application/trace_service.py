"""End-to-end sale lineage tracing service."""

from datetime import UTC
from uuid import UUID

from audit_monitor.monitoring.domain.models import SaleTrace
from audit_monitor.monitoring.domain.ports import MonitoringReadPort
from audit_monitor.reconciliation.domain.ports import FxQuoteClientPort
from audit_monitor.shared.domain.errors import DomainError


class SaleTraceService:
    """Aggregates immutable Sale, FX Quote snapshot, Ledger entries, and Batch history."""

    def __init__(
        self,
        *,
        reader: MonitoringReadPort,
        fx_client: FxQuoteClientPort,
    ) -> None:
        self._reader = reader
        self._fx_client = fx_client

    def trace_sale(self, sale_id: UUID) -> SaleTrace:
        sale = self._reader.find_sale_with_status(sale_id)
        if sale is None:
            raise DomainError.not_found(
                "SALE_NOT_FOUND",
                f"Sale '{sale_id}' was not found.",
            )

        fx_quote: dict[str, object] | None = None
        fx_quote_id = sale.get("fx_quote_id")
        if isinstance(fx_quote_id, str) and fx_quote_id:
            quote = self._fx_client.get_quote(fx_quote_id)
            if quote is not None:
                fx_quote = {
                    "quote_id": quote.quote_id,
                    "base_currency": quote.base_currency,
                    "quote_currency": quote.quote_currency,
                    "effective_rate": quote.effective_rate,
                    "quoted_at": quote.quoted_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
                    "expires_at": (
                        quote.expires_at.astimezone(UTC).isoformat().replace("+00:00", "Z")
                    ),
                }

        entries = self._reader.list_trace_ledger_entries(sale_id)
        batches = self._reader.list_sale_batch_history(sale_id)

        return SaleTrace(
            sale_id=sale_id,
            sale=sale,
            fx_quote=fx_quote,
            ledger_entries=tuple(entries),
            batch_history=tuple(batches),
        )
