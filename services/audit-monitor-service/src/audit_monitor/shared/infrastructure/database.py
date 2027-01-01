"""PostgreSQL connection pool wrapper using least-privilege audit_app credentials."""

from psycopg_pool import ConnectionPool


class Database:
    """Manages psycopg connection pooling and idempotent audit schema initialization."""

    def __init__(self, db_url: str) -> None:
        self._db_url = db_url
        self._pool: ConnectionPool | None = None

    @property
    def pool(self) -> ConnectionPool:
        if self._pool is None:
            raise RuntimeError("Database pool has not been opened.")
        return self._pool

    def open(self) -> None:
        if self._pool is None:
            self._pool = ConnectionPool(
                conninfo=self._db_url,
                min_size=1,
                max_size=10,
                open=True,
            )

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close()
            self._pool = None

    def ensure_audit_schema(self) -> None:
        """Create audit-owned tables idempotently without touching settlement.*."""
        with self.pool.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS audit.reconciliation_reports (
                        id                         UUID        PRIMARY KEY,
                        passed                     BOOLEAN     NOT NULL,
                        zero_sum_ledger            JSONB       NOT NULL,
                        merchant_payable_integrity JSONB       NOT NULL,
                        active_sale_batch_1to1     JSONB       NOT NULL,
                        fx_quote_expiry_compliance JSONB       NOT NULL,
                        created_at                 TIMESTAMPTZ NOT NULL
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE INDEX IF NOT EXISTS idx_reconciliation_reports_created_id
                        ON audit.reconciliation_reports (id DESC)
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS audit.alerts (
                        id         UUID         PRIMARY KEY,
                        dedup_key  VARCHAR(256) NOT NULL UNIQUE,
                        code       VARCHAR(64)  NOT NULL,
                        severity   VARCHAR(16)  NOT NULL
                            CHECK (severity IN ('WARNING', 'CRITICAL')),
                        status     VARCHAR(16)  NOT NULL
                            CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
                        message    TEXT         NOT NULL,
                        entity_id  VARCHAR(256) NULL,
                        note       VARCHAR(500) NULL,
                        created_at TIMESTAMPTZ  NOT NULL,
                        updated_at TIMESTAMPTZ  NOT NULL
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE INDEX IF NOT EXISTS idx_audit_alerts_status_severity
                        ON audit.alerts (status, severity, created_at DESC)
                    """
                )
            conn.commit()
