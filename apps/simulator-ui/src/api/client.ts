export const SIM_API_BASE = "/api/sim";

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
