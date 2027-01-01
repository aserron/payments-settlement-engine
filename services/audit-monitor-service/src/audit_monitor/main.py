"""FastAPI application factory and production entrypoint for audit-monitor-service."""

import asyncio
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request, Response

from audit_monitor.monitoring.application.alert_service import AlertService
from audit_monitor.monitoring.application.metrics_service import MetricsService
from audit_monitor.monitoring.application.trace_service import SaleTraceService
from audit_monitor.monitoring.infrastructure.merchant_client import HttpMerchantClient
from audit_monitor.monitoring.infrastructure.postgres_repository import (
    PostgresMonitoringRepository,
)
from audit_monitor.monitoring.infrastructure.router import router as monitoring_router
from audit_monitor.reconciliation.application.service import ReconciliationService
from audit_monitor.reconciliation.infrastructure.fx_client import HttpFxQuoteClient
from audit_monitor.reconciliation.infrastructure.postgres_repository import (
    PostgresReconciliationRepository,
)
from audit_monitor.reconciliation.infrastructure.router import router as reconciliation_router
from audit_monitor.shared.domain.clock import SystemClock
from audit_monitor.shared.infrastructure.config import Settings
from audit_monitor.shared.infrastructure.database import Database
from audit_monitor.shared.infrastructure.health import router as health_router
from audit_monitor.shared.infrastructure.http_errors import register_exception_handlers

logger = logging.getLogger("audit_monitor")


def create_app(
    *,
    settings: Settings | None = None,
    reconciliation_service: ReconciliationService | None = None,
    trace_service: SaleTraceService | None = None,
    alert_service: AlertService | None = None,
    metrics_service: MetricsService | None = None,
) -> FastAPI:
    """Create and configure the audit-monitor-service FastAPI application."""
    cfg = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if (
            reconciliation_service is not None
            or trace_service is not None
            or alert_service is not None
            or metrics_service is not None
        ):
            if reconciliation_service is not None:
                app.state.reconciliation_service = reconciliation_service
            if trace_service is not None:
                app.state.trace_service = trace_service
            if alert_service is not None:
                app.state.alert_service = alert_service
            if metrics_service is not None:
                app.state.metrics_service = metrics_service
            yield
            return

        database = Database(cfg.db_url)
        database.open()
        database.ensure_audit_schema()

        fx_client = HttpFxQuoteClient(cfg.fx_service_url)
        merchant_client = HttpMerchantClient(cfg.merchant_service_url)
        clock = SystemClock()
        repo = PostgresReconciliationRepository(database)
        monitoring_repo = PostgresMonitoringRepository(database)

        app.state.database = database
        app.state.fx_client = fx_client
        app.state.merchant_client = merchant_client
        app.state.reconciliation_service = ReconciliationService(
            settlement_reader=repo,
            report_repository=repo,
            fx_client=fx_client,
            clock=clock,
        )
        app.state.trace_service = SaleTraceService(
            reader=monitoring_repo,
            fx_client=fx_client,
        )
        app.state.alert_service = AlertService(
            reader=monitoring_repo,
            alert_repo=monitoring_repo,
            merchant_client=merchant_client,
            clock=clock,
            cutoff_interval_seconds=cfg.cutoff_interval_seconds,
            overdue_locked_seconds=cfg.overdue_locked_seconds,
        )
        app.state.metrics_service = MetricsService(
            reader=monitoring_repo,
            alert_repo=monitoring_repo,
            clock=clock,
        )

        stop_event = asyncio.Event()

        async def _alert_evaluator_loop() -> None:
            interval = max(1, cfg.alert_sync_interval_seconds)
            while not stop_event.is_set():
                try:
                    await asyncio.to_thread(app.state.alert_service.evaluate_alerts)
                except Exception:
                    logger.exception("background_alert_evaluation_failed")
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=interval)
                except TimeoutError:
                    continue

        evaluator_task = asyncio.create_task(_alert_evaluator_loop())
        try:
            yield
        finally:
            stop_event.set()
            await evaluator_task
            merchant_client.close()
            fx_client.close()
            database.close()

    app = FastAPI(
        title="Audit & Monitor Service API",
        version="1.0.0",
        lifespan=lifespan,
    )
    register_exception_handlers(app)

    @app.middleware("http")
    async def request_correlation(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        request_id = request.headers.get("X-Request-Id") or str(uuid4())
        start = time.perf_counter()
        response = await call_next(request)
        duration_ms = int((time.perf_counter() - start) * 1000)
        response.headers["X-Request-Id"] = request_id
        logger.info(
            "http_request service=audit-monitor-service request_id=%s method=%s path=%s "
            "status=%d duration_ms=%d",
            request_id,
            request.method,
            request.url.path,
            response.status_code,
            duration_ms,
        )
        return response

    app.include_router(health_router)
    app.include_router(reconciliation_router)
    app.include_router(monitoring_router)
    return app


app = create_app()
