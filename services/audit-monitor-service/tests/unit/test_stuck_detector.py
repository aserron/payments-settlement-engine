"""Unit tests for stuck-state alert detector (no false positives on hold/low balance)."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from audit_monitor.monitoring.domain.models import AlertSeverity, MerchantRule
from audit_monitor.monitoring.domain.stuck_detector import detect_stuck_alerts
from audit_monitor.reconciliation.domain.models import BatchSnapshot, SaleSnapshot

NOW = datetime(2027, 1, 1, 12, 0, 0, tzinfo=UTC)


def _sale(merchant_id: str, net_minor: int, age_seconds: int) -> SaleSnapshot:
    return SaleSnapshot(
        id=uuid4(),
        merchant_id=merchant_id,
        presentment_currency="USD",
        settlement_currency="USD",
        settlement_gross_minor=net_minor,
        fee_minor=0,
        net_merchant_minor=net_minor,
        fx_quote_id=None,
        locked_rate="1",
        created_at=NOW - timedelta(seconds=age_seconds),
    )


def test_detects_stuck_posted_and_excludes_hold_subthreshold_and_fresh() -> None:
    unbatched = [
        _sale("mrc_stuck", 5000, age_seconds=700),  # > 2x 300s, ACTIVE, >= min_payout
        _sale("mrc_hold", 5000, age_seconds=900),  # PAYOUT_HOLD -> ignored
        _sale("mrc_low", 500, age_seconds=900),  # below min_payout 2000 -> ignored
        _sale("mrc_fresh", 5000, age_seconds=200),  # < 2x 300s -> ignored
    ]
    merchants = {
        "mrc_stuck": MerchantRule("mrc_stuck", "ACTIVE", 1000),
        "mrc_hold": MerchantRule("mrc_hold", "PAYOUT_HOLD", 0),
        "mrc_low": MerchantRule("mrc_low", "ACTIVE", 2000),
        "mrc_fresh": MerchantRule("mrc_fresh", "ACTIVE", 100),
    }

    alerts = detect_stuck_alerts(
        now=NOW,
        unbatched_sales=unbatched,
        locked_batches=[],
        merchants=merchants,
        cutoff_interval_seconds=300,
        overdue_locked_seconds=300,
    )
    assert len(alerts) == 1
    assert alerts[0].code == "STUCK_POSTED_SALES"
    assert alerts[0].severity == AlertSeverity.WARNING
    assert alerts[0].entity_id == "mrc_stuck:USD"


def test_detects_overdue_locked_batch() -> None:
    overdue = BatchSnapshot(
        id=uuid4(),
        merchant_id="mrc_001",
        currency="USD",
        item_count=2,
        total_net_minor=4000,
        status="LOCKED",
        failure_reason=None,
        cutoff_at=NOW - timedelta(seconds=600),
        created_at=NOW - timedelta(seconds=400),
        updated_at=NOW - timedelta(seconds=400),
    )
    fresh = BatchSnapshot(
        id=uuid4(),
        merchant_id="mrc_002",
        currency="USD",
        item_count=1,
        total_net_minor=1000,
        status="LOCKED",
        failure_reason=None,
        cutoff_at=NOW - timedelta(seconds=60),
        created_at=NOW - timedelta(seconds=60),
        updated_at=NOW - timedelta(seconds=60),
    )

    alerts = detect_stuck_alerts(
        now=NOW,
        unbatched_sales=[],
        locked_batches=[overdue, fresh],
        merchants={},
        cutoff_interval_seconds=300,
        overdue_locked_seconds=300,
    )
    assert len(alerts) == 1
    assert alerts[0].code == "OVERDUE_LOCKED_BATCH"
    assert alerts[0].severity == AlertSeverity.CRITICAL
    assert alerts[0].entity_id == str(overdue.id)
