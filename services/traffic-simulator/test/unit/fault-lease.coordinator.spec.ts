import { describe, expect, it } from "vitest";
import { FaultLeaseCoordinator } from "../../src/simulation/application/fault-lease.coordinator";

describe("FaultLeaseCoordinator", () => {
  it("keeps active chaos faults merged across concurrent runs until the last lease releases", () => {
    const coordinator = new FaultLeaseCoordinator();

    const first = coordinator.acquire("run-1", {
      outage_enabled: false,
      latency_ms: 250,
      primary_failover: true,
    });
    expect(first).toEqual({
      outage_enabled: false,
      latency_ms: 250,
      primary_failover: true,
    });

    const merged = coordinator.acquire("run-2", {
      outage_enabled: true,
      latency_ms: 100,
      primary_failover: false,
    });
    expect(merged).toEqual({
      outage_enabled: true,
      latency_ms: 250,
      primary_failover: true,
    });
    expect(coordinator.activeCount()).toBe(2);

    // Releasing run-1 leaves run-2's outage active instead of resetting global FX faults.
    const afterReleaseOne = coordinator.release("run-1");
    expect(afterReleaseOne.hadLease).toBe(true);
    expect(afterReleaseOne.nextConfig).toEqual({
      outage_enabled: true,
      latency_ms: 100,
      primary_failover: false,
    });

    // Releasing the final lease restores clean zero-fault state.
    const afterReleaseAll = coordinator.release("run-2");
    expect(afterReleaseAll.hadLease).toBe(true);
    expect(afterReleaseAll.nextConfig).toEqual({
      outage_enabled: false,
      latency_ms: 0,
      primary_failover: false,
    });
    expect(coordinator.activeCount()).toBe(0);
  });
});
