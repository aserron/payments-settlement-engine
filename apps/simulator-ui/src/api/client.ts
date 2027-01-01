export const SIM_API_BASE = "/api/sim";
export const MERCHANT_API_BASE = "/api/merchants";
export const FX_API_BASE = "/api/fx";
export const SETTLEMENT_API_BASE = "/api/settlement";
export const AUDIT_API_BASE = "/api/audit";

export interface ServiceOrchestrationStatus {
  id: string;
  name: string;
  stack: string;
  endpoint: string;
  healthy: boolean;
  httpStatus: number | null;
  latencyMs: number;
  reportedStatus: string;
  timestamp: string | null;
  activitySummary: string;
  activityState: "ACTIVE" | "IDLE" | "FAULT" | "DEGRADED";
  error: string | null;
}

const SIM_MONITORED_SERVICES: ReadonlyArray<{
  id: string;
  name: string;
  stack: string;
  endpoint: string;
}> = [
  {
    id: "merchant-service",
    name: "Merchant Registry",
    stack: "Node 22 / NestJS + SQLite WAL",
    endpoint: `${MERCHANT_API_BASE}/health`,
  },
  {
    id: "fx-service",
    name: "FX Quoting Service",
    stack: "Go 1.26 / Chi + Redis 7",
    endpoint: `${FX_API_BASE}/health`,
  },
  {
    id: "settlement-service",
    name: "Settlement Engine",
    stack: "Java 25 / Spring Boot 4.2 + PostgreSQL 17",
    endpoint: `${SETTLEMENT_API_BASE}/health`,
  },
  {
    id: "audit-monitor-service",
    name: "Audit & Monitor Service",
    stack: "Python 3.13 / FastAPI + PostgreSQL 17",
    endpoint: `${AUDIT_API_BASE}/health`,
  },
  {
    id: "traffic-simulator",
    name: "Traffic Simulator",
    stack: "Node 22 / Fastify + SQLite WAL",
    endpoint: `${SIM_API_BASE}/health`,
  },
];

