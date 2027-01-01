"""Application service providing KPI summary and time-series telemetry."""

from datetime import UTC, datetime, timedelta

from audit_monitor.monitoring.domain.models import MetricsSummary, MetricsTimeseries
from audit_monitor.monitoring.domain.ports import AlertRepositoryPort, MonitoringReadPort
from audit_monitor.shared.domain.clock import ClockPort
from audit_monitor.shared.domain.errors import DomainError

_BUCKET_SECONDS: dict[str, int] = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "1h": 3600,
    "1d": 86400,
}


def _parse_rfc3339(raw: str, field: str) -> datetime:
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)
    except ValueError as exc:
        raise DomainError.bad_request(
            "INVALID_TIMESTAMP",
            f"Parameter '{field}' must be a valid RFC 3339 UTC timestamp.",
        ) from exc


class MetricsService:
    """Computes read-only KPI summaries and bucketed timeseries metrics."""

    def __init__(
        self,
        *,
        reader: MonitoringReadPort,
        alert_repo: AlertRepositoryPort,
        clock: ClockPort,
    ) -> None:
        self._reader = reader
        self._alert_repo = alert_repo
        self._clock = clock

    def get_summary(self) -> MetricsSummary:
        return MetricsSummary(
            total_sales=self._reader.get_total_sales(),
            open_alerts=self._alert_repo.count_open_alerts(),
            last_reconciliation_passed=self._reader.get_last_reconciliation_passed(),
            volumes_by_currency=tuple(self._reader.get_volumes_by_currency()),
        )

    def get_timeseries(
        self,
        *,
        from_raw: str | None = None,
        to_raw: str | None = None,
        bucket: str = "1m",
    ) -> MetricsTimeseries:
        bucket_seconds = _BUCKET_SECONDS.get(bucket)
        if bucket_seconds is None:
            raise DomainError.bad_request(
                "INVALID_BUCKET",
                "Bucket must be one of: 1m, 5m, 15m, 1h, 1d.",
            )

        now = self._clock.now()
        to_dt = _parse_rfc3339(to_raw, "to") if to_raw else now
        from_dt = _parse_rfc3339(from_raw, "from") if from_raw else to_dt - timedelta(hours=1)
        if from_dt >= to_dt:
            raise DomainError.bad_request(
                "INVALID_TIME_RANGE",
                "Parameter 'from' must be strictly earlier than 'to'.",
            )

        points = self._reader.get_timeseries(from_dt, to_dt, bucket_seconds)
        return MetricsTimeseries(bucket=bucket, points=tuple(points))
