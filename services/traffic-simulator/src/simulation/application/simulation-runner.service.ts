import { randomUUID } from "node:crypto";
import { DomainError } from "../domain/domain-errors";
import {
  SimAcceptedSale,
  SimOutcomeCounters,
  SimRun,
  WorkloadConfig,
} from "../domain/entities";
import {
  FxApiPort,
  SettlementApiPort,
  SimRepositoryPort,
} from "../domain/ports";
import {
  DEFAULT_CURRENCY_WEIGHTS,
  generateWorkloadPlan,
} from "../domain/workload-generator";
import {
  SimulationPreset,
  YamlPresetLoader,
} from "../infrastructure/presets/yaml-preset-loader";
import { FaultLeaseCoordinator } from "./fault-lease.coordinator";
import { MerchantSetupService } from "./merchant-setup.service";

const SALE_FLUSH_BATCH_SIZE = 50;
const SALE_FLUSH_INTERVAL_MS = 200;

export interface RunTelemetrySnapshot {
  run_id: string;
  status: string;
  current_tps: number;
  counters: SimOutcomeCounters;
  latency_p50_ms: number;
  latency_p95_ms: number;
  latency_p99_ms: number;
  timestamp: string;
}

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
  stopRequested: boolean;
  counters: SimOutcomeCounters;
  latenciesMs: number[];
  pendingSales: SimAcceptedSale[];
  lastFlushAtMs: number;
  startedAtMs: number;
  completion: Promise<void>;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 100) / 100;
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
    private readonly fxApi?: FxApiPort,
    private readonly presetLoader?: YamlPresetLoader,
    private readonly faultCoordinator: FaultLeaseCoordinator = new FaultLeaseCoordinator(),
  ) {}

  async startRun(input: StartRunInput): Promise<SimRun> {
    let preset: SimulationPreset | undefined;
    if (input.preset !== undefined && input.preset !== "") {
      preset = this.presetLoader?.get(input.preset);
      if (!preset) {
        throw DomainError.unprocessable(
          "UNKNOWN_PRESET",
          `Preset '${input.preset}' was not found.`,
        );
      }
    }

    const seed = input.seed ?? preset?.seed ?? 1001;
    const tps = input.tps ?? preset?.tps ?? 20;
    const durationSeconds = input.duration_seconds ?? preset?.duration_seconds ?? 2;
    const duplicateRatioBps =
      input.duplicate_ratio_bps ?? preset?.duplicate_ratio_bps ?? 500;
    const merchantCount = input.merchant_count ?? preset?.merchant_count ?? 10;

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

    const runId = randomUUID();
    const counters = emptyCounters();
    const startedAtMs = Date.now();

    const merchantIds = await this.merchantSetup.ensureMerchantIds(seed, merchantCount);
    let hasFaultLease = false;
    if (preset && this.fxApi) {
      if (preset.fx_flush_cache) {
        await this.fxApi.flushCache();
      }
      if (preset.fx_faults) {
        const merged = this.faultCoordinator.acquire(runId, preset.fx_faults);
        await this.fxApi.configureFaults(merged);
        hasFaultLease = Boolean(preset.restore_fx_faults_on_finish);
      }
    }

    const config: WorkloadConfig = {
      seed,
      totalRequests: tps * durationSeconds,
      tps,
      zipfExponent: preset?.zipf_exponent ?? 1.1,
      duplicateRatioBps,
      mutationRatioBps: preset?.mutation_ratio_bps ?? 0,
      crossMerchantDupRatioBps: preset?.cross_merchant_dup_ratio_bps ?? 0,
      currencyWeights:
        preset && preset.currency_weights.length > 0
          ? preset.currency_weights
          : DEFAULT_CURRENCY_WEIGHTS,
      ticketMedianMinor: preset?.ticket_median_minor ?? 5000,
      ticketSigma: preset?.ticket_sigma ?? 0.6,
    };

    const run: SimRun = {
      run_id: runId,
      preset: preset?.name ?? null,
      status: "RUNNING",
      seed,
      started_at: new Date(startedAtMs).toISOString(),
      ended_at: null,
      counters,
    };
    this.repository.createRun(run);

    const controller = new AbortController();
    const activeRun: ActiveRun = {
      controller,
      stopRequested: false,
      counters,
      latenciesMs: [],
      pendingSales: [],
      lastFlushAtMs: startedAtMs,
      startedAtMs,
      completion: Promise.resolve(),
    };
    this.activeRuns.set(runId, activeRun);

    activeRun.completion = this.executeWorkload(
      runId,
      config,
      merchantIds,
      activeRun,
      hasFaultLease,
    );

    return run;
  }

  getTelemetry(runId: string): RunTelemetrySnapshot {
    const run = this.getRun(runId);
    const active = this.activeRuns.get(runId);
    if (active) {
      const elapsedSec = Math.max(0.1, (Date.now() - active.startedAtMs) / 1000);
      return {
        run_id: runId,
        status: run.status,
        current_tps: Math.round((active.counters.total_sent / elapsedSec) * 100) / 100,
        counters: { ...active.counters },
        latency_p50_ms: percentile(active.latenciesMs, 50),
        latency_p95_ms: percentile(active.latenciesMs, 95),
        latency_p99_ms: percentile(active.latenciesMs, 99),
        timestamp: new Date().toISOString(),
      };
    }

    const endMs = run.ended_at ? Date.parse(run.ended_at) : Date.now();
    const elapsedSec = Math.max(0.1, (endMs - Date.parse(run.started_at)) / 1000);
    return {
      run_id: runId,
      status: run.status,
      current_tps: Math.round((run.counters.total_sent / elapsedSec) * 100) / 100,
      counters: { ...run.counters },
      latency_p50_ms: 0,
      latency_p95_ms: 0,
      latency_p99_ms: 0,
      timestamp: new Date().toISOString(),
    };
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
      active.stopRequested = true;
      active.controller.abort();
      this.flushPendingSales(active);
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

  private flushPendingSales(active: ActiveRun): void {
    if (active.pendingSales.length === 0) {
      return;
    }
    const batch = active.pendingSales.splice(0, active.pendingSales.length);
    this.repository.recordAcceptedSalesBatch(batch);
    active.lastFlushAtMs = Date.now();
  }

  private async executeWorkload(
    runId: string,
    config: WorkloadConfig,
    merchantIds: readonly string[],
    active: ActiveRun,
    releaseFaultLeaseOnFinish: boolean,
  ): Promise<void> {
    const { counters, latenciesMs, controller } = active;
    const signal = controller.signal;
    const plan = generateWorkloadPlan(config, merchantIds);
    const intervalMs = Math.max(0, Math.floor(1000 / Math.max(1, config.tps)));

    try {
      for (const req of plan) {
        if (signal.aborted || active.stopRequested) {
          break;
        }
        const reqStart = performance.now();
        try {
          const outcome = await this.settlementApi.createSale(req, signal);
          latenciesMs.push(performance.now() - reqStart);
          if (latenciesMs.length > 2000) {
            latenciesMs.shift();
          }
          counters.total_sent++;
          if (outcome.status === 201 && outcome.sale) {
            counters.count_201++;
            active.pendingSales.push({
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
            if (
              active.pendingSales.length >= SALE_FLUSH_BATCH_SIZE ||
              Date.now() - active.lastFlushAtMs >= SALE_FLUSH_INTERVAL_MS
            ) {
              this.flushPendingSales(active);
            }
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
          if (signal.aborted || active.stopRequested) {
            break;
          }
          counters.total_sent++;
          counters.count_other_error++;
        }

        if (intervalMs > 0 && !signal.aborted && !active.stopRequested) {
          await sleep(intervalMs, signal);
        }
      }

      this.flushPendingSales(active);
      if (!signal.aborted && !active.stopRequested) {
        this.repository.updateRunStatus(
          runId,
          "COMPLETED",
          new Date().toISOString(),
          counters,
        );
      }
    } catch {
      this.flushPendingSales(active);
      if (!signal.aborted && !active.stopRequested) {
        this.repository.updateRunStatus(
          runId,
          "FAILED",
          new Date().toISOString(),
          counters,
        );
      }
    } finally {
      this.flushPendingSales(active);
      if (releaseFaultLeaseOnFinish && this.fxApi) {
        const { hadLease, nextConfig } = this.faultCoordinator.release(runId);
        if (hadLease) {
          try {
            await this.fxApi.configureFaults(nextConfig);
          } catch {
            // Best-effort fault coordination release when run finishes.
          }
        }
      }
      this.activeRuns.delete(runId);
    }
  }
}
