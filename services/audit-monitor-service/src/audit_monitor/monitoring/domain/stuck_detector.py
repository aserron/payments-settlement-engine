"""Pure stuck-state alert detector excluding PAYOUT_HOLD and sub-threshold balances."""

from collections import defaultdict
from datetime import datetime, timedelta
from decimal import ROUND_HALF_EVEN, Decimal, localcontext

from audit_monitor.monitoring.domain.models import (
    AlertCandidate,
    AlertSeverity,
    MerchantRule,
)
from audit_monitor.reconciliation.domain.models import BatchSnapshot, SaleSnapshot


def detect_stuck_alerts(
    *,
    now: datetime,
    unbatched_sales: list[SaleSnapshot],
    locked_batches: list[BatchSnapshot],
    merchants: dict[str, MerchantRule],
    cutoff_interval_seconds: int,
    overdue_locked_seconds: int,
) -> list[AlertCandidate]:
    """Identify genuinely stuck POSTED sales and overdue LOCKED settlement batches."""
    candidates: list[AlertCandidate] = []
    posted_threshold = now - timedelta(seconds=2 * cutoff_interval_seconds)
    locked_threshold = now - timedelta(seconds=overdue_locked_seconds)

    with localcontext() as ctx:
        ctx.rounding = ROUND_HALF_EVEN
        grouped: dict[tuple[str, str], list[SaleSnapshot]] = defaultdict(list)
        for sale in unbatched_sales:
            grouped[(sale.merchant_id, sale.settlement_currency)].append(sale)

        for (merchant_id, currency), sales in sorted(grouped.items()):
            oldest = min(s.created_at for s in sales)
            if oldest >= posted_threshold:
                continue

            merchant = merchants.get(merchant_id)
            if merchant is not None:
                if merchant.status == "PAYOUT_HOLD":
                    continue
                total_net = sum((Decimal(s.net_merchant_minor) for s in sales), Decimal(0))
                if total_net < Decimal(merchant.min_payout_minor):
                    continue
            else:
                total_net = sum((Decimal(s.net_merchant_minor) for s in sales), Decimal(0))

            candidates.append(
                AlertCandidate(
                    dedup_key=f"STUCK_POSTED_SALES:{merchant_id}:{currency}",
                    code="STUCK_POSTED_SALES",
                    severity=AlertSeverity.WARNING,
                    message=(
                        f"{len(sales)} POSTED sale(s) totaling {total_net} {currency} "
                        f"for merchant '{merchant_id}' have remained unbatched since "
                        f"{oldest.isoformat()} (>2x cutoff)."
                    ),
                    entity_id=f"{merchant_id}:{currency}",
                )
            )

    for batch in sorted(locked_batches, key=lambda b: str(b.id)):
        if batch.status == "LOCKED" and batch.created_at < locked_threshold:
            candidates.append(
                AlertCandidate(
                    dedup_key=f"OVERDUE_LOCKED_BATCH:{batch.id}",
                    code="OVERDUE_LOCKED_BATCH",
                    severity=AlertSeverity.CRITICAL,
                    message=(
                        f"Batch '{batch.id}' for merchant '{batch.merchant_id}' "
                        f"({batch.total_net_minor} {batch.currency}) has been LOCKED since "
                        f"{batch.created_at.isoformat()}."
                    ),
                    entity_id=str(batch.id),
                )
            )

    return candidates
