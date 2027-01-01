import { useCallback, useEffect, useState } from "react";
import {
  InvariantResult,
  ReconciliationReport,
  fetchReconciliations,
  runReconciliation,
} from "../api/client";

function InvariantCard({ label, result }: { label: string; result: InvariantResult }) {
  return (
    <div className="invariant-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <strong>{label}</strong>
        <span className={`status-tag ${result.passed ? "status-pass" : "status-fail"}`}>
          {result.passed ? "PASS" : "FAIL"}
        </span>
      </div>
      <p className="muted mono" style={{ margin: "8px 0 0" }}>
        Violations: {result.violation_count}
      </p>
      {result.details.length > 0 && (
        <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: "0.8125rem" }}>
          {result.details.map((d) => (
            <li key={d} className="mono">
              {d}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReconciliationConsole() {
  const [reports, setReports] = useState<ReconciliationReport[]>([]);
  const [selected, setSelected] = useState<ReconciliationReport | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async (cursor?: string | null, append = false) => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchReconciliations(cursor);
      setReports((prev) => (append ? [...prev, ...page.items] : page.items));
      setNextCursor(page.next_cursor);
      if (!append && page.items.length > 0) {
        setSelected(page.items[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reconciliation reports.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const created = await runReconciliation();
      setReports((prev) => [created, ...prev]);
      setSelected(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run reconciliation.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <section className="panel">
        <div className="panel-header">
          <h2>Financial Invariant Reconciliation</h2>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleRun()}
            disabled={running}
          >
            {running ? "Running reconciliation..." : "Run Reconciliation"}
          </button>
        </div>

        {error && (
          <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
            <p>{error}</p>
          </div>
        )}

        {selected ? (
          <div>
            <p className="muted mono" style={{ marginTop: 0 }}>
              Report {selected.id} | Generated {selected.created_at} | Overall:{" "}
              {selected.passed ? "PASS" : "FAIL"}
            </p>
            <div className="invariant-grid">
              <InvariantCard label="Zero-Sum Ledger" result={selected.zero_sum_ledger} />
              <InvariantCard
                label="MERCHANT_PAYABLE Integrity"
                result={selected.merchant_payable_integrity}
              />
              <InvariantCard
                label="1:1 Active Sale-to-Batch"
                result={selected.active_sale_batch_1to1}
              />
              <InvariantCard
                label="FX Quote Expiry Compliance"
                result={selected.fx_quote_expiry_compliance}
              />
            </div>
          </div>
        ) : loading ? (
          <div className="state-box" aria-live="polite">
            <p>Loading historical reconciliation reports...</p>
          </div>
        ) : (
          <div className="state-box">
            <p>No reconciliation reports recorded yet. Select Run Reconciliation to verify all four invariants.</p>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Historical Reports</h2>
        </div>
        {reports.length === 0 ? (
          <div className="state-box">
            <p>No reports available. Run a reconciliation to persist a timestamped snapshot.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Report ID</th>
                  <th>Overall</th>
                  <th>Zero-Sum</th>
                  <th>Payable</th>
                  <th>1:1 Batch</th>
                  <th>FX Expiry</th>
                  <th>Created At</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((rep) => (
                  <tr key={rep.id}>
                    <td className="mono">{rep.id}</td>
                    <td>
                      <span className={`status-tag ${rep.passed ? "status-pass" : "status-fail"}`}>
                        {rep.passed ? "PASS" : "FAIL"}
                      </span>
                    </td>
                    <td>{rep.zero_sum_ledger.passed ? "PASS" : "FAIL"}</td>
                    <td>{rep.merchant_payable_integrity.passed ? "PASS" : "FAIL"}</td>
                    <td>{rep.active_sale_batch_1to1.passed ? "PASS" : "FAIL"}</td>
                    <td>{rep.fx_quote_expiry_compliance.passed ? "PASS" : "FAIL"}</td>
                    <td className="mono">{rep.created_at}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setSelected(rep)}
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {nextCursor && (
          <div className="pagination">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void loadReports(nextCursor, true)}
              disabled={loading}
            >
              Load Older Reports
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
