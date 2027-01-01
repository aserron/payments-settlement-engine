export const AUDIT_API_BASE = "/api/audit";
export const SETTLEMENT_API_BASE = "/api/settlement";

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
