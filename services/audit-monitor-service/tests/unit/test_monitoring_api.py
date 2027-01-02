"""API unit tests for sale trace, stuck-state alerts lifecycle, and telemetry endpoints."""

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
from fastapi.testclient import TestClient

from audit_monitor.main import create_app
from audit_monitor.monitoring.application.alert_service import AlertService
from audit_monitor.monitoring.application.metrics_service import MetricsService
from audit_monitor.monitoring.application.trace_service import SaleTraceService
from audit_monitor.monitoring.domain.models import (
    Alert,
    AlertCandidate,
    AlertSeverity,
    AlertStatus,
    AlertTransitionOutcome,
    AlertTransitionResult,
    CurrencyVolume,
    TimeseriesPoint,
)
from audit_monitor.reconciliation.domain.models import BatchSnapshot, SaleSnapshot
from audit_monitor.reconciliation.infrastructure.fx_client import HttpFxQuoteClient
from audit_monitor.shared.domain.uuidv7 import generate_uuidv7


class FixedClock:
    def __init__(self, current: datetime) -> None:
        self._current = current

    def now(self) -> datetime:
        return self._current


class InMemoryMonitoringRepo:
    def __init__(self, now: datetime) -> None:
        self.sale_id = uuid4()
        self.now = now
        self.alerts: dict[UUID, Alert] = {}
        self._lock = threading.Lock()
        self.sync_calls = 0
        self.unbatched_sales: list[SaleSnapshot] = [
            SaleSnapshot(
                id=uuid4(),
                merchant_id="mrc_stuck",
                presentment_currency="USD",
                settlement_currency="USD",
                settlement_gross_minor=5000,
                fee_minor=0,
                net_merchant_minor=5000,
                fx_quote_id=None,
                locked_rate="1",
                created_at=now - timedelta(seconds=900),
            )
        ]

    def find_sale_with_status(self, sale_id: UUID) -> dict[str, Any] | None:
        if sale_id != self.sale_id:
            return None
        return {
            "sale_id": str(sale_id),
            "merchant_id": "mrc_retry",
            "fx_quote_id": "fxq_trace",
            "status": "PAID",
        }

    def list_trace_ledger_entries(self, sale_id: UUID) -> list[dict[str, Any]]:
        return [
            {"journal_type": "SALE_INGESTION", "direction": "DEBIT", "amount_minor": 1080},
            {"journal_type": "BATCH_PAYOUT", "direction": "CREDIT", "amount_minor": 1050},
        ]

    def list_sale_batch_history(self, sale_id: UUID) -> list[dict[str, Any]]:
        return [
            {"batch_id": str(uuid4()), "status": "REJECTED", "is_active": False},
            {"batch_id": str(uuid4()), "status": "PAID", "is_active": True},
        ]

    @contextmanager
    def open_monitoring_snapshot(self) -> Iterator["InMemoryMonitoringRepo"]:
        yield self

    @contextmanager
    def try_with_sync_lock(self) -> Iterator[bool]:
        acquired = self._lock.acquire(blocking=False)
        try:
            yield acquired
        finally:
            if acquired:
                self._lock.release()

    def list_unbatched_sales(self) -> list[SaleSnapshot]:
        return list(self.unbatched_sales)

    def list_locked_batches(self) -> list[BatchSnapshot]:
        return []

    def sync_alerts(self, candidates: list[AlertCandidate], now: datetime) -> None:
        self.sync_calls += 1
        existing_by_key = {a.dedup_key: a for a in self.alerts.values()}
        active_keys = {c.dedup_key for c in candidates}
        for c in candidates:
            if c.dedup_key not in existing_by_key:
                aid = generate_uuidv7(int(now.timestamp() * 1000))
                self.alerts[aid] = Alert(
                    id=aid,
                    dedup_key=c.dedup_key,
                    code=c.code,
                    severity=c.severity,
                    status=AlertStatus.OPEN,
                    message=c.message,
                    entity_id=c.entity_id,
                    note=None,
                    created_at=now,
                    updated_at=now,
                )
        for aid, alert in list(self.alerts.items()):
            if alert.status == AlertStatus.OPEN and alert.dedup_key not in active_keys:
                self.alerts[aid] = Alert(
                    id=alert.id,
                    dedup_key=alert.dedup_key,
                    code=alert.code,
                    severity=alert.severity,
                    status=AlertStatus.RESOLVED,
                    message=alert.message,
                    entity_id=alert.entity_id,
                    note=alert.note,
                    created_at=alert.created_at,
                    updated_at=now,
                )

    def list_alerts(
        self,
        *,
        status: AlertStatus | None = None,
        severity: AlertSeverity | None = None,
    ) -> list[Alert]:
        rows = list(self.alerts.values())
        if status is not None:
            rows = [a for a in rows if a.status == status]
        if severity is not None:
            rows = [a for a in rows if a.severity == severity]
        return rows

    def count_open_alerts(self) -> int:
        return sum(1 for a in self.alerts.values() if a.status == AlertStatus.OPEN)

    def get_alert(self, alert_id: UUID) -> Alert | None:
        return self.alerts.get(alert_id)

    def transition_alert(
        self,
        *,
        alert_id: UUID,
        status: AlertStatus,
        note: str | None,
        updated_at: datetime,
    ) -> AlertTransitionResult:
        with self._lock:
            existing = self.alerts.get(alert_id)
            if existing is None:
                return AlertTransitionResult(outcome=AlertTransitionOutcome.NOT_FOUND)
            if existing.status == AlertStatus.RESOLVED and status != AlertStatus.RESOLVED:
                return AlertTransitionResult(
                    outcome=AlertTransitionOutcome.ALREADY_RESOLVED,
                    alert=existing,
                )
            updated = Alert(
                id=existing.id,
                dedup_key=existing.dedup_key,
                code=existing.code,
                severity=existing.severity,
                status=status,
                message=existing.message,
                entity_id=existing.entity_id,
                note=note if note is not None else existing.note,
                created_at=existing.created_at,
                updated_at=updated_at,
            )
            self.alerts[alert_id] = updated
            return AlertTransitionResult(outcome=AlertTransitionOutcome.UPDATED, alert=updated)

    def get_total_sales(self) -> int:
        return 3

    def get_volumes_by_currency(self) -> list[CurrencyVolume]:
        return [CurrencyVolume("USD", 5000, 4900)]

    def get_last_reconciliation_passed(self) -> bool | None:
        return True

    def get_timeseries(
        self, from_dt: datetime, to_dt: datetime, bucket_seconds: int
    ) -> list[TimeseriesPoint]:
        return [TimeseriesPoint(timestamp=from_dt, sales_count=3, settled_count=2)]


