import {
  MerchantAlreadyExistsError,
  MerchantNotFoundError,
  MerchantVersionConflictError,
} from "../../domain/domain-errors";
import { Merchant } from "../../domain/merchant.entity";
import {
  ListMerchantsFilter,
  MerchantRepositoryPort,
} from "../../domain/merchant.repository.port";
import { MerchantStatus } from "../../domain/value-objects";
import { SqliteDatabase } from "./sqlite-database";

interface MerchantRow {
  id: string;
  name: string;
  settlement_currency: string;
  fee_bps: number;
  fixed_fee_minor: number;
  min_payout_minor: number;
  status: string;
  created_at: string;
  updated_at: string;
}

function mapRow(row: MerchantRow): Merchant {
  return {
    id: row.id,
    name: row.name,
    settlement_currency: row.settlement_currency,
    fee_bps: Number(row.fee_bps),
    fixed_fee_minor: Number(row.fixed_fee_minor),
    min_payout_minor: Number(row.min_payout_minor),
    status: row.status as MerchantStatus,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const msg = err.message;
  return (
    msg.includes("UNIQUE constraint failed") ||
    msg.includes("PRIMARY KEY constraint failed") ||
    msg.includes("SQLITE_CONSTRAINT_PRIMARYKEY")
  );
}

export class SqliteMerchantRepository implements MerchantRepositoryPort {
  constructor(private readonly sqlite: SqliteDatabase) {}

  insert(merchant: Merchant): Merchant {
    const db = this.sqlite.db;
    db.exec("BEGIN IMMEDIATE;");
    try {
      this.insertMerchantAndHistory(merchant);
      db.exec("COMMIT;");
      return merchant;
    } catch (err) {
      db.exec("ROLLBACK;");
      if (isUniqueConstraintError(err)) {
        throw new MerchantAlreadyExistsError(merchant.id);
      }
      throw err;
    }
  }

  bulkInsert(merchants: Merchant[]): Merchant[] {
    const db = this.sqlite.db;
    let currentId = "";
    db.exec("BEGIN IMMEDIATE;");
    try {
      for (const merchant of merchants) {
        currentId = merchant.id;
        this.insertMerchantAndHistory(merchant);
      }
      db.exec("COMMIT;");
      return merchants;
    } catch (err) {
      db.exec("ROLLBACK;");
      if (isUniqueConstraintError(err)) {
        throw new MerchantAlreadyExistsError(currentId);
      }
      throw err;
    }
  }

  findById(id: string): Merchant | null {
    const row = this.sqlite.db
      .prepare(
        `SELECT id, name, settlement_currency, fee_bps, fixed_fee_minor,
                min_payout_minor, status, created_at, updated_at
         FROM merchants
         WHERE id = ?`,
      )
      .get(id) as MerchantRow | undefined;

    return row ? mapRow(row) : null;
  }

  list(filter: ListMerchantsFilter): Merchant[] {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filter.status) {
      conditions.push("status = ?");
      params.push(filter.status);
    }
    if (filter.afterId) {
      conditions.push("id > ?");
      params.push(filter.afterId);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    params.push(filter.limit);

    const rows = this.sqlite.db
      .prepare(
        `SELECT id, name, settlement_currency, fee_bps, fixed_fee_minor,
                min_payout_minor, status, created_at, updated_at
         FROM merchants
         ${whereClause}
         ORDER BY id ASC
         LIMIT ?`,
      )
      .all(...params) as unknown as MerchantRow[];

    return rows.map(mapRow);
  }

  updateRules(merchant: Merchant, expectedVersion?: number): Merchant {
    const db = this.sqlite.db;
    db.exec("BEGIN IMMEDIATE;");
    try {
      const current = db
        .prepare("SELECT version FROM merchants WHERE id = ?")
        .get(merchant.id) as { version: number } | undefined;
      if (!current) {
        throw new MerchantNotFoundError(merchant.id);
      }
      const targetVersion = expectedVersion ?? current.version;
      const res = db
        .prepare(
          `UPDATE merchants
           SET fee_bps = ?, fixed_fee_minor = ?, min_payout_minor = ?, updated_at = ?,
               version = version + 1
           WHERE id = ? AND version = ?`,
        )
        .run(
          merchant.fee_bps,
          merchant.fixed_fee_minor,
          merchant.min_payout_minor,
          merchant.updated_at,
          merchant.id,
          targetVersion,
        );
      if (Number(res.changes) === 0) {
        throw new MerchantVersionConflictError(merchant.id);
      }
      db.exec("COMMIT;");
      return merchant;
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  updateStatus(
    merchant: Merchant,
    previousStatus: MerchantStatus,
    reason?: string,
    expectedVersion?: number,
  ): Merchant {
    const db = this.sqlite.db;
    db.exec("BEGIN IMMEDIATE;");
    try {
      const current = db
        .prepare("SELECT version FROM merchants WHERE id = ?")
        .get(merchant.id) as { version: number } | undefined;
      if (!current) {
        throw new MerchantNotFoundError(merchant.id);
      }
      const targetVersion = expectedVersion ?? current.version;
      const res = db
        .prepare(
          `UPDATE merchants
           SET status = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND version = ?`,
        )
        .run(merchant.status, merchant.updated_at, merchant.id, targetVersion);
      if (Number(res.changes) === 0) {
        throw new MerchantVersionConflictError(merchant.id);
      }

      db.prepare(
        `INSERT INTO merchant_status_history
           (merchant_id, previous_status, new_status, reason, changed_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        merchant.id,
        previousStatus,
        merchant.status,
        reason ?? null,
        merchant.updated_at,
      );

      db.exec("COMMIT;");
      return merchant;
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  updateRulesAtomic(id: string, transform: (current: Merchant) => Merchant): Merchant {
    const db = this.sqlite.db;
    db.exec("BEGIN IMMEDIATE;");
    try {
      const row = db
        .prepare(
          `SELECT id, name, settlement_currency, fee_bps, fixed_fee_minor,
                  min_payout_minor, status, created_at, updated_at, version
           FROM merchants
           WHERE id = ?`,
        )
        .get(id) as (MerchantRow & { version: number }) | undefined;
      if (!row) {
        throw new MerchantNotFoundError(id);
      }
      const updated = transform(mapRow(row));
      const res = db
        .prepare(
          `UPDATE merchants
           SET fee_bps = ?, fixed_fee_minor = ?, min_payout_minor = ?, updated_at = ?,
               version = version + 1
           WHERE id = ? AND version = ?`,
        )
        .run(
          updated.fee_bps,
          updated.fixed_fee_minor,
          updated.min_payout_minor,
          updated.updated_at,
          id,
          row.version,
        );
      if (Number(res.changes) === 0) {
        throw new MerchantVersionConflictError(id);
      }
      db.exec("COMMIT;");
      return updated;
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  updateStatusAtomic(
    id: string,
    transform: (current: Merchant) => { updated: Merchant; previousStatus: MerchantStatus; reason?: string },
  ): Merchant {
    const db = this.sqlite.db;
    db.exec("BEGIN IMMEDIATE;");
    try {
      const row = db
        .prepare(
          `SELECT id, name, settlement_currency, fee_bps, fixed_fee_minor,
                  min_payout_minor, status, created_at, updated_at, version
           FROM merchants
           WHERE id = ?`,
        )
        .get(id) as (MerchantRow & { version: number }) | undefined;
      if (!row) {
        throw new MerchantNotFoundError(id);
      }
      const { updated, previousStatus, reason } = transform(mapRow(row));
      const res = db
        .prepare(
          `UPDATE merchants
           SET status = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND version = ?`,
        )
        .run(updated.status, updated.updated_at, id, row.version);
      if (Number(res.changes) === 0) {
        throw new MerchantVersionConflictError(id);
      }

      db.prepare(
        `INSERT INTO merchant_status_history
           (merchant_id, previous_status, new_status, reason, changed_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(id, previousStatus, updated.status, reason ?? null, updated.updated_at);

      db.exec("COMMIT;");
      return updated;
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  ping(): boolean {
    return this.sqlite.ping();
  }

  private insertMerchantAndHistory(merchant: Merchant): void {
    this.sqlite.db
      .prepare(
        `INSERT INTO merchants
           (id, name, settlement_currency, fee_bps, fixed_fee_minor,
            min_payout_minor, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        merchant.id,
        merchant.name,
        merchant.settlement_currency,
        merchant.fee_bps,
        merchant.fixed_fee_minor,
        merchant.min_payout_minor,
        merchant.status,
        merchant.created_at,
        merchant.updated_at,
      );

    this.sqlite.db
      .prepare(
        `INSERT INTO merchant_status_history
           (merchant_id, previous_status, new_status, reason, changed_at)
         VALUES (?, NULL, ?, NULL, ?)`,
      )
      .run(merchant.id, merchant.status, merchant.created_at);
  }
}
