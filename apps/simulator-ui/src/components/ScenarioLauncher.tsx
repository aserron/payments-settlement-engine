import { PresetSummary } from "../api/client";

export interface LauncherParams {
  preset: string;
  seed: number;
  tps: number;
  durationSeconds: number;
  duplicateRatioBps: number;
  merchantCount: number;
}

interface ScenarioLauncherProps {
  presets: PresetSummary[];
  params: LauncherParams;
  isRunning: boolean;
  busy: boolean;
  onChange: (next: LauncherParams) => void;
  onSeedMerchants: () => void;
  onStartRun: () => void;
  onStopRun: () => void;
}

export function ScenarioLauncher({
  presets,
  params,
  isRunning,
  busy,
  onChange,
  onSeedMerchants,
  onStartRun,
  onStopRun,
}: ScenarioLauncherProps) {
  const selectedPreset = presets.find((p) => p.name === params.preset);

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>Scenario Launcher</h2>
        {selectedPreset && <span className="muted">{selectedPreset.description}</span>}
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="sim-preset">Preset</label>
          <select
            id="sim-preset"
            value={params.preset}
            onChange={(e) => {
              const name = e.target.value;
              const chosen = presets.find((p) => p.name === name);
              if (chosen) {
                onChange({
                  preset: name,
                  seed: chosen.seed ?? params.seed,
                  merchantCount: chosen.merchant_count ?? params.merchantCount,
                  tps: chosen.tps ?? params.tps,
                  durationSeconds: chosen.duration_seconds ?? params.durationSeconds,
                  duplicateRatioBps: chosen.duplicate_ratio_bps ?? params.duplicateRatioBps,
                });
              } else {
                onChange({ ...params, preset: name });
              }
            }}
          >
            <option value="">Custom parameters</option>
            {presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="sim-seed">Seed</label>
          <input
            id="sim-seed"
            type="number"
            value={params.seed}
            onChange={(e) => onChange({ ...params, seed: Number(e.target.value) })}
          />
        </div>

        <div className="field">
          <label htmlFor="sim-merchants">Merchants</label>
          <input
            id="sim-merchants"
            type="number"
            min={1}
            max={500}
            value={params.merchantCount}
            onChange={(e) => onChange({ ...params, merchantCount: Number(e.target.value) })}
          />
        </div>

        <div className="field">
          <label htmlFor="sim-tps">Target TPS</label>
          <input
            id="sim-tps"
            type="number"
            min={1}
            max={1000}
            value={params.tps}
            onChange={(e) => onChange({ ...params, tps: Number(e.target.value) })}
          />
        </div>

        <div className="field">
          <label htmlFor="sim-duration">Duration (s)</label>
          <input
            id="sim-duration"
            type="number"
            min={1}
            max={3600}
            value={params.durationSeconds}
            onChange={(e) => onChange({ ...params, durationSeconds: Number(e.target.value) })}
          />
        </div>

        <div className="field">
          <label htmlFor="sim-dup">Duplicate Ratio (bps)</label>
          <input
            id="sim-dup"
            type="number"
            min={0}
            max={10000}
            value={params.duplicateRatioBps}
            onChange={(e) => onChange({ ...params, duplicateRatioBps: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="action-row">
        <button type="button" className="btn" disabled={busy} onClick={onSeedMerchants}>
          Seed Merchants
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || isRunning}
          onClick={onStartRun}
        >
          {isRunning ? "Run in progress..." : "Start Simulation Run"}
        </button>
        <button type="button" className="btn" disabled={!isRunning} onClick={onStopRun}>
          Stop Run
        </button>
      </div>
    </section>
  );
}
