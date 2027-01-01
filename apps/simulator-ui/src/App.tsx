import { useCallback, useEffect, useRef, useState } from "react";
import {
  FxFaultConfig,
  GroundTruthReport,
  PresetSummary,
  SimRun,
  TelemetrySnapshot,
  configureFxFaults,
  fetchPresets,
  fetchRuns,
  openTelemetryStream,
  seedMerchants,
  startRun,
  stopRun,
  triggerSettlement,
  verifyRun,
} from "./api/client";
import { ChaosAndSettlementBar } from "./components/ChaosAndSettlementBar";
import { GroundTruthPanel } from "./components/GroundTruthPanel";
import { LiveTelemetryPanel } from "./components/LiveTelemetryPanel";
import { RunHistoryTable } from "./components/RunHistoryTable";
import { LauncherParams, ScenarioLauncher } from "./components/ScenarioLauncher";
import { ServiceOrchestrationPanel } from "./components/ServiceOrchestrationPanel";

export function App() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [presets, setPresets] = useState<PresetSummary[]>([]);
  const [runs, setRuns] = useState<SimRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<SimRun | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [streamState, setStreamState] = useState<"idle" | "live" | "closed" | "error">("idle");
  const [report, setReport] = useState<GroundTruthReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [lastSettlementSummary, setLastSettlementSummary] = useState<string | null>(null);
  const [lastFaultSummary, setLastFaultSummary] = useState<string | null>(null);
  const [orchRefreshSignal, setOrchRefreshSignal] = useState<number>(0);

  const [params, setParams] = useState<LauncherParams>({
    preset: "steady-state",
    seed: 1001,
    tps: 40,
    durationSeconds: 3,
    duplicateRatioBps: 500,
    merchantCount: 10,
  });

  const streamRef = useRef<EventSource | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const refreshRuns = useCallback(async () => {
    try {
      const res = await fetchRuns();
      setRuns(res.items);
      return res.items;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load simulation runs.");
      return [];
    }
  }, []);

  useEffect(() => {
    void fetchPresets()
      .then((res) => setPresets(res.items))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load presets."));
    void refreshRuns();
    return () => {
      streamRef.current?.close();
    };
  }, [refreshRuns]);

  const attachStream = useCallback(
    (runId: string) => {
      streamRef.current?.close();
      setStreamState("live");
      streamRef.current = openTelemetryStream(runId, {
        onTelemetry: (snap) => {
          setTelemetry(snap);
        },
        onDone: (snap) => {
          setTelemetry(snap);
          setStreamState("closed");
          setOrchRefreshSignal((n) => n + 1);
          void refreshRuns().then((latest) => {
            const updated = latest.find((r) => r.run_id === runId);
            if (updated) setSelectedRun(updated);
          });
        },
        onError: () => {
          setStreamState("error");
        },
      });
    },
    [refreshRuns],
  );

  const handleSeedMerchants = async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await seedMerchants(params.seed, params.merchantCount);
      setStatusMessage(`Seeded ${res.created_count} merchants for seed ${res.seed}.`);
      setOrchRefreshSignal((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to seed merchants.");
    } finally {
      setBusy(false);
    }
  };

  const handleStartRun = async () => {
    setBusy(true);
    setError(null);
    setReport(null);
    setStatusMessage(null);
    try {
      const created = await startRun({
        preset: params.preset || undefined,
        seed: params.seed,
        tps: params.tps,
        duration_seconds: params.durationSeconds,
        duplicate_ratio_bps: params.duplicateRatioBps,
        merchant_count: params.merchantCount,
      });
      setSelectedRun(created);
      setRuns((prev) => [created, ...prev]);
      attachStream(created.run_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start simulation run.");
    } finally {
      setBusy(false);
    }
  };

  const handleStopRun = async () => {
    if (!selectedRun) return;
    setError(null);
    try {
      const stopped = await stopRun(selectedRun.run_id);
      setSelectedRun(stopped);
      await refreshRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to stop simulation run.");
    }
  };

  const handleVerify = async () => {
    if (!selectedRun) return;
    setVerifying(true);
    setError(null);
    try {
      const result = await verifyRun(selectedRun.run_id);
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify ground truth.");
    } finally {
      setVerifying(false);
    }
  };

  const handleTriggerSettlement = async () => {
    setError(null);
    try {
      const res = await triggerSettlement();
      setLastSettlementSummary(
        `Settlement complete: batches_created=${String(res.batches_created ?? 0)}, skipped_payout_hold=${String(res.skipped_payout_hold ?? 0)}, skipped_below_threshold=${String(res.skipped_below_threshold ?? 0)}`,
      );
      setOrchRefreshSignal((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to trigger settlement.");
    }
  };

  const handleApplyFaults = async (config: FxFaultConfig) => {
    setError(null);
    try {
      const res = await configureFxFaults(config);
      setLastFaultSummary(`FX faults updated: ${JSON.stringify(res)}`);
      setOrchRefreshSignal((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update FX faults.");
    }
  };

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <h1>Traffic Simulator Console</h1>
          <p>Seeded adversarial workload launcher, live SSE telemetry, and ground-truth verification.</p>
        </div>
        <div className="topbar-actions">
          <a className="btn btn-sm" href="/audit/">
            Open Audit UI
          </a>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? "Dark Mode" : "Light Mode"}
          </button>
        </div>
      </header>

      <main>
        {error && (
          <div className="state-box state-error" role="alert" style={{ marginBottom: 16 }}>
            <p>{error}</p>
          </div>
        )}
        {statusMessage && (
          <div className="banner banner-pass" role="status">
            {statusMessage}
          </div>
        )}

        <ScenarioLauncher
          presets={presets}
          params={params}
          isRunning={selectedRun?.status === "RUNNING"}
          busy={busy}
          onChange={setParams}
          onSeedMerchants={() => void handleSeedMerchants()}
          onStartRun={() => void handleStartRun()}
          onStopRun={() => void handleStopRun()}
        />

        <LiveTelemetryPanel
          run={selectedRun}
          telemetry={telemetry}
          streamState={streamState}
        />

        <ChaosAndSettlementBar
          onTriggerSettlement={handleTriggerSettlement}
          onApplyFaults={handleApplyFaults}
          lastSettlementSummary={lastSettlementSummary}
          lastFaultSummary={lastFaultSummary}
        />

        <ServiceOrchestrationPanel refreshSignal={orchRefreshSignal} />

        <GroundTruthPanel
          run={selectedRun}
          report={report}
          verifying={verifying}
          onVerify={() => void handleVerify()}
        />

        <RunHistoryTable
          runs={runs}
          selectedRunId={selectedRun?.run_id ?? null}
          onSelectRun={(run) => {
            setSelectedRun(run);
            setReport(null);
            attachStream(run.run_id);
          }}
          onCloneSeed={(run) => {
            setParams((prev) => ({
              ...prev,
              preset: run.preset ?? "",
              seed: run.seed,
            }));
            setStatusMessage(`Cloned seed ${run.seed} into Scenario Launcher.`);
          }}
        />
      </main>
    </div>
  );
}
