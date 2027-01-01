import { SimRun, TelemetrySnapshot } from "../api/client";

interface LiveTelemetryPanelProps {
  run: SimRun | null;
  telemetry: TelemetrySnapshot | null;
  streamState: "idle" | "live" | "closed" | "error";
}

export function LiveTelemetryPanel({
  run,
  telemetry,
  streamState,
}: LiveTelemetryPanelProps) {
  if (!run) {
    return (
      <section className="panel">
        <div className="panel-header">
          <h2>Live Run Telemetry</h2>
        </div>
        <div className="state-box">
          <p>No simulation run selected. Start a run above or inspect a run from Run History.</p>
        </div>
      </section>
    );
  }

  const counters = telemetry?.counters ?? run.counters;
  const total = Math.max(1, counters.total_sent);
  const pct = (value: number) => `${Math.round((value / total) * 100)}%`;

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Live Run Telemetry</h2>
        <span
          className={`status-tag ${
            streamState === "live"
              ? "status-warn"
              : streamState === "error"
                ? "status-fail"
                : "status-pass"
          }`}
        >
          SSE: {streamState.toUpperCase()} | {run.status}
        </span>
      </div>

      <p className="muted mono" style={{ marginTop: 0 }}>
        Run {run.run_id} | Preset: {run.preset ?? "custom"} | Seed: {run.seed}
      </p>

      <div className="kpi-grid">
        <div className="kpi-card">
          <p className="kpi-label">Current TPS</p>
          <p className="kpi-value">{telemetry ? telemetry.current_tps : 0}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Total Sent</p>
          <p className="kpi-value">{counters.total_sent}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Latency p50 (ms)</p>
          <p className="kpi-value">{telemetry ? telemetry.latency_p50_ms : 0}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Latency p95 (ms)</p>
          <p className="kpi-value">{telemetry ? telemetry.latency_p95_ms : 0}</p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Latency p99 (ms)</p>
          <p className="kpi-value">{telemetry ? telemetry.latency_p99_ms : 0}</p>
        </div>
      </div>

      <div
        className="status-bar"
        role="img"
        aria-label="Proportional status code breakdown for sent requests"
      >
        <div style={{ width: pct(counters.count_201), background: "var(--accent)" }} title={`201 Created: ${counters.count_201}`} />
        <div style={{ width: pct(counters.count_200), background: "var(--ink-secondary)" }} title={`200 Replay: ${counters.count_200}`} />
        <div style={{ width: pct(counters.count_409), background: "var(--warn-ink)" }} title={`409 Conflict: ${counters.count_409}`} />
        <div style={{ width: pct(counters.count_422 + counters.count_503 + counters.count_other_error), background: "var(--fail-ink)" }} title="422/503/Other errors" />
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>201 Created</th>
              <th>200 Replay</th>
              <th>409 Conflict</th>
              <th>422 Rejected</th>
              <th>503 Outage</th>
              <th>Other Error</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">{counters.count_201}</td>
              <td className="mono">{counters.count_200}</td>
              <td className="mono">{counters.count_409}</td>
              <td className="mono">{counters.count_422}</td>
              <td className="mono">{counters.count_503}</td>
              <td className="mono">{counters.count_other_error}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
