import {
  CurrencyExpectedTotal,
  PlannedSaleRequest,
  SeededMerchantSpec,
  SettlementSaleOutcome,
  SimAcceptedSale,
  SimOutcomeCounters,
  SimRun,
  SimRunStatus,
} from "./entities";

export interface SimRepositoryPort {
  createRun(run: SimRun): void;
  updateRunStatus(
    runId: string,
    status: SimRunStatus,
    endedAt: string | null,
    counters: SimOutcomeCounters,
  ): void;
  recordAcceptedSale(sale: SimAcceptedSale): void;
  recordAcceptedSalesBatch(sales: readonly SimAcceptedSale[]): void;
  getRun(runId: string): SimRun | null;
  listRuns(): SimRun[];
  getCurrencyTotalsForRun(runId: string): CurrencyExpectedTotal[];
  getAllCurrencyTotals(): CurrencyExpectedTotal[];
}

export interface MerchantApiPort {
  bulkCreate(merchants: SeededMerchantSpec[]): Promise<number>;
}

export interface SettlementApiPort {
  createSale(
    request: PlannedSaleRequest,
    signal?: AbortSignal,
  ): Promise<SettlementSaleOutcome>;
  runSettlement(body?: Record<string, unknown>): Promise<Record<string, unknown>>;
  countSalesByCurrency(currency: string): Promise<bigint>;
}

export interface FxFaultConfig {
  outage_enabled: boolean;
  latency_ms: number;
  primary_failover: boolean;
}

export interface FxApiPort {
  flushCache(): Promise<void>;
  configureFaults(config: FxFaultConfig): Promise<Record<string, unknown>>;
}

export interface AuditMetricsVolume {
  currency: string;
  gross_minor: number;
  net_minor: number;
}

export interface AuditMetricsSummary {
  total_sales: number;
  open_alerts: number;
  last_reconciliation_passed: boolean | null;
  volumes_by_currency: AuditMetricsVolume[];
}

export interface AuditApiPort {
  runReconciliation(): Promise<{ passed: boolean }>;
  getMetricsSummary(): Promise<AuditMetricsSummary>;
}
