import { useCallback, useEffect, useState } from "react";
import {
  LedgerBalance,
  SettlementBatch,
  fetchBatches,
  fetchLedgerBalances,
  retryBatch,
} from "../api/client";

export function BatchesAndBalances() {
  const [batches, setBatches] = useState<SettlementBatch[]>([]);
  const [balances, setBalances] = useState<LedgerBalance[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string | null, append = false) => {
      setLoading(true);
      setError(null);
      try {
        const [batchPage, balanceList] = await Promise.all([
          fetchBatches({ status: statusFilter || undefined, cursor }),
          fetchLedgerBalances(),
        ]);
        setBatches((prev) => (append ? [...prev, ...batchPage.items] : batchPage.items));
        setNextCursor(batchPage.next_cursor);
        setBalances(balanceList.items);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load batches and balances.");
      } finally {
        setLoading(false);
      }
    },
    [statusFilter],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleRetry = async (batchId: string) => {
    setActionMessage(null);
    setError(null);
    try {
      await retryBatch(batchId);
      setActionMessage(`Released batch ${batchId} items for re-batching.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to release batch for retry.");
    }
  };

  return (
    <div>
      {error && (
        <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
          <p>{error}</p>
        </div>
      )}
      {actionMessage && (
        <div className="banner banner-pass" role="status">
          <span>{actionMessage}</span>
        </div>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2>Settlement Batches</h2>
          <div className="field">
            <label htmlFor="batch-status-filter">Status</label>
            <select
              id="batch-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="LOCKED">LOCKED</option>
              <option value="PAID">PAID</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>
        </div>

        {loading && batches.length === 0 ? (
          <div className="state-box" aria-live="polite">
            <p>Loading settlement batches...</p>
          </div>
        ) : batches.length === 0 ? (
          <div className="state-box">
            <p>No settlement batches found. Trigger netting from Simulator UI to create batches.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Batch ID</th>
                  <th>Merchant</th>
                  <th>Currency</th>
                  <th>Items</th>
                  <th>Total Net Minor</th>
                  <th>Status</th>
                  <th>Failure Reason</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.batch_id}>
                    <td className="mono">{batch.batch_id}</td>
                    <td className="mono">{batch.merchant_id}</td>
                    <td className="mono">{batch.currency}</td>
                    <td className="mono">{batch.item_count}</td>
                    <td className="mono">{batch.total_net_minor}</td>
                    <td>
                      <span
                        className={`status-tag ${
                          batch.status === "PAID"
                            ? "status-pass"
                            : batch.status === "REJECTED"
                              ? "status-fail"
                              : "status-warn"
                        }`}
                      >
                        {batch.status}
                      </span>
                    </td>
                    <td className="mono">{batch.failure_reason ?? "none"}</td>
                    <td>
                      {batch.status === "REJECTED" ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleRetry(batch.batch_id)}
                        >
                          Release for Retry
                        </button>
                      ) : (
                        <span className="muted">n/a</span>
                      )}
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
              onClick={() => void load(nextCursor, true)}
              disabled={loading}
            >
              Load Next Page
            </button>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Aggregated Ledger Balances</h2>
        </div>
        {balances.length === 0 ? (
          <div className="state-box">
            <p>No ledger balances yet. Ingest sales to populate double-entry account balances.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Currency</th>
                  <th>Balance Minor</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((bal) => (
                  <tr key={`${bal.account}:${bal.currency}`}>
                    <td className="mono">{bal.account}</td>
                    <td className="mono">{bal.currency}</td>
                    <td className="mono">{bal.balance_minor}</td>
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
