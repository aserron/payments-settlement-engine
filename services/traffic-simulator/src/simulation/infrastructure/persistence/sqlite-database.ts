import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Node 22 built-in SQLite wrapper enforcing WAL durability, busy timeout, and FK constraints.
 */
export class SqliteDatabase {
  public readonly db: DatabaseSync;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      mkdirSync(dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sim_runs (
        run_id            TEXT    PRIMARY KEY,
        preset            TEXT    NULL,
        status            TEXT    NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'STOPPED', 'FAILED')),
        seed              INTEGER NOT NULL,
        started_at        TEXT    NOT NULL,
        ended_at          TEXT    NULL,
        total_sent        INTEGER NOT NULL DEFAULT 0,
        count_201         INTEGER NOT NULL DEFAULT 0,
        count_200         INTEGER NOT NULL DEFAULT 0,
        count_409         INTEGER NOT NULL DEFAULT 0,
        count_422         INTEGER NOT NULL DEFAULT 0,
        count_503         INTEGER NOT NULL DEFAULT 0,
        count_other_error INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sim_accepted_sales (
        run_id                   TEXT    NOT NULL REFERENCES sim_runs(run_id) ON DELETE CASCADE,
        sale_id                  TEXT    NOT NULL,
        merchant_id              TEXT    NOT NULL,
        transaction_id           TEXT    NOT NULL,
        presentment_currency     TEXT    NOT NULL,
        presentment_amount_minor INTEGER NOT NULL,
        settlement_currency      TEXT    NOT NULL,
        settlement_gross_minor   INTEGER NOT NULL,
        fee_minor                INTEGER NOT NULL,
        net_merchant_minor       INTEGER NOT NULL,
        accepted_at              TEXT    NOT NULL,
        PRIMARY KEY (run_id, sale_id)
      );

      CREATE INDEX IF NOT EXISTS idx_sim_accepted_sales_run_currency
        ON sim_accepted_sales (run_id, settlement_currency);
    `);
  }

  close(): void {
    this.db.close();
  }
}
