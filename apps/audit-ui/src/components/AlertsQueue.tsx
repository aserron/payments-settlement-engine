import { useCallback, useEffect, useState } from "react";
import { AlertItem, evaluateAlerts, fetchAlerts, updateAlert } from "../api/client";

export function AlertsQueue() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [severityFilter, setSeverityFilter] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAlerts({
        status: statusFilter || undefined,
        severity: severityFilter || undefined,
      });
      setAlerts(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load operational alerts.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, severityFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTransition = async (alertId: string, nextStatus: "ACKNOWLEDGED" | "RESOLVED") => {
    setError(null);
    try {
      const updated = await updateAlert(alertId, nextStatus);
      setAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update alert status.");
    }
  };

  const handleEvaluate = async () => {
    setLoading(true);
    setError(null);
    try {
      await evaluateAlerts();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to evaluate operational alerts.");
      setLoading(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Stuck-State Alerts Queue</h2>
        <div className="topbar-actions">
          <button type="button" className="btn btn-sm" onClick={() => void handleEvaluate()} disabled={loading}>
            Evaluate Rules
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            Refresh Alerts
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div className="field">
          <label htmlFor="alert-status">Status</label>
          <select
            id="alert-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="OPEN">OPEN</option>
            <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
            <option value="RESOLVED">RESOLVED</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="alert-severity">Severity</label>
          <select
            id="alert-severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
          >
            <option value="">All severities</option>
            <option value="WARNING">WARNING</option>
            <option value="CRITICAL">CRITICAL</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
          <p>{error}</p>
        </div>
      )}

      {loading && alerts.length === 0 ? (
        <div className="state-box" aria-live="polite">
          <p>Evaluating stuck-state rules against settlement state...</p>
        </div>
      ) : alerts.length === 0 ? (
        <div className="state-box">
          <p>No stuck-state alerts detected. Merchants on PAYOUT_HOLD and sub-threshold rollovers are excluded.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Severity</th>
                <th>Status</th>
                <th>Message</th>
                <th>Updated</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((alert) => (
                <tr key={alert.id}>
                  <td className="mono">{alert.code}</td>
                  <td>
                    <span
                      className={`status-tag ${
                        alert.severity === "CRITICAL" ? "status-fail" : "status-warn"
                      }`}
                    >
                      {alert.severity}
                    </span>
                  </td>
                  <td>{alert.status}</td>
                  <td style={{ whiteSpace: "normal", minWidth: 260 }}>{alert.message}</td>
                  <td className="mono">{alert.updated_at}</td>
                  <td>
                    <div style={{ display: "flex", gap: 6 }}>
                      {alert.status === "OPEN" && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleTransition(alert.id, "ACKNOWLEDGED")}
                        >
                          Acknowledge
                        </button>
                      )}
                      {alert.status !== "RESOLVED" && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleTransition(alert.id, "RESOLVED")}
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