async function fetchJsonBestEffort<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function resolveServiceActivity(
  id: string,
  healthy: boolean,
): Promise<{ activitySummary: string; activityState: ServiceOrchestrationStatus["activityState"] }> {
  if (!healthy) {
    return { activitySummary: "Health probe failing", activityState: "DEGRADED" };
  }

  switch (id) {
    case "merchant-service": {
      const page = await fetchJsonBestEffort<{
        items?: Array<{ status?: string }>;
        next_cursor?: string | null;
      }>(`${MERCHANT_API_BASE}/v1/merchants?limit=50`);
      if (!page?.items) return { activitySummary: "Activity endpoint unavailable", activityState: "DEGRADED" };
      const count = page.items.length;
      const active = page.items.filter((m) => m.status === "ACTIVE").length;
      return {
        activitySummary: `${count}${page.next_cursor ? "+" : ""} merchants (${active} active in sample)`,
        activityState: count > 0 ? "ACTIVE" : "IDLE",
      };
    }
    case "fx-service": {
      const stats = await fetchJsonBestEffort<{
        primary_provider: string;
        cached_pairs: number;
        cache_hit_ratio_pct: string;
        faults: FxFaultConfig;
        counters: { total_requests: number };
      }>(`${FX_API_BASE}/v1/fx/stats`);
      if (!stats) return { activitySummary: "Stats endpoint unavailable", activityState: "DEGRADED" };
      const hasFault =
        stats.faults.outage_enabled || stats.faults.primary_failover || stats.faults.latency_ms > 0;
      const faultNote = stats.faults.outage_enabled
        ? "OUTAGE 503 ON"
        : stats.faults.primary_failover
          ? "FORCED FAILOVER"
          : stats.faults.latency_ms > 0
            ? `${stats.faults.latency_ms}ms latency`
            : "faults off";
      return {
        activitySummary: `primary=${stats.primary_provider} | ${stats.counters.total_requests} reqs | ${stats.cached_pairs} cached | ${stats.cache_hit_ratio_pct}% hit (${faultNote})`,
        activityState: hasFault ? "FAULT" : stats.counters.total_requests > 0 ? "ACTIVE" : "IDLE",
      };
    }
    case "settlement-service": {
      const [sales, batches] = await Promise.all([
        fetchJsonBestEffort<{ items?: unknown[]; next_cursor?: string | null }>(
          `${SETTLEMENT_API_BASE}/v1/sales?limit=25`,
        ),
        fetchJsonBestEffort<{ items?: Array<{ status?: string }>; next_cursor?: string | null }>(
          `${SETTLEMENT_API_BASE}/v1/settlements/batches?limit=25`,
        ),
      ]);
      if (!sales?.items || !batches?.items) {
        return { activitySummary: "Settlement activity unavailable", activityState: "DEGRADED" };
      }
      const paid = batches.items.filter((b) => b.status === "PAID").length;
      const locked = batches.items.filter((b) => b.status === "LOCKED").length;
      return {
        activitySummary: `${sales.items.length}${sales.next_cursor ? "+" : ""} sales | ${batches.items.length}${batches.next_cursor ? "+" : ""} batches (${paid} PAID, ${locked} LOCKED)`,
        activityState: sales.items.length > 0 || batches.items.length > 0 ? "ACTIVE" : "IDLE",
      };
    }
    case "audit-monitor-service": {
      const sum = await fetchJsonBestEffort<{
        total_sales: number;
        open_alerts: number;
        last_reconciliation_passed: boolean | null;
      }>(`${AUDIT_API_BASE}/v1/metrics/summary`);
      if (!sum) return { activitySummary: "Audit summary unavailable", activityState: "DEGRADED" };
      const recon =
        sum.last_reconciliation_passed === true
          ? "reconcile PASS"
          : sum.last_reconciliation_passed === false
            ? "reconcile FAIL"
            : "reconcile pending";
      return {
        activitySummary: `${sum.total_sales} audited sales | ${sum.open_alerts} open alerts | ${recon}`,
        activityState:
          sum.last_reconciliation_passed === false ? "FAULT" : sum.total_sales > 0 ? "ACTIVE" : "IDLE",
      };
    }
    case "traffic-simulator": {
      const runs = await fetchJsonBestEffort<{ items?: SimRun[] }>(`${SIM_API_BASE}/v1/sim/runs`);
      if (!runs?.items) return { activitySummary: "Simulator runs unavailable", activityState: "DEGRADED" };
      const running = runs.items.filter((r) => r.status === "RUNNING").length;
      const latest = runs.items[0];
      if (!latest) {
        return { activitySummary: "0 runs executed", activityState: "IDLE" };
      }
      return {
        activitySummary: `${running} running / ${runs.items.length} runs | latest: ${latest.preset ?? "custom"} (${latest.status}, ${latest.counters.total_sent} sent)`,
        activityState: running > 0 || runs.items.length > 0 ? "ACTIVE" : "IDLE",
      };
    }
    default:
      return { activitySummary: "No extra activity data", activityState: "IDLE" };
  }
}

