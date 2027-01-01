"""Application service managing stuck-state alert detection and lifecycle transitions."""

from datetime import timedelta
from uuid import UUID

from audit_monitor.monitoring.domain.models import (
    Alert,
    AlertSeverity,
    AlertStatus,
    AlertTransitionOutcome,
    MerchantRule,
)
from audit_monitor.monitoring.domain.ports import (
    AlertRepositoryPort,
    MerchantClientPort,
    MonitoringReadPort,
)
from audit_monitor.monitoring.domain.stuck_detector import detect_stuck_alerts
from audit_monitor.shared.domain.clock import ClockPort
from audit_monitor.shared.domain.errors import DomainError


class AlertService:
    """Detects stuck operational states, persists alerts, and manages status transitions."""

    def __init__(
        self,
        *,
        reader: MonitoringReadPort,
        alert_repo: AlertRepositoryPort,
        merchant_client: MerchantClientPort,
        clock: ClockPort,
        cutoff_interval_seconds: int = 300,
        overdue_locked_seconds: int = 300,
    ) -> None:
        self._reader = reader
        self._alert_repo = alert_repo
        self._merchant_client = merchant_client
        self._clock = clock
        self._cutoff_interval_seconds = cutoff_interval_seconds
        self._overdue_locked_seconds = overdue_locked_seconds

    def evaluate_alerts(self) -> list[Alert]:
        """Evaluate stuck operational rules under a serialized advisory lock and snapshot."""
        with self._alert_repo.try_with_sync_lock() as acquired:
            if acquired:
                now = self._clock.now()
                with self._reader.open_monitoring_snapshot() as snap:
                    unbatched = snap.list_unbatched_sales()
                    locked = snap.list_locked_batches()

                posted_cutoff = now - timedelta(seconds=2 * self._cutoff_interval_seconds)
                candidate_merchants = sorted(
                    {s.merchant_id for s in unbatched if s.created_at < posted_cutoff}
                )
                merchants: dict[str, MerchantRule] = {}
                for merchant_id in candidate_merchants:
                    rule = self._merchant_client.get_merchant(merchant_id)
                    if rule is not None:
                        merchants[merchant_id] = rule

                candidates = detect_stuck_alerts(
                    now=now,
                    unbatched_sales=unbatched,
                    locked_batches=locked,
                    merchants=merchants,
                    cutoff_interval_seconds=self._cutoff_interval_seconds,
                    overdue_locked_seconds=self._overdue_locked_seconds,
                )
                self._alert_repo.sync_alerts(candidates, now)

        return self._alert_repo.list_alerts()

    def list_alerts(
        self,
        *,
        status: AlertStatus | None = None,
        severity: AlertSeverity | None = None,
    ) -> list[Alert]:
        """Pure read-only alert query with zero write side effects."""
        return self._alert_repo.list_alerts(status=status, severity=severity)

    def update_alert(
        self,
        *,
        alert_id: UUID,
        status: AlertStatus,
        note: str | None = None,
    ) -> Alert:
        result = self._alert_repo.transition_alert(
            alert_id=alert_id,
            status=status,
            note=note,
            updated_at=self._clock.now(),
        )
        if result.outcome == AlertTransitionOutcome.NOT_FOUND:
            raise DomainError.not_found(
                "ALERT_NOT_FOUND",
                f"Alert '{alert_id}' was not found.",
            )
        if result.outcome == AlertTransitionOutcome.ALREADY_RESOLVED or result.alert is None:
            raise DomainError.unprocessable(
                "INVALID_ALERT_TRANSITION",
                "Resolved alerts cannot transition back to OPEN or ACKNOWLEDGED.",
            )
        return result.alert
