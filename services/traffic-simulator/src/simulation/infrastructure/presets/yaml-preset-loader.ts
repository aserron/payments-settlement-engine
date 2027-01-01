import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { WeightedCurrency } from "../../domain/entities";

export interface FxFaultSettings {
  outage_enabled: boolean;
  latency_ms: number;
  primary_failover: boolean;
}

export interface SimulationPreset {
  name: string;
  description: string;
  seed: number;
  merchant_count: number;
  tps: number;
  duration_seconds: number;
  zipf_exponent: number;
  duplicate_ratio_bps: number;
  mutation_ratio_bps: number;
  cross_merchant_dup_ratio_bps: number;
  ticket_median_minor: number;
  ticket_sigma: number;
  currency_weights: WeightedCurrency[];
  fx_flush_cache: boolean;
  fx_faults?: FxFaultSettings;
  restore_fx_faults_on_finish: boolean;
}

export class YamlPresetLoader {
  private readonly presets = new Map<string, SimulationPreset>();

  constructor(private readonly presetsDir: string) {
    this.reload();
  }

  reload(): void {
    this.presets.clear();
    let entries: string[];
    try {
      entries = readdirSync(this.presetsDir).filter(
        (file) => file.endsWith(".yaml") || file.endsWith(".yml"),
      );
    } catch {
      return;
    }

    for (const file of entries.sort()) {
      const content = readFileSync(join(this.presetsDir, file), "utf-8");
      const raw = yaml.load(content) as Partial<SimulationPreset> | null;
      if (!raw || typeof raw.name !== "string" || typeof raw.description !== "string") {
        continue;
      }
      this.presets.set(raw.name, {
        name: raw.name,
        description: raw.description,
        seed: Number(raw.seed ?? 1001),
        merchant_count: Number(raw.merchant_count ?? 10),
        tps: Number(raw.tps ?? 20),
        duration_seconds: Number(raw.duration_seconds ?? 3),
        zipf_exponent: Number(raw.zipf_exponent ?? 1.1),
        duplicate_ratio_bps: Number(raw.duplicate_ratio_bps ?? 0),
        mutation_ratio_bps: Number(raw.mutation_ratio_bps ?? 0),
        cross_merchant_dup_ratio_bps: Number(raw.cross_merchant_dup_ratio_bps ?? 0),
        ticket_median_minor: Number(raw.ticket_median_minor ?? 5000),
        ticket_sigma: Number(raw.ticket_sigma ?? 0.6),
        currency_weights: Array.isArray(raw.currency_weights)
          ? raw.currency_weights.map((cw) => ({
              currency: String(cw.currency),
              weight: Number(cw.weight),
            }))
          : [],
        fx_flush_cache: Boolean(raw.fx_flush_cache ?? false),
        fx_faults: raw.fx_faults
          ? {
              outage_enabled: Boolean(raw.fx_faults.outage_enabled),
              latency_ms: Number(raw.fx_faults.latency_ms ?? 0),
              primary_failover: Boolean(raw.fx_faults.primary_failover),
            }
          : undefined,
        restore_fx_faults_on_finish: Boolean(raw.restore_fx_faults_on_finish ?? false),
      });
    }
  }

  list(): SimulationPreset[] {
    return Array.from(this.presets.values());
  }

  get(name: string): SimulationPreset | undefined {
    return this.presets.get(name);
  }
}
