import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface SqlitePragmas {
  readonly journalMode: string;
  readonly busyTimeout: number;
  readonly foreignKeys: number;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS merchants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    settlement_currency TEXT NOT NULL,
    fee_bps INTEGER NOT NULL CHECK (fee_bps >= 0 AND fee_bps <= 10000),
    fixed_fee_minor INTEGER NOT NULL CHECK (fixed_fee_minor >= 0),
    min_payout_minor INTEGER NOT NULL CHECK (min_payout_minor >= 0),
    status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PAYOUT_HOLD')),
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_merchants_status_id
    ON merchants(status, id);

CREATE TABLE IF NOT EXISTS merchant_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE RESTRICT,
    previous_status TEXT,
    new_status TEXT NOT NULL CHECK (new_status IN ('ACTIVE', 'SUSPENDED', 'PAYOUT_HOLD')),
    reason TEXT,
    changed_at TEXT NOT NULL
);
`;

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
    this.db.exec(SCHEMA_SQL);
    this.ensureVersionColumn();
  }

  private ensureVersionColumn(): void {
    const columns = this.db.prepare("PRAGMA table_info(merchants);").all() as Array<{ name: string }>;
    if (!columns.some((col) => col.name === "version")) {
      this.db.exec("ALTER TABLE merchants ADD COLUMN version INTEGER NOT NULL DEFAULT 1;");
    }
  }

  getPragmas(): SqlitePragmas {
    const journalRow = this.db.prepare("PRAGMA journal_mode;").get() as
      | { journal_mode: string }
      | undefined;
    const timeoutRow = this.db.prepare("PRAGMA busy_timeout;").get() as
      | { timeout: number }
      | undefined;
    const fkRow = this.db.prepare("PRAGMA foreign_keys;").get() as
      | { foreign_keys: number }
      | undefined;

    return {
      journalMode: String(journalRow?.journal_mode ?? "").toLowerCase(),
      busyTimeout: Number(timeoutRow?.timeout ?? 0),
      foreignKeys: Number(fkRow?.foreign_keys ?? 0),
    };
  }

  ping(): boolean {
    const row = this.db.prepare("SELECT 1 AS ok;").get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  close(): void {
    this.db.close();
  }
}
