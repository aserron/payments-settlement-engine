import { useState } from "react";
import { FxFaultConfig } from "../api/client";

interface ChaosAndSettlementBarProps {
  onTriggerSettlement: () => Promise<void>;
  onApplyFaults: (config: FxFaultConfig) => Promise<void>;
  lastSettlementSummary: string | null;
  lastFaultSummary: string | null;
}

export function ChaosAndSettlementBar({
  onTriggerSettlement,
  onApplyFaults,
  lastSettlementSummary,
  lastFaultSummary,
}: ChaosAndSettlementBarProps) {
  const [outageEnabled, setOutageEnabled] = useState<boolean>(false);
  const [primaryFailover, setPrimaryFailover] = useState<boolean>(false);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [busy, setBusy] = useState<boolean>(false);

  const runSettlement = async () => {
    setBusy(true);
    try {
      await onTriggerSettlement();
    } finally {
      setBusy(false);
    }
  };

  const applyFaults = async () => {
    setBusy(true);
    try {
      await onApplyFaults({
        outage_enabled: outageEnabled,
        primary_failover: primaryFailover,
        latency_ms: Math.max(0, Math.trunc(latencyMs)),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Chaos & Settlement Controls</h2>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void runSettlement()}>
          Trigger Settlement Netting
        </button>
      </div>

      {lastSettlementSummary && (
        <div className="banner banner-pass mono" role="status">
          {lastSettlementSummary}
        </div>
      )}

      <div className="checkbox-row" style={{ marginBottom: 12 }}>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={outageEnabled}
            onChange={(e) => setOutageEnabled(e.target.checked)}
          />
          FX Outage (503)
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={primaryFailover}
            onChange={(e) => setPrimaryFailover(e.target.checked)}
          />
          Force Primary Failover
        </label>
        <div className="field" style={{ minWidth: 160 }}>
          <label htmlFor="fx-latency">Injected Latency (ms)</label>
          <input
            id="fx-latency"
            type="number"
            min={0}
            max={30000}
            value={latencyMs}
            onChange={(e) => setLatencyMs(Number(e.target.value))}
          />
        </div>
        <button type="button" className="btn" disabled={busy} onClick={() => void applyFaults()}>
          Apply FX Faults
        </button>
      </div>

      {lastFaultSummary && (
        <p className="muted mono" style={{ margin: 0 }}>
          {lastFaultSummary}
        </p>
      )}
    </section>
  );
}
