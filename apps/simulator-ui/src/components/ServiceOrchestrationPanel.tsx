import { useCallback, useEffect, useState } from "react";
import { ServiceOrchestrationStatus, fetchAllServicesOrchestration } from "../api/client";

interface ServiceOrchestrationPanelProps {
  refreshSignal: number;
}

export function ServiceOrchestrationPanel({ refreshSignal }: ServiceOrchestrationPanelProps) {
  const [services, setServices] = useState<ServiceOrchestrationStatus[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [pollSeconds, setPollSeconds] = useState<number>(5);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const items = await fetchAllServicesOrchestration();
      setServices(items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (pollSeconds <= 0) return undefined;
    const id = window.setInterval(() => {
      void load();
    }, pollSeconds * 1000);
    return () => window.clearInterval(id);
  }, [pollSeconds, load]);

  const healthyCount = services.filter((s) => s.healthy).length;

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Microservices Orchestration &amp; Health</h2>
          <p className="muted" style={{ margin: "2px 0 0" }}>
            Live health probes, request/throughput activity, and backing stores across all 5 services ({healthyCount}/
            {services.length} healthy).
          </p>
        </div>
        <div className="topbar-actions">
          <div className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <label htmlFor="sim-orch-poll">Auto-refresh</label>
            <select
              id="sim-orch-poll"
              value={pollSeconds}
              onChange={(e) => setPollSeconds(Number(e.target.value))}
            >
              <option value={0}>Off</option>
              <option value={5}>5s</option>
              <option value={15}>15s</option>
            </select>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            Refresh Services
          </button>
        </div>
      </div>

      {services.length === 0 ? (
        <div className="state-box" aria-live="polite">
          <p>Probing health and activity telemetry across microservices...</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Service</th>
                <th>Health</th>
                <th>Activity State</th>
                <th>Live Activity Telemetry</th>
                <th>HTTP / Latency</th>
                <th>Stack &amp; Store</th>
              </tr>
            </thead>
            <tbody>
              {services.map((svc) => {
                const activityClass =
                  svc.activityState === "ACTIVE"
                    ? "status-pass"
                    : svc.activityState === "FAULT"
                      ? "status-warn"
                      : svc.activityState === "DEGRADED"
                        ? "status-fail"
                        : "";
                return (
                  <tr key={svc.id}>
                    <td className="mono">{svc.id}</td>
                    <td>
                      <span className={`status-tag ${svc.healthy ? "status-pass" : "status-fail"}`}>
                        {svc.healthy ? "HEALTHY" : svc.reportedStatus}
                      </span>
                    </td>
                    <td>
                      <span className={`status-tag ${activityClass}`}>{svc.activityState}</span>
                    </td>
                    <td className="mono" style={{ whiteSpace: "normal", minWidth: 260 }}>
                      {svc.activitySummary}
                    </td>
                    <td className="mono">
                      {svc.httpStatus ?? "ERR"} / {svc.latencyMs} ms
                    </td>
                    <td>{svc.stack}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
