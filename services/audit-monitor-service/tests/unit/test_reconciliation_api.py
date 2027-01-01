"""API unit tests for reconciliation endpoints and RFC 9457 error handling."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
from fastapi.testclient import TestClient

from audit_monitor.main import create_app
from audit_monitor.reconciliation.application.service import ReconciliationService
from audit_monitor.reconciliation.domain.models import (
    BatchItemSnapshot,
    BatchSnapshot,
    LedgerEntrySnapshot,
    ReconciliationReport,
    SaleSnapshot,
)
from audit_monitor.reconciliation.infrastructure.fx_client import HttpFxQuoteClient


class FixedClock:
    def __init__(self, current: datetime) -> None:
        self._current = current

    def now(self) -> datetime:
        self._current += timedelta(milliseconds=5)
        return self._current


class InMemoryReconciliationRepo:
    def __init__(
        self,
        sales: list[SaleSnapshot],
        entries: list[LedgerEntrySnapshot],
        batches: list[BatchSnapshot],
        items: list[BatchItemSnapshot],
    ) -> None:
        self._sales = sales
        self._entries = entries
        self._batches = batches
        self._items = items
        self._reports: dict[UUID, ReconciliationReport] = {}

    @contextmanager
    def open_snapshot(self) -> Iterator["InMemoryReconciliationRepo"]:
        yield self

    def list_sales(self) -> list[SaleSnapshot]:
        return list(self._sales)

    def list_ledger_entries(self) -> list[LedgerEntrySnapshot]:
        return list(self._entries)

    def list_batches(self) -> list[BatchSnapshot]:
        return list(self._batches)

    def list_batch_items(self) -> list[BatchItemSnapshot]:
        return list(self._items)

    def save_report(self, report: ReconciliationReport) -> None:
        self._reports[report.id] = report

    def get_report(self, report_id: UUID) -> ReconciliationReport | None:
        return self._reports.get(report_id)

    def list_reports(self, before_id: UUID | None, limit: int) -> list[ReconciliationReport]:
        rows = sorted(self._reports.values(), key=lambda r: r.id, reverse=True)
        if before_id is not None:
            rows = [r for r in rows if r.id < before_id]
        return rows[:limit]


def test_reconciliation_api_endpoints_and_problem_details() -> None:
    now = datetime(2027, 1, 1, 12, 0, 0, tzinfo=UTC)
    j1 = uuid4()
    sale = SaleSnapshot(
        id=uuid4(),
        merchant_id="mrc_api",
        presentment_currency="EUR",
        settlement_currency="USD",
        settlement_gross_minor=1000,
        fee_minor=20,
        net_merchant_minor=980,
        fx_quote_id="fxq_1",
        locked_rate="1.08000000",
        created_at=now,
    )
    entries = [
        LedgerEntrySnapshot(uuid4(), j1, "CLEARING_RECEIVABLE", "USD", "DEBIT", 1000, None, now),
        LedgerEntrySnapshot(
            uuid4(), j1, "MERCHANT_PAYABLE:mrc_api", "USD", "CREDIT", 980, None, now
        ),
        LedgerEntrySnapshot(uuid4(), j1, "PLATFORM_FEE_REVENUE", "USD", "CREDIT", 20, None, now),
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/fx/quotes/fxq_1":
            return httpx.Response(
                200,
                json={
                    "quote_id": "fxq_1",
                    "base_currency": "EUR",
                    "quote_currency": "USD",
                    "base_rate": "1.07460000",
                    "spread_bps": 50,
                    "effective_rate": "1.08000000",
                    "provider": "primary-mock",
                    "quoted_at": (now - timedelta(seconds=5)).isoformat().replace("+00:00", "Z"),
                    "expires_at": (now + timedelta(seconds=25)).isoformat().replace("+00:00", "Z"),
                },
            )
        return httpx.Response(404)

    fx_client = HttpFxQuoteClient("http://fx-service:8082", transport=httpx.MockTransport(handler))
    repo = InMemoryReconciliationRepo([sale], entries, [], [])
    svc = ReconciliationService(
        settlement_reader=repo,
        report_repository=repo,
        fx_client=fx_client,
        clock=FixedClock(now),
    )
    app = create_app(reconciliation_service=svc)

    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["service"] == "audit-monitor-service"

        r1 = client.post("/v1/audit/reconcile")
        assert r1.status_code == 201
        body1 = r1.json()
        assert body1["passed"] is True

        r2 = client.post("/v1/audit/reconcile")
        assert r2.status_code == 201
        body2 = r2.json()

        # Newest-first pagination with limit=1.
        p1 = client.get("/v1/audit/reconciliations?limit=1")
        assert p1.status_code == 200
        assert p1.json()["items"][0]["id"] == body2["id"]
        cursor = p1.json()["next_cursor"]
        assert cursor

        p2 = client.get(f"/v1/audit/reconciliations?limit=1&cursor={cursor}")
        assert p2.status_code == 200
        assert p2.json()["items"][0]["id"] == body1["id"]
        assert p2.json()["next_cursor"] is None

        # Lookup by ID and RFC 9457 error cases.
        found = client.get(f"/v1/audit/reconciliations/{body1['id']}")
        assert found.status_code == 200

        missing = client.get(f"/v1/audit/reconciliations/{uuid4()}")
        assert missing.status_code == 404
        assert "application/problem+json" in missing.headers["content-type"]

        bad_uuid = client.get("/v1/audit/reconciliations/not-a-uuid")
        assert bad_uuid.status_code == 400
        assert "application/problem+json" in bad_uuid.headers["content-type"]

        bad_limit = client.get("/v1/audit/reconciliations?limit=0")
        assert bad_limit.status_code == 400
        assert "application/problem+json" in bad_limit.headers["content-type"]

        bad_cursor = client.get("/v1/audit/reconciliations?cursor=***")
        assert bad_cursor.status_code == 400
        assert "application/problem+json" in bad_cursor.headers["content-type"]
