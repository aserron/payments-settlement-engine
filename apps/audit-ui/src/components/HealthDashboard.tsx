import { useCallback, useEffect, useState } from "react";
import {
  MetricsSummary,
  MetricsTimeseries,
  ServiceHealthStatus,
  fetchAllServicesHealth,
  fetchMetricsSummary,
  fetchMetricsTimeseries,
} from "../api/client";

export function HealthDashboard() {
  const [summary, setSummary] = useState<MetricsSummary | null>(null);
  const [timeseries, setTimeseries] = useState<MetricsTimeseries | null>(null);
  const [services, setServices] = useState<ServiceHealthStatus[]>([]);
  const [bucket, setBucket] = useState<string>("5m");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (selectedBucket: string) => {
    setLoading(true);
    setError(null);
    try {
      const [sum, ts, svcs] = await Promise.all([
        fetchMetricsSummary(),
        fetchMetricsTimeseries(selectedBucket),
        fetchAllServicesHealth(),
      ]);
      setSummary(sum);
      setTimeseries(ts);
      setServices(svcs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system health metrics.");
      try {
        const svcs = await fetchAllServicesHealth();
        setServices(svcs);
      } catch {
        // Keep best-effort service status list even if summary failed.
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(bucket);
  }, [bucket, load]);

  if (loading && !summary) {
    return (
      <section className="state-box" aria-live="polite">
        <p>Loading system health metrics from audit-monitor-service...</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="state-box state-error" role="alert">
        <p>{error}</p>
        <button type="button" className="btn btn-sm" style={{ marginTop: 12 }} onClick={() => void load(bucket)}>
          Retry
        </button>
      </section>
    );
  }

  const invariantStatus = summary?.last_reconciliation_passed;
  const bannerClass =
    invariantStatus === true
      ? "banner banner-pass"
      : invariantStatus === false
        ? "banner banner-fail"
        : "banner banner-warn";
  const bannerLabel =
    invariantStatus === true
      ? "All 4 financial invariants passed on the latest reconciliation."
      : invariantStatus === false
        ? "Latest reconciliation detected an invariant violation. Open Reconciliation to inspect details."
        : "No reconciliation report has been run yet. Open Reconciliation to verify invariants.";

  const points = timeseries?.points ?? [];
  const maxVal = Math.max(1, ...points.map((p) => Math.max(p.sales_count, p.settled_count)));

  return (
    <div>
      <section className={bannerClass} role="status">
        <div>
          <strong>Invariant Status:</strong> {bannerLabel}
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load(bucket)} disabled={loading}>
          Refresh Metrics
        </button>
      </section>

      <div className="kpi-grid">
        <div className="kpi-card">
          <p className="kpi-label">Total Immutable Sales</p>
          <p className="kpi-value">{summary ? summary.total_sales : 0}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Open Operational Alerts</p>
          <p className="kpi-value">{summary ? summary.open_alerts : 0}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Active Settlement Currencies</p>
          <p className="kpi-value">{summary ? summary.volumes_by_currency.length : 0}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Healthy Microservices</p>
          <p className="kpi-value">
            {services.filter((s) => s.healthy).length} / {services.length}
          </p>
        </div>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2>All Microservices Health Status</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void load(bucket)}
            disabled={loading}
          >
            Check All Services
          </button>
        </div>
        {services.length === 0 ? (
          <div className="state-box" aria-live="polite">
            <p>Probing service health endpoints...</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Stack & Store</th>
                  <th>Status</th>
                  <th>HTTP</th>
                  <th>Latency</th>
                  <th>Server Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {services.map((svc) => (
                  <tr key={svc.id}>
                    <td className="mono">{svc.id}</td>
                    <td>{svc.stack}</td>
                    <td>
                      <span
                        className={`status-tag ${svc.healthy ? "status-pass" : "status-fail"}`}
                      >
                        {svc.healthy ? "HEALTHY" : svc.reportedStatus}
                      </span>
                    </td>
                    <td className="mono">{svc.httpStatus ?? "ERR"}</td>
                    <td className="mono">{svc.latencyMs} ms</td>
                    <td className="mono">{svc.timestamp ?? svc.error ?? "n/a"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Sales captured vs. settled per time bucket</h2>
          <div className="field">
            <label htmlFor="health-bucket">Bucket duration</label>
            <select
              id="health-bucket"
              value={bucket}
              onChange={(e) => setBucket(e.target.value)}
            >
              <option value="1m">1 minute</option>
              <option value="5m">5 minutes</option>
              <option value="15m">15 minutes</option>
              <option value="1h">1 hour</option>
            </select>
          </div>
        </div>

        {points.length === 0 ? (
          <div className="state-box">
            <p>No sales recorded in the last hour. Launch a workload from Simulator UI to populate telemetry.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <svg
              role="img"
              aria-label="Bar chart comparing captured sales and settled sales per time bucket"
              viewBox={`0 0 ${Math.max(480, points.length * 48)} 190`}
              style={{ width: "100%", height: "190px", display: "block" }}
            >
              {points.map((pt, idx) => {
                const x = idx * 48 + 16;
                const salesH = Math.round((pt.sales_count / maxVal) * 125);
                const settledH = Math.round((pt.settled_count / maxVal) * 125);
                const shortTime = pt.timestamp.slice(11, 16);
                return (
                  <g key={pt.timestamp}>
                    <rect
                      x={x}
                      y={145 - salesH}
                      width={12}
                      height={salesH}
                      fill="var(--ink-secondary)"
                    >
                      <title>{`${pt.timestamp}: ${pt.sales_count} captured`}</title>
                    </rect>
                    <rect
                      x={x + 14}
                      y={145 - settledH}
                      width={12}
                      height={settledH}
                      fill="var(--accent)"
                    >
                      <title>{`${pt.timestamp}: ${pt.settled_count} settled`}</title>
                    </rect>
                    <text
                      x={x + 13}
                      y={166}
                      textAnchor="middle"
                      fill="var(--ink-secondary)"
                      fontSize="10"
                    >
                      {shortTime}
                    </text>
                  </g>
                );
              })}
              <line x1="0" y1="145" x2={Math.max(480, points.length * 48)} y2="145" stroke="var(--border-strong)" />
            </svg>
            <p className="muted" style={{ marginTop: 8 }}>
              Secondary slate bar: captured sales. Accent teal bar: settled (PAID) sales.
            </p>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Volume by settlement currency (minor units)</h2>
        </div>
        {!summary || summary.volumes_by_currency.length === 0 ? (
          <div className="state-box">
            <p>No currency volume recorded yet. Ingest sales or run a simulation preset to view totals.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Currency</th>
                  <th>Gross Minor</th>
                  <th>Net Merchant Minor</th>
                </tr>
              </thead>
              <tbody>
                {summary.volumes_by_currency.map((v) => (
                  <tr key={v.currency}>
                    <td className="mono">{v.currency}</td>
                    <td className="mono">{v.gross_minor}</td>
                    <td className="mono">{v.net_minor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
