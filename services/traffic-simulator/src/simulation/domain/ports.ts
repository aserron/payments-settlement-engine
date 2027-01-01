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
  getRun(runId: string): SimRun | null;
  listRuns(): SimRun[];
  getCurrencyTotalsForRun(runId: string): CurrencyExpectedTotal[];
}

export interface MerchantApiPort {
  bulkCreate(merchants: SeededMerchantSpec[]): Promise<number>;
}

export interface SettlementApiPort {
  createSale(
    request: PlannedSaleRequest,
    signal?: AbortSignal,
  ): Promise<SettlementSaleOutcome>;
}
