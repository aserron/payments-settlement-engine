import { useEffect } from "react";
import { SaleTrace } from "../api/client";

interface SaleTraceDrawerProps {
  saleId: string | null;
  trace: SaleTrace | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}

export function SaleTraceDrawer({
  saleId,
  trace,
  loading,
  error,
  onClose,
}: SaleTraceDrawerProps) {
  useEffect(() => {
    if (!saleId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saleId, onClose]);

  if (!saleId) {
    return null;
  }

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trace-drawer-title"
      >
        <div className="panel-header">
          <h2 id="trace-drawer-title">Sale Lineage Trace</h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted mono" style={{ marginTop: 0 }}>
          {saleId}
        </p>

        {loading && (
          <div className="state-box" aria-live="polite">
            <p>Loading sale lineage from audit-monitor-service...</p>
          </div>
        )}

        {error && (
          <div className="state-box state-error" role="alert">
            <p>{error}</p>
          </div>
        )}

        {trace && !loading && (
          <>
            <section className="drawer-section">
              <h3>Immutable Sale</h3>
              <div className="kv-grid">
                {Object.entries(trace.sale).map(([key, value]) => (
                  <div key={key}>
                    <div className="kv-label">{key}</div>
                    <div className="kv-value mono">{value === null ? "null" : String(value)}</div>
                  </div>
                ))}
              </div>
            </section>

            <section className="drawer-section">
              <h3>Locked FX Quote Snapshot</h3>
              {trace.fx_quote ? (
                <div className="kv-grid">
                  {Object.entries(trace.fx_quote).map(([key, value]) => (
                    <div key={key}>
                      <div className="kv-label">{key}</div>
                      <div className="kv-value mono">{value === null ? "null" : String(value)}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">No external FX quote (same-currency domestic sale).</p>
              )}
            </section>

            <section className="drawer-section">
              <h3>Ledger Entries</h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Journal</th>
                      <th>Account</th>
                      <th>Dir</th>
                      <th>Amount Minor</th>
                      <th>Currency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trace.ledger_entries.map((entry, idx) => (
                      <tr key={String(entry.entry_id ?? idx)}>
                        <td className="mono">{String(entry.journal_type ?? "")}</td>
                        <td className="mono">{String(entry.account ?? "")}</td>
                        <td>{String(entry.direction ?? "")}</td>
                        <td className="mono">{String(entry.amount_minor ?? "")}</td>
                        <td className="mono">{String(entry.currency ?? "")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="drawer-section">
              <h3>Settlement Batch History</h3>
              {trace.batch_history.length === 0 ? (
                <p className="muted">Sale has not entered a settlement batch yet.</p>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Batch ID</th>
                        <th>Status</th>
                        <th>Active</th>
                        <th>Failure Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.batch_history.map((item, idx) => (
                        <tr key={String(item.batch_id ?? idx)}>
                          <td className="mono">{String(item.batch_id ?? "")}</td>
                          <td>{String(item.status ?? "")}</td>
                          <td>{item.is_active ? "TRUE" : "FALSE"}</td>
                          <td className="mono">{item.failure_reason ? String(item.failure_reason) : "none"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
