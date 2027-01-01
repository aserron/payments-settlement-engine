"""FastAPI router for sale trace, alerts, and telemetry metrics."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from audit_monitor.monitoring.application.alert_service import AlertService
from audit_monitor.monitoring.application.metrics_service import MetricsService
from audit_monitor.monitoring.application.trace_service import SaleTraceService
from audit_monitor.monitoring.domain.models import Alert, AlertSeverity, AlertStatus
from audit_monitor.shared.domain.errors import DomainError

router = APIRouter(tags=["Monitoring"])


def _iso_utc(dt: datetime) -> str:
    aware = dt.astimezone(UTC) if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return aware.isoformat().replace("+00:00", "Z")


class SaleTraceDto(BaseModel):
    sale_id: str
    sale: dict[str, Any]
    fx_quote: dict[str, Any] | None
    ledger_entries: list[dict[str, Any]]
    batch_history: list[dict[str, Any]]


class AlertDto(BaseModel):
    id: str
    code: str
    severity: AlertSeverity
    status: AlertStatus
    message: str
    entity_id: str | None
    created_at: str
    updated_at: str

    @classmethod
    def from_domain(cls, alert: Alert) -> "AlertDto":
        return cls(
            id=str(alert.id),
            code=alert.code,
            severity=alert.severity,
            status=alert.status,
            message=alert.message,
            entity_id=alert.entity_id,
            created_at=_iso_utc(alert.created_at),
            updated_at=_iso_utc(alert.updated_at),
        )


class AlertListDto(BaseModel):
    items: list[AlertDto]


class UpdateAlertRequestDto(BaseModel):
    status: AlertStatus
    note: str | None = Field(default=None, max_length=500)


class CurrencyVolumeDto(BaseModel):
    currency: str
    gross_minor: int
    net_minor: int


class MetricsSummaryDto(BaseModel):
    total_sales: int
    open_alerts: int
    last_reconciliation_passed: bool | None
    volumes_by_currency: list[CurrencyVolumeDto]


class TimeseriesPointDto(BaseModel):
    timestamp: str
    sales_count: int
    settled_count: int


class MetricsTimeseriesDto(BaseModel):
    bucket: str
    points: list[TimeseriesPointDto]


def _parse_uuid(value: str, field: str) -> UUID:
    try:
        return UUID(value)
    except ValueError as exc:
        raise DomainError.bad_request(
            "INVALID_UUID",
            f"Parameter '{field}' must be a valid UUID.",
        ) from exc


@router.get("/v1/audit/trace/sales/{sale_id}", response_model=SaleTraceDto)
def trace_sale(request: Request, sale_id: str) -> SaleTraceDto:
    parsed_id = _parse_uuid(sale_id, "sale_id")
    svc: SaleTraceService = request.app.state.trace_service
    trace = svc.trace_sale(parsed_id)
    return SaleTraceDto(
        sale_id=str(trace.sale_id),
        sale=trace.sale,
        fx_quote=trace.fx_quote,
        ledger_entries=list(trace.ledger_entries),
        batch_history=list(trace.batch_history),
    )


@router.get("/v1/audit/alerts", response_model=AlertListDto)
def list_alerts(
    request: Request,
    status: str | None = Query(default=None),
    severity: str | None = Query(default=None),
) -> AlertListDto:
    parsed_status: AlertStatus | None = None
    if status is not None and status != "":
        try:
            parsed_status = AlertStatus(status)
        except ValueError as exc:
            raise DomainError.bad_request(
                "INVALID_ALERT_STATUS",
                "Status must be one of: OPEN, ACKNOWLEDGED, RESOLVED.",
            ) from exc

    parsed_severity: AlertSeverity | None = None
    if severity is not None and severity != "":
        try:
            parsed_severity = AlertSeverity(severity)
        except ValueError as exc:
            raise DomainError.bad_request(
                "INVALID_ALERT_SEVERITY",
                "Severity must be one of: WARNING, CRITICAL.",
            ) from exc

    svc: AlertService = request.app.state.alert_service
    alerts = svc.list_alerts(status=parsed_status, severity=parsed_severity)
    return AlertListDto(items=[AlertDto.from_domain(a) for a in alerts])


@router.post("/v1/audit/alerts/evaluate", response_model=AlertListDto)
def evaluate_alerts(request: Request) -> AlertListDto:
    svc: AlertService = request.app.state.alert_service
    alerts = svc.evaluate_alerts()
    return AlertListDto(items=[AlertDto.from_domain(a) for a in alerts])


@router.patch("/v1/audit/alerts/{alert_id}", response_model=AlertDto)
def update_alert(
    request: Request,
    alert_id: str,
    body: UpdateAlertRequestDto,
) -> AlertDto:
    parsed_id = _parse_uuid(alert_id, "id")
    svc: AlertService = request.app.state.alert_service
    updated = svc.update_alert(alert_id=parsed_id, status=body.status, note=body.note)
    return AlertDto.from_domain(updated)


@router.get("/v1/metrics/summary", response_model=MetricsSummaryDto)
def get_metrics_summary(request: Request) -> MetricsSummaryDto:
    svc: MetricsService = request.app.state.metrics_service
    summary = svc.get_summary()
    return MetricsSummaryDto(
        total_sales=summary.total_sales,
        open_alerts=summary.open_alerts,
        last_reconciliation_passed=summary.last_reconciliation_passed,
        volumes_by_currency=[
            CurrencyVolumeDto(
                currency=v.currency,
                gross_minor=v.gross_minor,
                net_minor=v.net_minor,
            )
            for v in summary.volumes_by_currency
        ],
    )


@router.get("/v1/metrics/timeseries", response_model=MetricsTimeseriesDto)
def get_metrics_timeseries(
    request: Request,
    from_ts: str | None = Query(default=None, alias="from"),
    to_ts: str | None = Query(default=None, alias="to"),
    bucket: str = Query(default="1m"),
) -> MetricsTimeseriesDto:
    svc: MetricsService = request.app.state.metrics_service
    ts = svc.get_timeseries(from_raw=from_ts, to_raw=to_ts, bucket=bucket)
    return MetricsTimeseriesDto(
        bucket=ts.bucket,
        points=[
            TimeseriesPointDto(
                timestamp=_iso_utc(p.timestamp),
                sales_count=p.sales_count,
                settled_count=p.settled_count,
            )
            for p in ts.points
        ],
    )
