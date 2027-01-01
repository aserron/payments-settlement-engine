"""Outbound ports for sale trace, stuck-state detection, alerts, and telemetry."""

from contextlib import AbstractContextManager
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from audit_monitor.monitoring.domain.models import (
    Alert,
    AlertCandidate,
    AlertSeverity,
    AlertStatus,
    AlertTransitionResult,
    CurrencyVolume,
    MerchantRule,
    TimeseriesPoint,
)
from audit_monitor.reconciliation.domain.models import BatchSnapshot, SaleSnapshot


class MonitoringSnapshotSession(Protocol):
    """Consistent read-only snapshot of operational queues for stuck-state detection."""

    def list_unbatched_sales(self) -> list[SaleSnapshot]: ...

    def list_locked_batches(self) -> list[BatchSnapshot]: ...


class MonitoringReadPort(Protocol):
    def find_sale_with_status(self, sale_id: UUID) -> dict[str, Any] | None: ...

    def list_trace_ledger_entries(self, sale_id: UUID) -> list[dict[str, Any]]: ...

    def list_sale_batch_history(self, sale_id: UUID) -> list[dict[str, Any]]: ...

    def open_monitoring_snapshot(self) -> AbstractContextManager[MonitoringSnapshotSession]: ...

    def get_total_sales(self) -> int: ...

    def get_volumes_by_currency(self) -> list[CurrencyVolume]: ...

    def get_last_reconciliation_passed(self) -> bool | None: ...

    def get_timeseries(
        self, from_dt: datetime, to_dt: datetime, bucket_seconds: int
    ) -> list[TimeseriesPoint]: ...


class AlertRepositoryPort(Protocol):
    def try_with_sync_lock(self) -> AbstractContextManager[bool]: ...

    def sync_alerts(self, candidates: list[AlertCandidate], now: datetime) -> None: ...

    def list_alerts(
        self,
        *,
        status: AlertStatus | None = None,
        severity: AlertSeverity | None = None,
    ) -> list[Alert]: ...

    def count_open_alerts(self) -> int: ...

    def get_alert(self, alert_id: UUID) -> Alert | None: ...

    def transition_alert(
        self,
        *,
        alert_id: UUID,
        status: AlertStatus,
        note: str | None,
        updated_at: datetime,
    ) -> AlertTransitionResult: ...


class MerchantClientPort(Protocol):
    def get_merchant(self, merchant_id: str) -> MerchantRule | None: ...
