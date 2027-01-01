"""PostgreSQL adapters for sale tracing, alerts persistence, and telemetry metrics."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import psycopg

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
from audit_monitor.shared.domain.uuidv7 import generate_uuidv7
from audit_monitor.shared.infrastructure.database import Database


def _iso_utc(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    aware = dt.astimezone(UTC) if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return aware.isoformat().replace("+00:00", "Z")


class _PostgresMonitoringSnapshot:
    """Executes stuck-state read queries inside a REPEATABLE READ READ ONLY snapshot."""

    def __init__(self, cur: psycopg.Cursor[Any]) -> None:
        self._cur = cur

    def list_unbatched_sales(self) -> list[SaleSnapshot]:
        self._cur.execute(
            """
            SELECT s.id, s.merchant_id, s.presentment_currency, s.settlement_currency,
                   s.settlement_gross_minor, s.fee_minor, s.net_merchant_minor,
                   s.fx_quote_id, s.locked_rate, s.created_at
            FROM settlement.sales s
            WHERE NOT EXISTS (
                SELECT 1
                FROM settlement.settlement_batch_items sbi
                WHERE sbi.sale_id = s.id AND sbi.is_active = TRUE
            )
            ORDER BY s.created_at ASC, s.id ASC
            """
        )
        return [
            SaleSnapshot(
                id=row[0],
                merchant_id=str(row[1]),
                presentment_currency=str(row[2]).strip(),
                settlement_currency=str(row[3]).strip(),
                settlement_gross_minor=int(row[4]),
                fee_minor=int(row[5]),
                net_merchant_minor=int(row[6]),
                fx_quote_id=str(row[7]) if row[7] is not None else None,
                locked_rate=str(row[8]),
                created_at=row[9],
            )
            for row in self._cur.fetchall()
        ]

    def list_locked_batches(self) -> list[BatchSnapshot]:
        self._cur.execute(
            """
            SELECT id, merchant_id, currency, item_count, total_net_minor,
                   status, failure_reason, cutoff_at, created_at, updated_at
            FROM settlement.settlement_batches
            WHERE status = 'LOCKED'
            ORDER BY created_at ASC, id ASC
            """
        )
        return [
            BatchSnapshot(
                id=row[0],
                merchant_id=str(row[1]),
                currency=str(row[2]).strip(),
                item_count=int(row[3]),
                total_net_minor=int(row[4]),
                status=str(row[5]),
                failure_reason=str(row[6]) if row[6] is not None else None,
                cutoff_at=row[7],
                created_at=row[8],
                updated_at=row[9],
            )
            for row in self._cur.fetchall()
        ]


class PostgresMonitoringRepository:
    """Implements MonitoringReadPort (SELECT-only on settlement.*) and AlertRepositoryPort."""

    _ALERT_SYNC_LOCK_KEY = "audit_alert_sync"

    def __init__(self, database: Database) -> None:
        self._database = database

    @contextmanager
    def open_monitoring_snapshot(self) -> Iterator[_PostgresMonitoringSnapshot]:
        with self._database.pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
                try:
                    yield _PostgresMonitoringSnapshot(cur)
                finally:
                    conn.rollback()

    @contextmanager
    def try_with_sync_lock(self) -> Iterator[bool]:
        with self._database.pool.connection() as conn:
            acquired = False
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT pg_try_advisory_lock(hashtextextended(%s, 0))",
                        (self._ALERT_SYNC_LOCK_KEY,),
                    )
                    row = cur.fetchone()
                    acquired = bool(row[0]) if row is not None else False
                conn.commit()
                yield acquired
            finally:
                if acquired:
                    with conn.cursor() as cur:
                        cur.execute(
                            "SELECT pg_advisory_unlock(hashtextextended(%s, 0))",
                            (self._ALERT_SYNC_LOCK_KEY,),
                        )
                    conn.commit()

    def find_sale_with_status(self, sale_id: UUID) -> dict[str, Any] | None:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT s.id, s.merchant_id, s.transaction_id, s.payload_hash,
                       s.presentment_amount_minor, s.presentment_currency,
                       s.settlement_currency, s.settlement_gross_minor,
                       s.fee_minor, s.net_merchant_minor,
                       s.fx_quote_id, s.locked_rate, s.created_at,
                       sbi.batch_id AS active_batch_id, b.status AS batch_status
                FROM settlement.sales s
                LEFT JOIN settlement.settlement_batch_items sbi
                  ON sbi.sale_id = s.id AND sbi.is_active = TRUE
                LEFT JOIN settlement.settlement_batches b
                  ON b.id = sbi.batch_id
                WHERE s.id = %s
                """,
                (sale_id,),
            )
            row = cur.fetchone()
            if row is None:
                return None

            batch_status = row[14]
            if batch_status is None:
                derived_status = "POSTED"
            elif batch_status == "PAID":
                derived_status = "PAID"
            else:
                derived_status = "LOCKED"

            return {
                "sale_id": str(row[0]),
                "merchant_id": str(row[1]),
                "transaction_id": str(row[2]),
                "payload_hash": str(row[3]).strip(),
                "presentment_amount_minor": int(row[4]),
                "presentment_currency": str(row[5]).strip(),
                "settlement_currency": str(row[6]).strip(),
                "settlement_gross_minor": int(row[7]),
                "fee_minor": int(row[8]),
                "net_merchant_minor": int(row[9]),
                "fx_quote_id": str(row[10]) if row[10] is not None else None,
                "locked_rate": str(row[11]),
                "status": derived_status,
                "active_batch_id": str(row[13]) if row[13] is not None else None,
                "created_at": _iso_utc(row[12]),
            }

    def list_trace_ledger_entries(self, sale_id: UUID) -> list[dict[str, Any]]:
        sale_ref = str(sale_id)
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT e.id, e.journal_id, j.journal_type, e.account, e.currency,
                       e.direction, e.amount_minor, e.reference_id, e.created_at
                FROM settlement.ledger_entries e
                JOIN settlement.ledger_journals j ON j.id = e.journal_id
                WHERE (j.journal_type = 'SALE_INGESTION' AND j.reference_id = %s)
                   OR (
                       j.journal_type = 'BATCH_PAYOUT'
                       AND j.reference_id IN (
                           SELECT sbi.batch_id::text
                           FROM settlement.settlement_batch_items sbi
                           WHERE sbi.sale_id = %s
                       )
                   )
                ORDER BY e.created_at ASC, e.id ASC
                """,
                (sale_ref, sale_id),
            )
            return [
                {
                    "entry_id": str(row[0]),
                    "journal_id": str(row[1]),
                    "journal_type": str(row[2]),
                    "account": str(row[3]),
                    "currency": str(row[4]).strip(),
                    "direction": str(row[5]),
                    "amount_minor": int(row[6]),
                    "reference_id": str(row[7]) if row[7] is not None else None,
                    "created_at": _iso_utc(row[8]),
                }
                for row in cur.fetchall()
            ]

    def list_sale_batch_history(self, sale_id: UUID) -> list[dict[str, Any]]:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT b.id, b.merchant_id, b.currency, b.item_count, b.total_net_minor,
                       b.status, b.failure_reason, sbi.is_active, sbi.created_at,
                       sbi.released_at, b.cutoff_at, b.updated_at
                FROM settlement.settlement_batch_items sbi
                JOIN settlement.settlement_batches b ON b.id = sbi.batch_id
                WHERE sbi.sale_id = %s
                ORDER BY sbi.created_at ASC, b.id ASC
                """,
                (sale_id,),
            )
            return [
                {
                    "batch_id": str(row[0]),
                    "merchant_id": str(row[1]),
                    "currency": str(row[2]).strip(),
                    "item_count": int(row[3]),
                    "total_net_minor": int(row[4]),
                    "status": str(row[5]),
                    "failure_reason": str(row[6]) if row[6] is not None else None,
                    "is_active": bool(row[7]),
                    "linked_at": _iso_utc(row[8]),
                    "released_at": _iso_utc(row[9]),
                    "cutoff_at": _iso_utc(row[10]),
                    "updated_at": _iso_utc(row[11]),
                }
                for row in cur.fetchall()
            ]

    def list_unbatched_sales(self) -> list[SaleSnapshot]:
        with self.open_monitoring_snapshot() as snap:
            return snap.list_unbatched_sales()

    def list_locked_batches(self) -> list[BatchSnapshot]:
        with self.open_monitoring_snapshot() as snap:
            return snap.list_locked_batches()

    def sync_alerts(self, candidates: list[AlertCandidate], now: datetime) -> None:
        active_keys = [c.dedup_key for c in candidates]
        with self._database.pool.connection() as conn:
            with conn.cursor() as cur:
                for cand in candidates:
                    cur.execute(
                        """
                        INSERT INTO audit.alerts
                          (id, dedup_key, code, severity, status, message,
                           entity_id, note, created_at, updated_at)
                        VALUES (%s, %s, %s, %s, 'OPEN', %s, %s, NULL, %s, %s)
                        ON CONFLICT (dedup_key) DO UPDATE
                        SET message = EXCLUDED.message,
                            severity = EXCLUDED.severity,
                            updated_at = EXCLUDED.updated_at
                        WHERE audit.alerts.status = 'OPEN'
                        """,
                        (
                            generate_uuidv7(int(now.timestamp() * 1000)),
                            cand.dedup_key,
                            cand.code,
                            cand.severity.value,
                            cand.message,
                            cand.entity_id,
                            now,
                            now,
                        ),
                    )
                if active_keys:
                    cur.execute(
                        """
                        UPDATE audit.alerts
                        SET status = 'RESOLVED', updated_at = %s
                        WHERE status = 'OPEN' AND NOT (dedup_key = ANY(%s))
                        """,
                        (now, active_keys),
                    )
                else:
                    cur.execute(
                        """
                        UPDATE audit.alerts
                        SET status = 'RESOLVED', updated_at = %s
                        WHERE status = 'OPEN'
                        """,
                        (now,),
                    )
            conn.commit()

    def list_alerts(
        self,
        *,
        status: AlertStatus | None = None,
        severity: AlertSeverity | None = None,
    ) -> list[Alert]:
        clauses: list[str] = []
        params: list[Any] = []
        if status is not None:
            clauses.append("status = %s")
            params.append(status.value)
        if severity is not None:
            clauses.append("severity = %s")
            params.append(severity.value)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        query = (
            "SELECT id, dedup_key, code, severity, status, message, "
            "entity_id, note, created_at, updated_at "
            f"FROM audit.alerts {where} ORDER BY created_at DESC, id DESC"
        )
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(query, params)
            return [self._map_alert(row) for row in cur.fetchall()]

    def count_open_alerts(self) -> int:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM audit.alerts WHERE status = 'OPEN'")
            row = cur.fetchone()
            return int(row[0]) if row is not None else 0

    def get_alert(self, alert_id: UUID) -> Alert | None:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, dedup_key, code, severity, status, message,
                       entity_id, note, created_at, updated_at
                FROM audit.alerts
                WHERE id = %s
                """,
                (alert_id,),
            )
            row = cur.fetchone()
            return self._map_alert(row) if row is not None else None

    def transition_alert(
        self,
        *,
        alert_id: UUID,
        status: AlertStatus,
        note: str | None,
        updated_at: datetime,
    ) -> AlertTransitionResult:
        with self._database.pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE audit.alerts
                    SET status = %s,
                        note = COALESCE(%s, note),
                        updated_at = %s
                    WHERE id = %s
                      AND (status <> 'RESOLVED' OR %s = 'RESOLVED')
                    RETURNING id, dedup_key, code, severity, status, message,
                              entity_id, note, created_at, updated_at
                    """,
                    (status.value, note, updated_at, alert_id, status.value),
                )
                row = cur.fetchone()
                if row is not None:
                    conn.commit()
                    return AlertTransitionResult(
                        outcome=AlertTransitionOutcome.UPDATED,
                        alert=self._map_alert(row),
                    )
                cur.execute(
                    """
                    SELECT id, dedup_key, code, severity, status, message,
                           entity_id, note, created_at, updated_at
                    FROM audit.alerts
                    WHERE id = %s
                    """,
                    (alert_id,),
                )
                existing_row = cur.fetchone()
            conn.commit()
            if existing_row is None:
                return AlertTransitionResult(outcome=AlertTransitionOutcome.NOT_FOUND)
            return AlertTransitionResult(
                outcome=AlertTransitionOutcome.ALREADY_RESOLVED,
                alert=self._map_alert(existing_row),
            )

    def get_total_sales(self) -> int:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM settlement.sales")
            row = cur.fetchone()
            return int(row[0]) if row is not None else 0

    def get_volumes_by_currency(self) -> list[CurrencyVolume]:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT settlement_currency,
                       COALESCE(SUM(settlement_gross_minor), 0),
                       COALESCE(SUM(net_merchant_minor), 0)
                FROM settlement.sales
                GROUP BY settlement_currency
                ORDER BY settlement_currency ASC
                """
            )
            return [
                CurrencyVolume(
                    currency=str(row[0]).strip(),
                    gross_minor=int(row[1]),
                    net_minor=int(row[2]),
                )
                for row in cur.fetchall()
            ]

    def get_last_reconciliation_passed(self) -> bool | None:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT passed FROM audit.reconciliation_reports ORDER BY id DESC LIMIT 1")
            row = cur.fetchone()
            return bool(row[0]) if row is not None else None

    def get_timeseries(
        self, from_dt: datetime, to_dt: datetime, bucket_seconds: int
    ) -> list[TimeseriesPoint]:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT to_timestamp(floor(extract(epoch FROM s.created_at) / %s) * %s) AS bucket_ts,
                       COUNT(*) AS sales_count,
                       COUNT(*) FILTER (WHERE b.status = 'PAID') AS settled_count
                FROM settlement.sales s
                LEFT JOIN settlement.settlement_batch_items sbi
                  ON sbi.sale_id = s.id AND sbi.is_active = TRUE
                LEFT JOIN settlement.settlement_batches b
                  ON b.id = sbi.batch_id
                WHERE s.created_at >= %s AND s.created_at < %s
                GROUP BY bucket_ts
                ORDER BY bucket_ts ASC
                """,
                (bucket_seconds, bucket_seconds, from_dt, to_dt),
            )
            return [
                TimeseriesPoint(
                    timestamp=row[0],
                    sales_count=int(row[1]),
                    settled_count=int(row[2]),
                )
                for row in cur.fetchall()
            ]

    @staticmethod
    def _map_alert(row: tuple[Any, ...]) -> Alert:
        return Alert(
            id=row[0],
            dedup_key=str(row[1]),
            code=str(row[2]),
            severity=AlertSeverity(str(row[3])),
            status=AlertStatus(str(row[4])),
            message=str(row[5]),
            entity_id=str(row[6]) if row[6] is not None else None,
            note=str(row[7]) if row[7] is not None else None,
            created_at=row[8],
            updated_at=row[9],
        )
