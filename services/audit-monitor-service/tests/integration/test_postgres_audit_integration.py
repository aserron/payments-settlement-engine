"""Integration tests verifying audit_app least-privilege isolation and Postgres reconciliation."""

import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from testcontainers.postgres import PostgresContainer

from audit_monitor.main import create_app
from audit_monitor.monitoring.application.alert_service import AlertService
from audit_monitor.monitoring.application.metrics_service import MetricsService
from audit_monitor.monitoring.application.trace_service import SaleTraceService
from audit_monitor.monitoring.infrastructure.merchant_client import HttpMerchantClient
from audit_monitor.monitoring.infrastructure.postgres_repository import (
    PostgresMonitoringRepository,
)
from audit_monitor.reconciliation.application.service import ReconciliationService
from audit_monitor.reconciliation.infrastructure.fx_client import HttpFxQuoteClient
from audit_monitor.reconciliation.infrastructure.postgres_repository import (
    PostgresReconciliationRepository,
)
from audit_monitor.shared.domain.clock import SystemClock
from audit_monitor.shared.infrastructure.database import Database

REPO_ROOT = Path(__file__).resolve().parents[4]
ROLES_SQL = REPO_ROOT / "infra" / "postgres" / "init" / "01-roles.sql"
V1_SQL = (
    REPO_ROOT
    / "services"
    / "settlement-service"
    / "src"
    / "main"
    / "resources"
    / "db"
    / "migration"
    / "V1__init_sales_and_ledger.sql"
)
V2_SQL = (
    REPO_ROOT
    / "services"
    / "settlement-service"
    / "src"
    / "main"
    / "resources"
    / "db"
    / "migration"
    / "V2__settlement_batches.sql"
)


def _dsn_for_role(container: PostgresContainer, user: str, password: str) -> str:
    host = container.get_container_host_ip()
    if host == "localhost":
        host = "127.0.0.1"
    port = container.get_exposed_port(5432)
    return f"postgresql://{user}:{password}@{host}:{port}/payments_settlement"


def _connect_when_ready(
    dsn: str, timeout_seconds: float = 20.0
) -> psycopg.Connection[tuple[object, ...]]:
    deadline = time.monotonic() + timeout_seconds
    last_error: Exception | None = None
    while time.monotonic() < deadline:
        try:
            return psycopg.connect(dsn, autocommit=True, connect_timeout=2)
        except psycopg.OperationalError as exc:
            last_error = exc
            time.sleep(0.25)
    raise RuntimeError(f"PostgreSQL was not ready within {timeout_seconds}s") from last_error


