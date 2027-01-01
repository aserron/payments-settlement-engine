import { FormEvent, useCallback, useEffect, useState } from "react";
import { SaleRecord, SaleTrace, fetchSaleTrace, fetchSales } from "../api/client";
import { SaleTraceDrawer } from "./SaleTraceDrawer";

export function SalesExplorer() {
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [merchantFilter, setMerchantFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [currencyFilter, setCurrencyFilter] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [traceSaleId, setTraceSaleId] = useState<string | null>(null);
  const [trace, setTrace] = useState<SaleTrace | null>(null);
  const [traceLoading, setTraceLoading] = useState<boolean>(false);
  const [traceError, setTraceError] = useState<string | null>(null);

  const loadSales = useCallback(
    async (cursor?: string | null, append = false) => {
      setLoading(true);
      setError(null);
      try {
        const page = await fetchSales({
          merchant_id: merchantFilter.trim() || undefined,
          status: statusFilter || undefined,
          currency: currencyFilter.trim().toUpperCase() || undefined,
          cursor,
        });
        setSales((prev) => (append ? [...prev, ...page.items] : page.items));
        setNextCursor(page.next_cursor);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load sales.");
      } finally {
        setLoading(false);
      }
    },
    [merchantFilter, statusFilter, currencyFilter],
  );

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  const handleFilterSubmit = (event: FormEvent) => {
    event.preventDefault();
    void loadSales();
  };

  const handleOpenTrace = async (saleId: string) => {
    setTraceSaleId(saleId);
    setTrace(null);
    setTraceLoading(true);
    setTraceError(null);
    try {
      const result = await fetchSaleTrace(saleId);
      setTrace(result);
    } catch (err) {
      setTraceError(err instanceof Error ? err.message : "Failed to load sale trace.");
    } finally {
      setTraceLoading(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Sale & Ledger Explorer</h2>
      </div>

      <form className="filter-bar" onSubmit={handleFilterSubmit}>
        <div className="field">
          <label htmlFor="sales-merchant">Merchant ID</label>
          <input
            id="sales-merchant"
            type="text"
            placeholder="mrc_sim_1001_0001"
            value={merchantFilter}
            onChange={(e) => setMerchantFilter(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="sales-status">Status</label>
          <select
            id="sales-status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="POSTED">POSTED</option>
            <option value="LOCKED">LOCKED</option>
            <option value="PAID">PAID</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="sales-currency">Settlement Currency</label>
          <input
            id="sales-currency"
            type="text"
            placeholder="USD"
            maxLength={3}
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={loading}>
          Apply Filters
        </button>
      </form>

      {error && (
        <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
          <p>{error}</p>
        </div>
      )}

      {loading && sales.length === 0 ? (
        <div className="state-box" aria-live="polite">
          <p>Loading sales from settlement-service...</p>
        </div>
      ) : sales.length === 0 ? (
        <div className="state-box">
          <p>No sales matched the active filters. Clear filters or launch a workload from Simulator UI.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Sale ID</th>
                <th>Merchant</th>
                <th>Transaction</th>
                <th>Gross Minor</th>
                <th>Fee Minor</th>
                <th>Net Minor</th>
                <th>Currency</th>
                <th>Status</th>
                <th>Trace</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => (
                <tr key={sale.sale_id}>
                  <td className="mono">{sale.sale_id}</td>
                  <td className="mono">{sale.merchant_id}</td>
                  <td className="mono">{sale.transaction_id}</td>
                  <td className="mono">{sale.settlement_gross_minor}</td>
                  <td className="mono">{sale.fee_minor}</td>
                  <td className="mono">{sale.net_merchant_minor}</td>
                  <td className="mono">{sale.settlement_currency}</td>
                  <td>
                    <span
                      className={`status-tag ${
                        sale.status === "PAID"
                          ? "status-pass"
                          : sale.status === "LOCKED"
                            ? "status-warn"
                            : ""
                      }`}
                    >
                      {sale.status}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleOpenTrace(sale.sale_id)}
                    >
                      Inspect Trace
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
            onClick={() => void loadSales(nextCursor, true)}
            disabled={loading}
          >
            Load Next Page
          </button>
        </div>
      )}

      <SaleTraceDrawer
        saleId={traceSaleId}
        trace={trace}
        loading={traceLoading}
        error={traceError}
        onClose={() => setTraceSaleId(null)}
      />
    </section>
  );
}
