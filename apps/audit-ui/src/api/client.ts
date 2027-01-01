export const AUDIT_API_BASE = "/api/audit";
export const SETTLEMENT_API_BASE = "/api/settlement";
export const FX_API_BASE = "/api/fx";
export const MERCHANT_API_BASE = "/api/merchants";
export const SIM_API_BASE = "/api/sim";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    detail: string,
  ) {
    super(detail);
    this.name = "ApiError";
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let detail = `Request failed with status ${response.status}.`;
    try {
      const body = (await response.json()) as { code?: string; detail?: string; title?: string };
      if (body.code) code = body.code;
      if (body.detail) detail = body.detail;
      else if (body.title) detail = body.title;
    } catch {
      // Keep fallback message when body is not JSON.
    }
    throw new ApiError(response.status, code, detail);
  }
  return (await response.json()) as T;
}

export interface InvariantResult {
  passed: boolean;
  violation_count: number;
  details: string[];
}

export interface ReconciliationReport {
  id: string;
  passed: boolean;
  zero_sum_ledger: InvariantResult;
  merchant_payable_integrity: InvariantResult;
  active_sale_batch_1to1: InvariantResult;
  fx_quote_expiry_compliance: InvariantResult;
  created_at: string;
}

export interface ReconciliationPage {
  items: ReconciliationReport[];
  next_cursor: string | null;
}

export interface CurrencyVolume {
  currency: string;
  gross_minor: number;
  net_minor: number;
}

export interface MetricsSummary {
  total_sales: number;
  open_alerts: number;
  last_reconciliation_passed: boolean | null;
  volumes_by_currency: CurrencyVolume[];
}

export interface TimeseriesPoint {
  timestamp: string;
  sales_count: number;
  settled_count: number;
}

export interface MetricsTimeseries {
  bucket: string;
  points: TimeseriesPoint[];
}

export interface SaleRecord {
  sale_id: string;
  merchant_id: string;
  transaction_id: string;
  payload_hash: string;
  presentment_amount_minor: number;
  presentment_currency: string;
  settlement_currency: string;
  settlement_gross_minor: number;
  fee_minor: number;
  net_merchant_minor: number;
  fx_quote_id: string | null;
  locked_rate: string;
  status: "POSTED" | "LOCKED" | "PAID";
  active_batch_id: string | null;
  created_at: string;
}

export interface SalePage {
  items: SaleRecord[];
  next_cursor: string | null;
}

export interface SaleTrace {
  sale_id: string;
  sale: Record<string, unknown>;
  fx_quote: Record<string, unknown> | null;
  ledger_entries: Array<Record<string, unknown>>;
  batch_history: Array<Record<string, unknown>>;
}

export interface SettlementBatch {
  batch_id: string;
  merchant_id: string;
  currency: string;
  item_count: number;
  total_net_minor: number;
  status: "LOCKED" | "PAID" | "REJECTED";
  failure_reason: string | null;
  cutoff_at: string;
  created_at: string;
  updated_at: string;
}

export interface SettlementBatchPage {
  items: SettlementBatch[];
  next_cursor: string | null;
}

export interface LedgerBalance {
  account: string;
  currency: string;
  balance_minor: number;
}

export interface LedgerBalanceList {
  items: LedgerBalance[];
}

export type AlertStatus = "OPEN" | "ACKNOWLEDGED" | "RESOLVED";
export type AlertSeverity = "WARNING" | "CRITICAL";