export async function fetchAllServicesOrchestration(): Promise<ServiceOrchestrationStatus[]> {
  return Promise.all(
    SIM_MONITORED_SERVICES.map(async (svc) => {
      const start = performance.now();
      try {
        const res = await fetch(svc.endpoint, { cache: "no-store" });
        const latencyMs = Math.round(performance.now() - start);
        if (!res.ok) {
          return {
            ...svc,
            healthy: false,
            httpStatus: res.status,
            latencyMs,
            reportedStatus: `HTTP ${res.status}`,
            timestamp: null,
            activitySummary: `Health probe returned HTTP ${res.status}`,
            activityState: "DEGRADED",
            error: `Health probe returned HTTP ${res.status}`,
          };
        }
        const body = (await res.json()) as { status?: string; timestamp?: string };
        const healthy = body.status === "ok";
        const activity = await resolveServiceActivity(svc.id, healthy);
        return {
          ...svc,
          healthy,
          httpStatus: res.status,
          latencyMs,
          reportedStatus: body.status ?? "ok",
          timestamp: body.timestamp ?? null,
          activitySummary: activity.activitySummary,
          activityState: activity.activityState,
          error: null,
        };
      } catch (err) {
        return {
          ...svc,
          healthy: false,
          httpStatus: null,
          latencyMs: Math.round(performance.now() - start),
          reportedStatus: "UNREACHABLE",
          timestamp: null,
          activitySummary: "Endpoint unreachable",
          activityState: "DEGRADED",
          error: err instanceof Error ? err.message : "Network error",
        };
      }
    }),
  );
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let detail = `Request failed with status ${response.status}.`;
    try {
      const body = (await response.json()) as { detail?: string; title?: string };
      if (body.detail) detail = body.detail;
      else if (body.title) detail = body.title;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export interface PresetSummary {
  name: string;
  description: string;
  seed?: number;
  merchant_count?: number;
  tps?: number;
  duration_seconds?: number;
  duplicate_ratio_bps?: number;
}

export interface SimOutcomeCounters {
  total_sent: number;
  count_201: number;
  count_200: number;
  count_409: number;
  count_422: number;
  count_503: number;
  count_other_error: number;
}

export interface SimRun {
  run_id: string;
  preset: string | null;
  status: "RUNNING" | "COMPLETED" | "STOPPED" | "FAILED";
  seed: number;
  started_at: string;
  ended_at: string | null;
  counters: SimOutcomeCounters;
}

export interface TelemetrySnapshot {
  run_id: string;
  status: string;
  current_tps: number;
  counters: SimOutcomeCounters;
  latency_p50_ms: number;
  latency_p95_ms: number;
  latency_p99_ms: number;
  timestamp: string;
}

export interface CurrencyParityDiff {
  currency: string;
  expected_count: number;
  actual_count: number;
  expected_gross_minor: number;
  actual_gross_minor: number;
  matched: boolean;
}

export interface GroundTruthReport {
  run_id: string;
  matched: boolean;
  diffs: CurrencyParityDiff[];
}

export interface FxFaultConfig {
  outage_enabled: boolean;
  latency_ms: number;
  primary_failover: boolean;
}

export function fetchPresets(): Promise<{ items: PresetSummary[] }> {
  return requestJson<{ items: PresetSummary[] }>(`${SIM_API_BASE}/v1/sim/presets`);
}

export function seedMerchants(
  seed: number,
  count: number,
): Promise<{ seed: number; created_count: number }> {
  return requestJson<{ seed: number; created_count: number }>(
    `${SIM_API_BASE}/v1/sim/setup/merchants`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seed, count }),
    },
  );
}

export function startRun(payload: {
  preset?: string;
  seed?: number;
  tps?: number;
  duration_seconds?: number;
  duplicate_ratio_bps?: number;
  merchant_count?: number;
}): Promise<SimRun> {
  return requestJson<SimRun>(`${SIM_API_BASE}/v1/sim/runs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function stopRun(runId: string): Promise<SimRun> {
  return requestJson<SimRun>(`${SIM_API_BASE}/v1/sim/runs/${runId}/stop`, {
    method: "POST",
  });
}

export function fetchRuns(): Promise<{ items: SimRun[] }> {
  return requestJson<{ items: SimRun[] }>(`${SIM_API_BASE}/v1/sim/runs`);
}

export function verifyRun(runId: string): Promise<GroundTruthReport> {
  return requestJson<GroundTruthReport>(`${SIM_API_BASE}/v1/sim/runs/${runId}/verify`, {
    method: "POST",
  });
}

export function triggerSettlement(): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>(`${SIM_API_BASE}/v1/sim/actions/settlement`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
}

export function configureFxFaults(config: FxFaultConfig): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>(`${SIM_API_BASE}/v1/sim/actions/faults`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(config),
  });
}

export function openTelemetryStream(
  runId: string,
  handlers: {
    onTelemetry: (snap: TelemetrySnapshot) => void;
    onDone: (snap: TelemetrySnapshot) => void;
    onError: () => void;
  },
): EventSource {
  const source = new EventSource(`${SIM_API_BASE}/v1/sim/runs/${runId}/stream`);
  source.addEventListener("telemetry", (event) => {
    const data = JSON.parse((event as MessageEvent<string>).data) as TelemetrySnapshot;
    handlers.onTelemetry(data);
  });
  source.addEventListener("done", (event) => {
    const data = JSON.parse((event as MessageEvent<string>).data) as TelemetrySnapshot;
    handlers.onDone(data);
    source.close();
  });
  source.onerror = () => {
    handlers.onError();
    source.close();
  };
  return source;
}
