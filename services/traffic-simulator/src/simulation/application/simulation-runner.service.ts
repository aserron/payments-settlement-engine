import { randomUUID } from "node:crypto";
import { DomainError } from "../domain/domain-errors";
import {
  SimOutcomeCounters,
  SimRun,
  WorkloadConfig,
} from "../domain/entities";
import { SettlementApiPort, SimRepositoryPort } from "../domain/ports";
import {
  DEFAULT_CURRENCY_WEIGHTS,
  generateWorkloadPlan,
} from "../domain/workload-generator";
import { MerchantSetupService } from "./merchant-setup.service";

export interface StartRunInput {
  preset?: string;
  seed?: number;
  tps?: number;
  duration_seconds?: number;
  duplicate_ratio_bps?: number;
  merchant_count?: number;
}

interface ActiveRun {
  controller: AbortController;
  counters: SimOutcomeCounters;
  completion: Promise<void>;
}

function emptyCounters(): SimOutcomeCounters {
  return {
    total_sent: 0,
    count_201: 0,
    count_200: 0,
    count_409: 0,
    count_422: 0,
    count_503: 0,
    count_other_error: 0,
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class SimulationRunnerService {
  private readonly activeRuns = new Map<string, ActiveRun>();

  constructor(
    private readonly repository: SimRepositoryPort,
    private readonly merchantSetup: MerchantSetupService,
    private readonly settlementApi: SettlementApiPort,
  ) {}

  async startRun(input: StartRunInput): Promise<SimRun> {
    const seed = input.seed ?? 1001;
    const tps = input.tps ?? 20;
    const durationSeconds = input.duration_seconds ?? 2;
    const duplicateRatioBps = input.duplicate_ratio_bps ?? 500;
    const merchantCount = input.merchant_count ?? 10;

    if (!Number.isInteger(seed)) {
      throw DomainError.badRequest("INVALID_SEED", "seed must be an integer.");
    }
    if (!Number.isInteger(tps) || tps < 1 || tps > 1000) {
      throw DomainError.badRequest("INVALID_TPS", "tps must be an integer between 1 and 1000.");
    }
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 3600) {
      throw DomainError.badRequest(
        "INVALID_DURATION",
        "duration_seconds must be an integer between 1 and 3600.",
      );
    }
    if (
      !Number.isInteger(duplicateRatioBps) ||
      duplicateRatioBps < 0 ||
      duplicateRatioBps > 10000
    ) {
      throw DomainError.badRequest(
        "INVALID_DUPLICATE_RATIO",
        "duplicate_ratio_bps must be between 0 and 10000.",
      );
    }

    const merchantIds = await this.merchantSetup.ensureMerchantIds(seed, merchantCount);
    const config: WorkloadConfig = {
      seed,
      totalRequests: tps * durationSeconds,
      tps,
      zipfExponent: 1.1,
      duplicateRatioBps,
      mutationRatioBps: 0,
      crossMerchantDupRatioBps: 0,
      currencyWeights: DEFAULT_CURRENCY_WEIGHTS,
      ticketMedianMinor: 5000,
      ticketSigma: 0.6,
    };

    const runId = randomUUID();
    const counters = emptyCounters();
    const run: SimRun = {
      run_id: runId,
      preset: input.preset ?? null,
      status: "RUNNING",
      seed,
      started_at: new Date().toISOString(),
      ended_at: null,
      counters,
    };
    this.repository.createRun(run);

    const controller = new AbortController();
    const completion = this.executeWorkload(runId, config, merchantIds, counters, controller.signal);
    this.activeRuns.set(runId, { controller, counters, completion });

    return run;
  }

  stopRun(runId: string): SimRun {
    const existing = this.repository.getRun(runId);
    if (!existing) {
      throw DomainError.notFound("RUN_NOT_FOUND", `Simulation run '${runId}' was not found.`);
    }
    if (existing.status !== "RUNNING") {
      throw DomainError.conflict(
        "RUN_NOT_RUNNING",
        `Simulation run '${runId}' is already ${existing.status}.`,
      );
    }

    const active = this.activeRuns.get(runId);
    if (active) {
      active.controller.abort();
      const stoppedAt = new Date().toISOString();
      this.repository.updateRunStatus(runId, "STOPPED", stoppedAt, active.counters);
      this.activeRuns.delete(runId);
      return {
        ...existing,
        status: "STOPPED",
        ended_at: stoppedAt,
        counters: { ...active.counters },
      };
    }

    const stoppedAt = new Date().toISOString();
    this.repository.updateRunStatus(runId, "STOPPED", stoppedAt, existing.counters);
    return { ...existing, status: "STOPPED", ended_at: stoppedAt };
  }

  getRun(runId: string): SimRun {
    const run = this.repository.getRun(runId);
    if (!run) {
      throw DomainError.notFound("RUN_NOT_FOUND", `Simulation run '${runId}' was not found.`);
    }
    return run;
  }

  listRuns(): SimRun[] {
    return this.repository.listRuns();
  }

  async waitForRun(runId: string): Promise<void> {
    const active = this.activeRuns.get(runId);
    if (active) {
      await active.completion;
    }
  }

  private async executeWorkload(
    runId: string,
    config: WorkloadConfig,
    merchantIds: readonly string[],
    counters: SimOutcomeCounters,
    signal: AbortSignal,
  ): Promise<void> {
    const plan = generateWorkloadPlan(config, merchantIds);
    const intervalMs = Math.max(0, Math.floor(1000 / Math.max(1, config.tps)));

    try {
      for (const req of plan) {
        if (signal.aborted) {
          break;
        }
        try {
          const outcome = await this.settlementApi.createSale(req, signal);
          counters.total_sent++;
          if (outcome.status === 201 && outcome.sale) {
            counters.count_201++;
            this.repository.recordAcceptedSale({
              run_id: runId,
              sale_id: outcome.sale.sale_id,
              merchant_id: outcome.sale.merchant_id,
              transaction_id: outcome.sale.transaction_id,
              presentment_currency: outcome.sale.presentment_currency,
              presentment_amount_minor: outcome.sale.presentment_amount_minor,
              settlement_currency: outcome.sale.settlement_currency,
              settlement_gross_minor: outcome.sale.settlement_gross_minor,
              fee_minor: outcome.sale.fee_minor,
              net_merchant_minor: outcome.sale.net_merchant_minor,
              accepted_at: outcome.sale.created_at,
            });
          } else if (outcome.status === 200) {
            counters.count_200++;
          } else if (outcome.status === 409) {
            counters.count_409++;
          } else if (outcome.status === 422) {
            counters.count_422++;
          } else if (outcome.status === 503) {
            counters.count_503++;
          } else {
            counters.count_other_error++;
          }
        } catch {
          if (signal.aborted) {
            break;
          }
          counters.total_sent++;
          counters.count_other_error++;
        }

        if (intervalMs > 0 && !signal.aborted) {
          await sleep(intervalMs, signal);
        }
      }

      if (!signal.aborted) {
        this.repository.updateRunStatus(
          runId,
          "COMPLETED",
          new Date().toISOString(),
          counters,
        );
      }
    } catch {
      if (!signal.aborted) {
        this.repository.updateRunStatus(
          runId,
          "FAILED",
          new Date().toISOString(),
          counters,
        );
      }
    } finally {
      this.activeRuns.delete(runId);
    }
  }
}