def test_monitoring_trace_alerts_and_metrics_api() -> None:
    now = datetime(2027, 1, 1, 12, 0, 0, tzinfo=UTC)
    repo = InMemoryMonitoringRepo(now)

    def fx_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "quote_id": "fxq_trace",
                "base_currency": "EUR",
                "quote_currency": "USD",
                "base_rate": "1.07460000",
                "spread_bps": 50,
                "effective_rate": "1.08000000",
                "provider": "primary-mock",
                "quoted_at": (now - timedelta(seconds=10)).isoformat().replace("+00:00", "Z"),
                "expires_at": (now + timedelta(seconds=20)).isoformat().replace("+00:00", "Z"),
            },
        )

    def merchant_handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "id": "mrc_stuck",
                "name": "Stuck Co",
                "settlement_currency": "USD",
                "fee_bps": 0,
                "fixed_fee_minor": 0,
                "min_payout_minor": 1000,
                "status": "ACTIVE",
                "created_at": now.isoformat().replace("+00:00", "Z"),
                "updated_at": now.isoformat().replace("+00:00", "Z"),
            },
        )

    from audit_monitor.monitoring.infrastructure.merchant_client import HttpMerchantClient

    fx_client = HttpFxQuoteClient(
        "http://fx-service:8082", transport=httpx.MockTransport(fx_handler)
    )
    merchant_client = HttpMerchantClient(
        "http://merchant-service:8081", transport=httpx.MockTransport(merchant_handler)
    )
    clock = FixedClock(now)

    app = create_app(
        trace_service=SaleTraceService(reader=repo, fx_client=fx_client),
        alert_service=AlertService(
            reader=repo,
            alert_repo=repo,
            merchant_client=merchant_client,
            clock=clock,
            cutoff_interval_seconds=300,
            overdue_locked_seconds=300,
        ),
        metrics_service=MetricsService(reader=repo, alert_repo=repo, clock=clock),
    )

    with TestClient(app) as client:
        trace_res = client.get(f"/v1/audit/trace/sales/{repo.sale_id}")
        assert trace_res.status_code == 200
        body = trace_res.json()
        assert body["fx_quote"]["quote_id"] == "fxq_trace"
        assert len(body["ledger_entries"]) == 2
        assert len(body["batch_history"]) == 2
        assert body["batch_history"][0]["status"] == "REJECTED"
        assert body["batch_history"][1]["status"] == "PAID"

        assert client.get(f"/v1/audit/trace/sales/{uuid4()}").status_code == 404
        assert client.get("/v1/audit/trace/sales/bad").status_code == 400

        # GET /v1/audit/alerts is pure read (0 sync writes) until evaluate runs.
        assert client.get("/v1/audit/alerts").json()["items"] == []
        assert repo.sync_calls == 0

        eval_res = client.post("/v1/audit/alerts/evaluate")
        assert eval_res.status_code == 200
        assert repo.sync_calls == 1

        alerts_res = client.get("/v1/audit/alerts?status=OPEN&severity=WARNING")
        assert alerts_res.status_code == 200
        assert repo.sync_calls == 1
        assert len(alerts_res.json()["items"]) == 1
        alert_id = alerts_res.json()["items"][0]["id"]

        ack_res = client.patch(
            f"/v1/audit/alerts/{alert_id}",
            json={"status": "ACKNOWLEDGED", "note": "Investigating bank delay"},
        )
        assert ack_res.status_code == 200
        assert ack_res.json()["status"] == "ACKNOWLEDGED"

        res_res = client.patch(f"/v1/audit/alerts/{alert_id}", json={"status": "RESOLVED"})
        assert res_res.status_code == 200
        assert res_res.json()["status"] == "RESOLVED"

        invalid_trans = client.patch(f"/v1/audit/alerts/{alert_id}", json={"status": "OPEN"})
        assert invalid_trans.status_code == 422
        assert "application/problem+json" in invalid_trans.headers["content-type"]

        summary_res = client.get("/v1/metrics/summary")
        assert summary_res.status_code == 200
        assert summary_res.json()["total_sales"] == 3
        assert summary_res.json()["last_reconciliation_passed"] is True

        ts_res = client.get(
            "/v1/metrics/timeseries?from=2027-01-01T11:00:00Z&to=2027-01-01T12:00:00Z&bucket=5m"
        )
        assert ts_res.status_code == 200
        assert ts_res.json()["bucket"] == "5m"
        assert len(ts_res.json()["points"]) == 1

        assert client.get("/v1/metrics/timeseries?bucket=7m").status_code == 400
        assert (
            client.get(
                "/v1/metrics/timeseries?from=2027-01-01T12:00:00Z&to=2027-01-01T11:00:00Z"
            ).status_code
            == 400
        )