export interface AlertItem {
  id: string;
  code: string;
  severity: AlertSeverity;
  status: AlertStatus;
  message: string;
  entity_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlertList {
  items: AlertItem[];
}

export function fetchMetricsSummary(): Promise<MetricsSummary> {
  return requestJson<MetricsSummary>(`${AUDIT_API_BASE}/v1/metrics/summary`);
}

export function fetchMetricsTimeseries(bucket: string): Promise<MetricsTimeseries> {
  const params = new URLSearchParams({ bucket });
  return requestJson<MetricsTimeseries>(`${AUDIT_API_BASE}/v1/metrics/timeseries?${params.toString()}`);
}

export function runReconciliation(): Promise<ReconciliationReport> {
  return requestJson<ReconciliationReport>(`${AUDIT_API_BASE}/v1/audit/reconcile`, {
    method: "POST",
  });
}

export function fetchReconciliations(cursor?: string | null): Promise<ReconciliationPage> {
  const params = new URLSearchParams({ limit: "20" });
  if (cursor) params.set("cursor", cursor);
  return requestJson<ReconciliationPage>(
    `${AUDIT_API_BASE}/v1/audit/reconciliations?${params.toString()}`,
  );
}

export function fetchSales(filters: {
  merchant_id?: string;
  status?: string;
  currency?: string;
  cursor?: string | null;
}): Promise<SalePage> {
  const params = new URLSearchParams({ limit: "25" });
  if (filters.merchant_id) params.set("merchant_id", filters.merchant_id);
  if (filters.status) params.set("status", filters.status);
  if (filters.currency) params.set("currency", filters.currency);
  if (filters.cursor) params.set("cursor", filters.cursor);
  return requestJson<SalePage>(`${SETTLEMENT_API_BASE}/v1/sales?${params.toString()}`);
}

export function fetchSaleTrace(saleId: string): Promise<SaleTrace> {
  return requestJson<SaleTrace>(`${AUDIT_API_BASE}/v1/audit/trace/sales/${saleId}`);
}

export function fetchBatches(filters: {
  status?: string;
  currency?: string;
  cursor?: string | null;
}): Promise<SettlementBatchPage> {
  const params = new URLSearchParams({ limit: "25" });
  if (filters.status) params.set("status", filters.status);
  if (filters.currency) params.set("currency", filters.currency);
  if (filters.cursor) params.set("cursor", filters.cursor);
  return requestJson<SettlementBatchPage>(
    `${SETTLEMENT_API_BASE}/v1/settlements/batches?${params.toString()}`,
  );
}

export function retryBatch(batchId: string): Promise<SettlementBatch> {
  return requestJson<SettlementBatch>(
    `${SETTLEMENT_API_BASE}/v1/settlements/batches/${batchId}/retry`,
    { method: "POST" },
  );
}

export function fetchLedgerBalances(currency?: string): Promise<LedgerBalanceList> {
  const params = new URLSearchParams();
  if (currency) params.set("currency", currency);
  const query = params.toString();
  return requestJson<LedgerBalanceList>(
    `${SETTLEMENT_API_BASE}/v1/ledger/balances${query ? `?${query}` : ""}`,
  );
}

export function fetchAlerts(filters: {
  status?: string;
  severity?: string;
}): Promise<AlertList> {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.severity) params.set("severity", filters.severity);
  const query = params.toString();
  return requestJson<AlertList>(
    `${AUDIT_API_BASE}/v1/audit/alerts${query ? `?${query}` : ""}`,
  );
}

export function evaluateAlerts(): Promise<AlertList> {
  return requestJson<AlertList>(`${AUDIT_API_BASE}/v1/audit/alerts/evaluate`, {
    method: "POST",
  });
}

