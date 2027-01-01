import {
  CurrencyExpectedTotal,
  SimAcceptedSale,
  SimOutcomeCounters,
  SimRun,
  SimRunStatus,
} from "../../domain/entities";
import { SimRepositoryPort } from "../../domain/ports";
import { SqliteDatabase } from "./sqlite-database";

interface SimRunRow {
  run_id: string;
  preset: string | null;
  status: string;
  seed: number;
  started_at: string;
  ended_at: string | null;
  total_sent: number;
  count_201: number;
  count_200: number;
  count_409: number;
  count_422: number;
  count_503: number;
  count_other_error: number;
}

function mapRun(row: SimRunRow): SimRun {
  return {
    run_id: row.run_id,
    preset: row.preset,
    status: row.status as SimRunStatus,
    seed: Number(row.seed),
    started_at: row.started_at,
    ended_at: row.ended_at,
    counters: {
      total_sent: Number(row.total_sent),
      count_201: Number(row.count_201),
      count_200: Number(row.count_200),
      count_409: Number(row.count_409),
      count_422: Number(row.count_422),
      count_503: Number(row.count_503),
      count_other_error: Number(row.count_other_error),
    },
  };
}

export class SqliteSimRepository implements SimRepositoryPort {
  constructor(private readonly sqlite: SqliteDatabase) {}

  createRun(run: SimRun): void {
    this.sqlite.db
      .prepare(
        `INSERT INTO sim_runs (
          run_id, preset, status, seed, started_at, ended_at,
          total_sent, count_201, count_200, count_409, count_422, count_503, count_other_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.run_id,
        run.preset,
        run.status,
        run.seed,
        run.started_at,
        run.ended_at,
        run.counters.total_sent,
        run.counters.count_201,
        run.counters.count_200,
        run.counters.count_409,
        run.counters.count_422,
        run.counters.count_503,
        run.counters.count_other_error,
      );
  }

  updateRunStatus(
    runId: string,
    status: SimRunStatus,
    endedAt: string | null,
    counters: SimOutcomeCounters,
  ): void {
    this.sqlite.db
      .prepare(
        `UPDATE sim_runs
         SET status = ?, ended_at = ?,
             total_sent = ?, count_201 = ?, count_200 = ?, count_409 = ?,
             count_422 = ?, count_503 = ?, count_other_error = ?
         WHERE run_id = ?`,
      )
      .run(
        status,
        endedAt,
        counters.total_sent,
        counters.count_201,
        counters.count_200,
        counters.count_409,
        counters.count_422,
        counters.count_503,
        counters.count_other_error,
        runId,
      );
  }

  recordAcceptedSale(sale: SimAcceptedSale): void {
    this.recordAcceptedSalesBatch([sale]);
  }

  recordAcceptedSalesBatch(sales: readonly SimAcceptedSale[]): void {
    if (sales.length === 0) {
      return;
    }
    const db = this.sqlite.db;
    const stmt = db.prepare(
      `INSERT OR IGNORE INTO sim_accepted_sales (
        run_id, sale_id, merchant_id, transaction_id,
        presentment_currency, presentment_amount_minor,
        settlement_currency, settlement_gross_minor,
        fee_minor, net_merchant_minor, accepted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    db.exec("BEGIN IMMEDIATE;");
    try {
      for (const sale of sales) {
        stmt.run(
          sale.run_id,
          sale.sale_id,
          sale.merchant_id,
          sale.transaction_id,
          sale.presentment_currency,
          sale.presentment_amount_minor,
          sale.settlement_currency,
          sale.settlement_gross_minor,
          sale.fee_minor,
          sale.net_merchant_minor,
          sale.accepted_at,
        );
      }
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }

  getRun(runId: string): SimRun | null {
    const row = this.sqlite.db
      .prepare("SELECT * FROM sim_runs WHERE run_id = ?")
      .get(runId) as SimRunRow | undefined;
    return row ? mapRun(row) : null;
  }

  listRuns(): SimRun[] {
    const rows = this.sqlite.db
      .prepare("SELECT * FROM sim_runs ORDER BY started_at DESC, rowid DESC")
      .all() as unknown as SimRunRow[];
    return rows.map(mapRun);
  }

  getCurrencyTotalsForRun(runId: string): CurrencyExpectedTotal[] {
    const rows = this.sqlite.db
      .prepare(
        `SELECT settlement_currency,
                COUNT(*) AS cnt,
                COALESCE(SUM(settlement_gross_minor), 0) AS gross_sum
         FROM sim_accepted_sales
         WHERE run_id = ?
         GROUP BY settlement_currency
         ORDER BY settlement_currency ASC`,
      )
      .all(runId) as unknown as Array<{
      settlement_currency: string;
      cnt: number;
      gross_sum: number;
    }>;

    return rows.map((row) => ({
      currency: row.settlement_currency,
      count: BigInt(row.cnt),
      gross_minor: BigInt(row.gross_sum),
    }));
  }

  getAllCurrencyTotals(): CurrencyExpectedTotal[] {
    const rows = this.sqlite.db
      .prepare(
        `SELECT settlement_currency,
                COUNT(DISTINCT sale_id) AS cnt,
                COALESCE(SUM(settlement_gross_minor), 0) AS gross_sum
         FROM sim_accepted_sales
         GROUP BY settlement_currency
         ORDER BY settlement_currency ASC`,
      )
      .all() as unknown as Array<{
      settlement_currency: string;
      cnt: number;
      gross_sum: number;
    }>;

    return rows.map((row) => ({
      currency: row.settlement_currency,
      count: BigInt(row.cnt),
      gross_minor: BigInt(row.gross_sum),
    }));
  }
}
