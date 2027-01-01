"""PostgreSQL adapters for read-only settlement.* inspection and audit.* persistence."""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from uuid import UUID

import psycopg

from audit_monitor.reconciliation.domain.models import (
    BatchItemSnapshot,
    BatchSnapshot,
    InvariantResult,
    LedgerEntrySnapshot,
    ReconciliationReport,
    SaleSnapshot,
)
from audit_monitor.shared.infrastructure.database import Database


def _serialize_invariant(result: InvariantResult) -> str:
    return json.dumps(
        {
            "passed": result.passed,
            "violation_count": result.violation_count,
            "details": list(result.details),
        }
    )


def _deserialize_invariant(raw: Any) -> InvariantResult:
    data: dict[str, Any] = json.loads(raw) if isinstance(raw, str) else dict(raw)
    return InvariantResult(
        passed=bool(data["passed"]),
        violation_count=int(data["violation_count"]),
        details=tuple(str(item) for item in data.get("details", ())),
    )


class _PostgresSnapshotSession:
    """Executes all reconciliation queries inside a single REPEATABLE READ cursor."""

    def __init__(self, cur: psycopg.Cursor[Any]) -> None:
        self._cur = cur

    def list_sales(self) -> list[SaleSnapshot]:
        self._cur.execute(
            """
            SELECT id, merchant_id, presentment_currency, settlement_currency,
                   settlement_gross_minor, fee_minor, net_merchant_minor,
                   fx_quote_id, locked_rate, created_at
            FROM settlement.sales
            ORDER BY id ASC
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

    def list_ledger_entries(self) -> list[LedgerEntrySnapshot]:
        self._cur.execute(
            """
            SELECT id, journal_id, account, currency, direction,
                   amount_minor, reference_id, created_at
            FROM settlement.ledger_entries
            ORDER BY id ASC
            """
        )
        return [
            LedgerEntrySnapshot(
                id=row[0],
                journal_id=row[1],
                account=str(row[2]),
                currency=str(row[3]).strip(),
                direction=str(row[4]),
                amount_minor=int(row[5]),
                reference_id=str(row[6]) if row[6] is not None else None,
                created_at=row[7],
            )
            for row in self._cur.fetchall()
        ]

    def list_batches(self) -> list[BatchSnapshot]:
        self._cur.execute(
            """
            SELECT id, merchant_id, currency, item_count, total_net_minor,
                   status, failure_reason, cutoff_at, created_at, updated_at
            FROM settlement.settlement_batches
            ORDER BY id ASC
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

    def list_batch_items(self) -> list[BatchItemSnapshot]:
        self._cur.execute(
            """
            SELECT id, batch_id, sale_id, net_merchant_minor,
                   is_active, created_at, released_at
            FROM settlement.settlement_batch_items
            ORDER BY id ASC
            """
        )
        return [
            BatchItemSnapshot(
                id=row[0],
                batch_id=row[1],
                sale_id=row[2],
                net_merchant_minor=int(row[3]),
                is_active=bool(row[4]),
                created_at=row[5],
                released_at=row[6],
            )
            for row in self._cur.fetchall()
        ]


class PostgresReconciliationRepository:
    """Implements SettlementReadPort (REPEATABLE READ) and ReconciliationRepositoryPort."""

    def __init__(self, database: Database) -> None:
        self._database = database

    @contextmanager
    def open_snapshot(self) -> Iterator[_PostgresSnapshotSession]:
        with self._database.pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
                try:
                    yield _PostgresSnapshotSession(cur)
                finally:
                    conn.rollback()

    def list_sales(self) -> list[SaleSnapshot]:
        with self.open_snapshot() as snap:
            return snap.list_sales()

    def list_ledger_entries(self) -> list[LedgerEntrySnapshot]:
        with self.open_snapshot() as snap:
            return snap.list_ledger_entries()

    def list_batches(self) -> list[BatchSnapshot]:
        with self.open_snapshot() as snap:
            return snap.list_batches()

    def list_batch_items(self) -> list[BatchItemSnapshot]:
        with self.open_snapshot() as snap:
            return snap.list_batch_items()

    def save_report(self, report: ReconciliationReport) -> None:
        with self._database.pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO audit.reconciliation_reports
                      (id, passed, zero_sum_ledger, merchant_payable_integrity,
                       active_sale_batch_1to1, fx_quote_expiry_compliance, created_at)
                    VALUES (%s, %s, %s::jsonb, %s::jsonb, %s::jsonb, %s::jsonb, %s)
                    """,
                    (
                        report.id,
                        report.passed,
                        _serialize_invariant(report.zero_sum_ledger),
                        _serialize_invariant(report.merchant_payable_integrity),
                        _serialize_invariant(report.active_sale_batch_1to1),
                        _serialize_invariant(report.fx_quote_expiry_compliance),
                        report.created_at,
                    ),
                )
            conn.commit()

    def get_report(self, report_id: UUID) -> ReconciliationReport | None:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, passed, zero_sum_ledger, merchant_payable_integrity,
                       active_sale_batch_1to1, fx_quote_expiry_compliance, created_at
                FROM audit.reconciliation_reports
                WHERE id = %s
                """,
                (report_id,),
            )
            row = cur.fetchone()
            if row is None:
                return None
            return self._map_report(row)

    def list_reports(self, before_id: UUID | None, limit: int) -> list[ReconciliationReport]:
        with self._database.pool.connection() as conn, conn.cursor() as cur:
            if before_id is None:
                cur.execute(
                    """
                    SELECT id, passed, zero_sum_ledger, merchant_payable_integrity,
                           active_sale_batch_1to1, fx_quote_expiry_compliance, created_at
                    FROM audit.reconciliation_reports
                    ORDER BY id DESC
                    LIMIT %s
                    """,
                    (limit,),
                )
            else:
                cur.execute(
                    """
                    SELECT id, passed, zero_sum_ledger, merchant_payable_integrity,
                           active_sale_batch_1to1, fx_quote_expiry_compliance, created_at
                    FROM audit.reconciliation_reports
                    WHERE id < %s
                    ORDER BY id DESC
                    LIMIT %s
                    """,
                    (before_id, limit),
                )
            return [self._map_report(row) for row in cur.fetchall()]

    @staticmethod
    def _map_report(row: tuple[Any, ...]) -> ReconciliationReport:
        return ReconciliationReport(
            id=row[0],
            passed=bool(row[1]),
            zero_sum_ledger=_deserialize_invariant(row[2]),
            merchant_payable_integrity=_deserialize_invariant(row[3]),
            active_sale_batch_1to1=_deserialize_invariant(row[4]),
            fx_quote_expiry_compliance=_deserialize_invariant(row[5]),
            created_at=row[6],
        )