def test_audit_app_readonly_isolation_and_full_reconciliation() -> None:
    with PostgresContainer("postgres:17-alpine", dbname="payments_settlement") as pg:
        admin_dsn = _dsn_for_role(pg, pg.username, pg.password)
        with _connect_when_ready(admin_dsn) as conn:
            conn.execute(ROLES_SQL.read_text(encoding="utf-8"))

        settlement_dsn = _dsn_for_role(pg, "settlement_app", "settlement_dev_pass")
        with psycopg.connect(settlement_dsn, autocommit=True) as conn:
            conn.execute(V1_SQL.read_text(encoding="utf-8"))
            conn.execute(V2_SQL.read_text(encoding="utf-8"))

            now = datetime(2027, 1, 1, 12, 0, 0, tzinfo=UTC)
            sale_id = uuid4()
            j_sale = uuid4()
            batch_id = uuid4()
            j_pay = uuid4()

            conn.execute(
                """
                INSERT INTO settlement.sales
                  (id, merchant_id, transaction_id, payload_hash,
                   presentment_amount_minor, presentment_currency, settlement_currency,
                   settlement_gross_minor, fee_minor, net_merchant_minor,
                   fx_quote_id, locked_rate, created_at)
                VALUES (%s, 'mrc_pg', 'tx_pg_1', %s, 1000, 'EUR', 'USD',
                        1080, 30, 1050, 'fxq_pg_1', '1.08000000', %s)
                """,
                (sale_id, "a" * 64, now),
            )
            conn.execute(
                "INSERT INTO settlement.ledger_journals "
                "(id, journal_type, reference_id, created_at) "
                "VALUES (%s, 'SALE_INGESTION', %s, %s)",
                (j_sale, str(sale_id), now),
            )
            for acct, direction, amt in [
                ("CLEARING_RECEIVABLE", "DEBIT", 1080),
                ("MERCHANT_PAYABLE:mrc_pg", "CREDIT", 1050),
                ("PLATFORM_FEE_REVENUE", "CREDIT", 30),
            ]:
                conn.execute(
                    "INSERT INTO settlement.ledger_entries "
                    "(id, journal_id, account, currency, direction, "
                    "amount_minor, reference_id, created_at) "
                    "VALUES (%s, %s, %s, 'USD', %s, %s, %s, %s)",
                    (uuid4(), j_sale, acct, direction, amt, str(sale_id), now),
                )

            conn.execute(
                "INSERT INTO settlement.settlement_batches "
                "(id, merchant_id, currency, item_count, total_net_minor, "
                "status, cutoff_at, created_at, updated_at) "
                "VALUES (%s, 'mrc_pg', 'USD', 1, 1050, 'PAID', %s, %s, %s)",
                (batch_id, now, now, now),
            )
            rejected_batch_id = uuid4()
            conn.execute(
                "INSERT INTO settlement.settlement_batches "
                "(id, merchant_id, currency, item_count, total_net_minor, "
                "status, failure_reason, cutoff_at, created_at, updated_at) "
                "VALUES (%s, 'mrc_pg', 'USD', 1, 1050, 'REJECTED', 'BANK_TIMEOUT', %s, %s, %s)",
                (rejected_batch_id, now - timedelta(seconds=60), now - timedelta(seconds=60), now),
            )
            conn.execute(
                "INSERT INTO settlement.settlement_batch_items "
                "(id, batch_id, sale_id, net_merchant_minor, is_active, created_at, released_at) "
                "VALUES (%s, %s, %s, 1050, FALSE, %s, %s)",
                (uuid4(), rejected_batch_id, sale_id, now - timedelta(seconds=60), now),
            )
            conn.execute(
                "INSERT INTO settlement.settlement_batch_items "
                "(id, batch_id, sale_id, net_merchant_minor, is_active, created_at) "
                "VALUES (%s, %s, %s, 1050, TRUE, %s)",
                (uuid4(), batch_id, sale_id, now),
            )
            conn.execute(
                "INSERT INTO settlement.ledger_journals "
                "(id, journal_type, reference_id, created_at) "
                "VALUES (%s, 'BATCH_PAYOUT', %s, %s)",
                (j_pay, str(batch_id), now),
            )
            for acct, direction, amt in [
                ("MERCHANT_PAYABLE:mrc_pg", "DEBIT", 1050),
                ("SETTLEMENT_OUTFLOW", "CREDIT", 1050),
            ]:
                conn.execute(
                    "INSERT INTO settlement.ledger_entries "
                    "(id, journal_id, account, currency, direction, "
                    "amount_minor, reference_id, created_at) "
                    "VALUES (%s, %s, %s, 'USD', %s, %s, %s, %s)",
                    (uuid4(), j_pay, acct, direction, amt, str(batch_id), now),
                )

        audit_dsn = _dsn_for_role(pg, "audit_app", "audit_dev_pass")
        # Confirm audit_app cannot mutate settlement.*
        with (
            psycopg.connect(audit_dsn) as conn,
            pytest.raises(psycopg.errors.InsufficientPrivilege),
        ):
            conn.execute("DELETE FROM settlement.sales")

        db = Database(audit_dsn)
        db.open()
        db.ensure_audit_schema()
        try:
            expires = now + timedelta(seconds=30)

            def fx_handler(_req: httpx.Request) -> httpx.Response:
                return httpx.Response(
                    200,
                    json={
                        "quote_id": "fxq_pg_1",
                        "base_currency": "EUR",
                        "quote_currency": "USD",
                        "base_rate": "1.07460000",
                        "spread_bps": 50,
                        "effective_rate": "1.08000000",
                        "provider": "primary-mock",
                        "quoted_at": (now - timedelta(seconds=5))
                        .isoformat()
                        .replace("+00:00", "Z"),
                        "expires_at": expires.isoformat().replace("+00:00", "Z"),
                    },
                )

            fx_client = HttpFxQuoteClient(
                "http://fx-service:8082",
                transport=httpx.MockTransport(fx_handler),
            )
            merchant_client = HttpMerchantClient(
                "http://merchant-service:8081",
                transport=httpx.MockTransport(lambda _r: httpx.Response(404)),
            )
            repo = PostgresReconciliationRepository(db)
            monitoring_repo = PostgresMonitoringRepository(db)
            clock = SystemClock()
            app = create_app(
                reconciliation_service=ReconciliationService(
                    settlement_reader=repo,
                    report_repository=repo,
                    fx_client=fx_client,
                    clock=clock,
                ),
                trace_service=SaleTraceService(reader=monitoring_repo, fx_client=fx_client),
                alert_service=AlertService(
                    reader=monitoring_repo,
                    alert_repo=monitoring_repo,
                    merchant_client=merchant_client,
                    clock=clock,
                ),
                metrics_service=MetricsService(
                    reader=monitoring_repo,
                    alert_repo=monitoring_repo,
                    clock=clock,
                ),
            )

            with TestClient(app) as client:
                ok_res = client.post("/v1/audit/reconcile")
                assert ok_res.status_code == 201
                assert ok_res.json()["passed"] is True

                report_id = ok_res.json()["id"]
                get_res = client.get(f"/v1/audit/reconciliations/{report_id}")
                assert get_res.status_code == 200
                assert get_res.json()["passed"] is True

                # Trace returns full lineage for REJECTED-then-retried-then-PAID sale.
                trace_res = client.get(f"/v1/audit/trace/sales/{sale_id}")
                assert trace_res.status_code == 200
                trace_body = trace_res.json()
                assert trace_body["sale"]["status"] == "PAID"
                assert trace_body["fx_quote"]["quote_id"] == "fxq_pg_1"
                assert len(trace_body["ledger_entries"]) == 5
                assert len(trace_body["batch_history"]) == 2
                assert trace_body["batch_history"][0]["status"] == "REJECTED"
                assert trace_body["batch_history"][0]["is_active"] is False
                assert trace_body["batch_history"][1]["status"] == "PAID"
                assert trace_body["batch_history"][1]["is_active"] is True

                # Alerts & metrics work against Postgres as audit_app.
                alerts_res = client.get("/v1/audit/alerts")
                assert alerts_res.status_code == 200
                assert alerts_res.json()["items"] == []

                summary_res = client.get("/v1/metrics/summary")
                assert summary_res.status_code == 200
                assert summary_res.json()["total_sales"] == 1
                assert summary_res.json()["last_reconciliation_passed"] is True

                ts_res = client.get(
                    "/v1/metrics/timeseries"
                    "?from=2027-01-01T11:30:00Z&to=2027-01-01T12:30:00Z&bucket=5m"
                )
                assert ts_res.status_code == 200
                assert ts_res.json()["points"][0]["sales_count"] == 1
                assert ts_res.json()["points"][0]["settled_count"] == 1

                # Flip quote to expired and confirm reconciliation fails.
                expires = now - timedelta(seconds=1)
                fail_res = client.post("/v1/audit/reconcile")
                assert fail_res.status_code == 201
                assert fail_res.json()["passed"] is False
                assert fail_res.json()["fx_quote_expiry_compliance"]["passed"] is False

            # PSE-022: Verify REPEATABLE READ snapshot isolates concurrent writer commits.
            with repo.open_snapshot() as snap:
                sales_before = snap.list_sales()
                assert len(sales_before) == 1

                sale2_id = uuid4()
                j_sale2 = uuid4()
                with psycopg.connect(settlement_dsn, autocommit=True) as writer_conn:
                    writer_conn.execute(
                        """
                        INSERT INTO settlement.sales
                          (id, merchant_id, transaction_id, payload_hash,
                           presentment_amount_minor, presentment_currency, settlement_currency,
                           settlement_gross_minor, fee_minor, net_merchant_minor,
                           fx_quote_id, locked_rate, created_at)
                        VALUES (%s, 'mrc_pg', 'tx_pg_2', %s, 500, 'USD', 'USD',
                                500, 10, 490, NULL, '1.00000000', %s)
                        """,
                        (sale2_id, "b" * 64, now),
                    )
                    writer_conn.execute(
                        "INSERT INTO settlement.ledger_journals "
                        "(id, journal_type, reference_id, created_at) "
                        "VALUES (%s, 'SALE_INGESTION', %s, %s)",
                        (j_sale2, str(sale2_id), now),
                    )
                    writer_conn.execute(
                        "INSERT INTO settlement.ledger_entries "
                        "(id, journal_id, account, currency, direction, "
                        "amount_minor, reference_id, created_at) "
                        "VALUES (%s, %s, 'CLEARING_RECEIVABLE', 'USD', 'DEBIT', 500, %s, %s)",
                        (uuid4(), j_sale2, str(sale2_id), now),
                    )

                # Same snapshot must NOT observe the concurrent post-begin entries.
                entries_in_snap = snap.list_ledger_entries()
                assert all(e.journal_id != j_sale2 for e in entries_in_snap)

            # PSE-023: Verify atomic alert evaluation lock + terminal RESOLVED CAS guard.
            alert_svc = AlertService(
                reader=monitoring_repo,
                alert_repo=monitoring_repo,
                merchant_client=merchant_client,
                clock=clock,
                cutoff_interval_seconds=1,
                overdue_locked_seconds=1,
            )
            # Insert an overdue unbatched sale (created 60s ago) and evaluate alerts.
            stale_sale_id = uuid4()
            with psycopg.connect(settlement_dsn, autocommit=True) as writer_conn:
                writer_conn.execute(
                    """
                    INSERT INTO settlement.sales
                      (id, merchant_id, transaction_id, payload_hash,
                       presentment_amount_minor, presentment_currency, settlement_currency,
                       settlement_gross_minor, fee_minor, net_merchant_minor,
                       fx_quote_id, locked_rate, created_at)
                    VALUES (%s, 'mrc_stale', 'tx_stale_1', %s, 1000, 'USD', 'USD',
                            1000, 0, 1000, NULL, '1.00000000', %s)
                    """,
                    (stale_sale_id, "c" * 64, datetime.now(UTC) - timedelta(seconds=120)),
                )
            evaluated = alert_svc.evaluate_alerts()
            assert len(evaluated) >= 1
            target_alert = evaluated[0]

            from audit_monitor.monitoring.domain.models import AlertStatus
            from audit_monitor.shared.domain.errors import DomainError

            resolved = alert_svc.update_alert(
                alert_id=target_alert.id, status=AlertStatus.RESOLVED
            )
            assert resolved.status == AlertStatus.RESOLVED
            with pytest.raises(DomainError) as exc_info:
                alert_svc.update_alert(alert_id=target_alert.id, status=AlertStatus.OPEN)
            assert exc_info.value.status == 422
            assert exc_info.value.code == "INVALID_ALERT_TRANSITION"
        finally:
            db.close()