export function updateAlert(
  alertId: string,
  status: AlertStatus,
  note?: string,
): Promise<AlertItem> {
  return requestJson<AlertItem>(`${AUDIT_API_BASE}/v1/audit/alerts/${alertId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status, note: note || undefined }),
  });
}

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

export interface FxQuote {
  quote_id: string;
  base_currency: string;
  quote_currency: string;
  base_rate: string;
  spread_bps: number;
  effective_rate: string;
  provider: string;
  quoted_at: string;
  expires_at: string;
}

export interface FaultConfig {
  outage_enabled: boolean;
  latency_ms: number;
  primary_failover: boolean;
}

export interface FxStatsCounters {
  total_requests: number;
  cache_hits: number;
  cache_misses: number;
  identity_quotes: number;
  primary_successes: number;
  primary_errors: number;
  fallback_uses: number;
  outage_rejections: number;
  singleflight_coalesced: number;
}

export interface FxServiceStats {
  service: string;
  primary_provider: string;
  fallback_provider: string;
  upstream_origin?: string;
  spread_bps: number;
  cache_ttl_seconds: number;
  uptime_seconds: number;
  started_at: string;
  fetched_at: string;
  primary_currencies: string[];
  fallback_currencies: string[];
  faults: FaultConfig;
  cached_pairs: number;
  cache_hit_ratio_pct: string;
  counters: FxStatsCounters;
  rates: FxQuote[];
}

export function fetchFxStats(): Promise<FxServiceStats> {
  return requestJson<FxServiceStats>(`${FX_API_BASE}/v1/fx/stats`, { cache: "no-store" });
}

export function fetchFxQuote(from: string, to: string): Promise<FxQuote> {
  const params = new URLSearchParams({ from, to });
  return requestJson<FxQuote>(`${FX_API_BASE}/v1/fx/quote?${params.toString()}`, {
    cache: "no-store",
  });
}

export async function flushFxCache(): Promise<void> {
  const response = await fetch(`${FX_API_BASE}/v1/fx/admin/cache`, { method: "DELETE" });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      `HTTP_${response.status}`,
      `Failed to flush FX rate cache (HTTP ${response.status}).`,
    );
  }
}

const MONITORED_SERVICES: ReadonlyArray<{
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
      const suffix = page.next_cursor ? "+" : "";
      return {
        activitySummary: `${count}${suffix} merchants (${active} active in sample)`,
        activityState: count > 0 ? "ACTIVE" : "IDLE",
      };
    }
    case "fx-service": {
      const stats = await fetchJsonBestEffort<FxServiceStats>(`${FX_API_BASE}/v1/fx/stats`);
      if (!stats) return { activitySummary: "Stats endpoint unavailable", activityState: "DEGRADED" };
      const faultActive =
        stats.faults.outage_enabled || stats.faults.primary_failover || stats.faults.latency_ms > 0;
      const faultTag = stats.faults.outage_enabled
        ? "OUTAGE 503 ON"
        : stats.faults.primary_failover
          ? "FORCED FAILOVER"
          : stats.faults.latency_ms > 0
            ? `${stats.faults.latency_ms}ms latency`
            : "faults off";
      return {
        activitySummary: `primary=${stats.primary_provider} | ${stats.counters.total_requests} reqs | ${stats.cached_pairs} cached | ${stats.cache_hit_ratio_pct}% hit (${faultTag})`,
        activityState: faultActive ? "FAULT" : stats.counters.total_requests > 0 ? "ACTIVE" : "IDLE",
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
      const salesCount = `${sales.items.length}${sales.next_cursor ? "+" : ""}`;
      const batchCount = `${batches.items.length}${batches.next_cursor ? "+" : ""}`;
      const paidBatches = batches.items.filter((b) => b.status === "PAID").length;
      const lockedBatches = batches.items.filter((b) => b.status === "LOCKED").length;
      return {
        activitySummary: `${salesCount} sales | ${batchCount} batches (${paidBatches} PAID, ${lockedBatches} LOCKED)`,
        activityState: sales.items.length > 0 || batches.items.length > 0 ? "ACTIVE" : "IDLE",
      };
    }
    case "audit-monitor-service": {
      const sum = await fetchJsonBestEffort<MetricsSummary>(`${AUDIT_API_BASE}/v1/metrics/summary`);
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
          sum.last_reconciliation_passed === false
            ? "FAULT"
            : sum.total_sales > 0
              ? "ACTIVE"
              : "IDLE",
      };
    }
    case "traffic-simulator": {
      const runs = await fetchJsonBestEffort<{
        items?: Array<{ status?: string; preset?: string | null; counters?: { total_sent?: number } }>;
      }>(`${SIM_API_BASE}/v1/sim/runs`);
      if (!runs?.items) return { activitySummary: "Simulator runs unavailable", activityState: "DEGRADED" };
      const total = runs.items.length;
      const running = runs.items.filter((r) => r.status === "RUNNING").length;
      const latest = runs.items[0];
      if (!latest) {
        return { activitySummary: "0 runs executed", activityState: "IDLE" };
      }
      return {
        activitySummary: `${running} running / ${total} runs | latest: ${latest.preset ?? "custom"} (${latest.status}, ${latest.counters?.total_sent ?? 0} sent)`,
        activityState: running > 0 || total > 0 ? "ACTIVE" : "IDLE",
      };
    }
    default:
      return { activitySummary: "No extra activity data", activityState: "IDLE" };
  }
}

export async function fetchAllServicesOrchestration(): Promise<ServiceOrchestrationStatus[]> {
  return Promise.all(
    MONITORED_SERVICES.map(async (svc) => {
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
