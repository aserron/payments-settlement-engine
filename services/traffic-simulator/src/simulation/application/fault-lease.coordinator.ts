import { FxFaultConfig } from "../domain/ports";

const CLEAN_FAULTS: FxFaultConfig = {
  outage_enabled: false,
  latency_ms: 0,
  primary_failover: false,
};

/**
 * Coordinates global FX fault leases across concurrent simulation runs so finishing one
 * preset never resets active faults needed by another overlapping run.
 */
export class FaultLeaseCoordinator {
  private readonly leases = new Map<string, FxFaultConfig>();

  acquire(runId: string, config: FxFaultConfig): FxFaultConfig {
    this.leases.set(runId, { ...config });
    return this.mergedState();
  }

  release(runId: string): { hadLease: boolean; nextConfig: FxFaultConfig } {
    const existed = this.leases.delete(runId);
    return {
      hadLease: existed,
      nextConfig: this.mergedState(),
    };
  }

  activeCount(): number {
    return this.leases.size;
  }

  private mergedState(): FxFaultConfig {
    if (this.leases.size === 0) {
      return { ...CLEAN_FAULTS };
    }
    let outage = false;
    let failover = false;
    let maxLatency = 0;
    for (const cfg of this.leases.values()) {
      outage = outage || cfg.outage_enabled;
      failover = failover || cfg.primary_failover;
      if (cfg.latency_ms > maxLatency) {
        maxLatency = cfg.latency_ms;
      }
    }
    return {
      outage_enabled: outage,
      latency_ms: maxLatency,
      primary_failover: failover,
    };
  }
}
