import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  FxQuote,
  FxServiceStats,
  fetchFxQuote,
  fetchFxStats,
  flushFxCache,
} from "../api/client";

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function secondsRemaining(expiresAtIso: string, referenceIso: string): number {
  const exp = Date.parse(expiresAtIso);
  const ref = Date.parse(referenceIso);
  if (Number.isNaN(exp) || Number.isNaN(ref)) return 0;
  return Math.max(0, Math.ceil((exp - ref) / 1000));
}

export function FxServicePanel() {
  const [stats, setStats] = useState<FxServiceStats | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [pollSeconds, setPollSeconds] = useState<number>(5);
  const [fromCurrency, setFromCurrency] = useState<string>("USD");
  const [toCurrency, setToCurrency] = useState<string>("EUR");
  const [probeQuote, setProbeQuote] = useState<FxQuote | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probing, setProbing] = useState<boolean>(false);
  const [flushing, setFlushing] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchFxStats();
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load fx-service telemetry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (pollSeconds <= 0) return undefined;
    const id = window.setInterval(() => {
      void load();
    }, pollSeconds * 1000);
    return () => window.clearInterval(id);
  }, [pollSeconds, load]);

  const allCurrencies = useMemo(() => {
    if (!stats) return ["USD", "EUR", "GBP", "BRL", "UYU"];
    const set = new Set<string>([
      ...(stats.primary_currencies ?? []),
      ...(stats.fallback_currencies ?? []),
    ]);
    return Array.from(set).sort();
  }, [stats]);

  const fallbackOnlyCurrencies = useMemo(() => {
    if (!stats) return [];
    const primarySet = new Set(stats.primary_currencies ?? []);
    return (stats.fallback_currencies ?? []).filter((c) => !primarySet.has(c));
  }, [stats]);

  const handleProbe = async (e: FormEvent) => {
    e.preventDefault();
    setProbing(true);
    setProbeError(null);
    setNotice(null);
    try {
      const quote = await fetchFxQuote(fromCurrency, toCurrency);
      setProbeQuote(quote);
      await load();
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "Failed to fetch live quote.");
    } finally {
      setProbing(false);
    }
  };

  const handleFlush = async () => {
    setFlushing(true);
    setProbeError(null);
    setNotice(null);
    try {
      await flushFxCache();
      setNotice("Volatile Redis rate cache flushed. Historical immutable snapshots remain intact.");
      await load();
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : "Failed to flush FX cache.");
    } finally {
      setFlushing(false);
    }
  };

  if (loading && !stats) {
    return (
      <section className="state-box" aria-live="polite">
        <p>Loading FX service telemetry, provider configuration, and cached rates...</p>
      </section>
    );
  }

  if (error && !stats) {
    return (
      <section className="state-box state-error" role="alert">
        <p>{error}</p>
        <button type="button" className="btn btn-sm" style={{ marginTop: 12 }} onClick={() => void load()}>
          Retry
        </button>
      </section>
    );
  }

  if (!stats) return null;

  const hasFault =
    stats.faults.outage_enabled || stats.faults.primary_failover || stats.faults.latency_ms > 0;

  return (
    <div>
      <section className={hasFault ? "banner banner-warn" : "banner banner-pass"} role="status">
        <div>
          <strong>FX Provider Routing:</strong> Primary <span className="mono">{stats.primary_provider}</span>
          {stats.fallback_provider ? (
            <>
              {" "}| Fallback <span className="mono">{stats.fallback_provider}</span>
            </>
          ) : null}
          {hasFault
            ? " | Runtime fault injection is active."
            : " | Normal routing and fallback healthy."}
        </div>
        <div className="topbar-actions">
          <div className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <label htmlFor="fx-poll-interval">Auto-refresh</label>
            <select
              id="fx-poll-interval"
              value={pollSeconds}
              onChange={(e) => setPollSeconds(Number(e.target.value))}
            >
              <option value={0}>Off</option>
              <option value={5}>5s</option>
              <option value={15}>15s</option>
            </select>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            Refresh FX
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void handleFlush()}
            disabled={flushing}
          >
            Flush Rate Cache
          </button>
        </div>
      </section>

      {error && (
        <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
          <p>{error}</p>
        </div>
      )}
      {notice && (
        <div className="banner banner-pass" role="status">
          {notice}
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <p className="kpi-label">Total Quote Requests</p>
          <p className="kpi-value">{stats.counters.total_requests}</p>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Identity: {stats.counters.identity_quotes} | Outage 503: {stats.counters.outage_rejections}
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Cache Hit Ratio</p>
          <p className="kpi-value">{stats.cache_hit_ratio_pct}%</p>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            {stats.counters.cache_hits} hits / {stats.counters.cache_misses} misses
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Provider Executions</p>
          <p className="kpi-value">
            {stats.counters.primary_successes} / {stats.counters.fallback_uses}
          </p>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Primary OK / Fallback uses ({stats.counters.primary_errors} errors)
          </p>
        </div>
        <div className="kpi-card">
          <p className="kpi-label">Singleflight Coalesced</p>
          <p className="kpi-value">{stats.counters.singleflight_coalesced}</p>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Active cached pairs: {stats.cached_pairs}
          </p>
        </div>
      </div>

      <section className="panel">
        <div className="panel-header">
          <h2>Provider Configuration & Runtime Info</h2>
          <span className={`status-tag ${hasFault ? "status-warn" : "status-pass"}`}>
            Uptime {formatDuration(stats.uptime_seconds)}
          </span>
        </div>

        <div className="kv-grid">
          <div>
            <div className="kv-label">Primary Provider</div>
            <div className="kv-value mono">{stats.primary_provider}</div>
          </div>
          <div>
            <div className="kv-label">Fallback Provider</div>
            <div className="kv-value mono">{stats.fallback_provider || "none"}</div>
          </div>
          <div>
            <div className="kv-label">Upstream Origin</div>
            <div className="kv-value mono">{stats.upstream_origin || "deterministic mock anchors"}</div>
          </div>
          <div>
            <div className="kv-label">Commercial Spread</div>
            <div className="kv-value mono">{stats.spread_bps} bps</div>
          </div>
          <div>
            <div className="kv-label">Volatile Cache TTL</div>
            <div className="kv-value mono">{stats.cache_ttl_seconds} s</div>
          </div>
          <div>
            <div className="kv-label">Fault: Outage (503)</div>
            <div className="kv-value">
              <span className={`status-tag ${stats.faults.outage_enabled ? "status-fail" : "status-pass"}`}>
                {stats.faults.outage_enabled ? "ENABLED" : "OFF"}
              </span>
            </div>
          </div>
          <div>
            <div className="kv-label">Fault: Primary Failover</div>
            <div className="kv-value">
              <span className={`status-tag ${stats.faults.primary_failover ? "status-warn" : "status-pass"}`}>
                {stats.faults.primary_failover ? "FORCED" : "OFF"}
              </span>
            </div>
          </div>
          <div>
            <div className="kv-label">Fault: Artificial Latency</div>
            <div className="kv-value mono">{stats.faults.latency_ms} ms</div>
          </div>
        </div>

        <div className="drawer-section">
          <p className="muted" style={{ margin: "0 0 8px" }}>
            Primary ECB/Feed Currencies ({stats.primary_currencies.length}):{" "}
            <span className="mono">{stats.primary_currencies.join(", ")}</span>
          </p>
          <p className="muted" style={{ margin: 0 }}>
            Fallback-Only LatAm Currencies ({fallbackOnlyCurrencies.length}):{" "}
            <span className="mono">
              {fallbackOnlyCurrencies.length > 0 ? fallbackOnlyCurrencies.join(", ") : "none"}
            </span>
          </p>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Live Rate Lookup & Active Cached Values</h2>
        </div>

        <form className="filter-bar" onSubmit={(e) => void handleProbe(e)}>
          <div className="field">
            <label htmlFor="fx-probe-from">Base Currency (From)</label>
            <select
              id="fx-probe-from"
              value={fromCurrency}
              onChange={(e) => setFromCurrency(e.target.value)}
            >
              {allCurrencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fx-probe-to">Quote Currency (To)</label>
            <select
              id="fx-probe-to"
              value={toCurrency}
              onChange={(e) => setToCurrency(e.target.value)}
            >
              {allCurrencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn btn-primary" disabled={probing}>
            {probing ? "Fetching..." : "Fetch Live Quote"}
          </button>
        </form>

        {probeError && (
          <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
            <p>{probeError}</p>
          </div>
        )}

        {probeQuote && (
          <div className="banner banner-pass" role="status">
            <div>
              <strong>
                {probeQuote.base_currency} -&gt; {probeQuote.quote_currency}:
              </strong>{" "}
              Base <span className="mono">{probeQuote.base_rate}</span> | Effective{" "}
              <span className="mono">{probeQuote.effective_rate}</span> ({probeQuote.spread_bps} bps) via{" "}
              <span className="mono">{probeQuote.provider}</span> | Quote ID{" "}
              <span className="mono">{probeQuote.quote_id}</span>
            </div>
          </div>
        )}

        {stats.rates.length === 0 ? (
          <div className="state-box">
            <p>
              No active FX pairs are currently cached in Redis. Fetch a live quote above or run a simulator
              workload to populate cached rate values.
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Pair</th>
                  <th>Base Rate</th>
                  <th>Spread (bps)</th>
                  <th>Effective Rate</th>
                  <th>Provider</th>
                  <th>Quoted At</th>
                  <th>TTL Remaining</th>
                </tr>
              </thead>
              <tbody>
                {stats.rates.map((r) => {
                  const ttlLeft = secondsRemaining(r.expires_at, stats.fetched_at);
                  const isFallback = r.provider === "fallback-mock";
                  return (
                    <tr key={r.quote_id}>
                      <td className="mono">
                        {r.base_currency}/{r.quote_currency}
                      </td>
                      <td className="mono">{r.base_rate}</td>
                      <td className="mono">{r.spread_bps}</td>
                      <td className="mono">{r.effective_rate}</td>
                      <td>
                        <span className={`status-tag ${isFallback ? "status-warn" : "status-pass"}`}>
                          {r.provider}
                        </span>
                      </td>
                      <td className="mono">{r.quoted_at}</td>
                      <td className="mono">{ttlLeft > 0 ? `${ttlLeft}s` : "Expired"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
