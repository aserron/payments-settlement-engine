/**
 * Deterministic seeded pseudo-random number generator (SplitMix32 + Mulberry32)
 * supporting Zipf skew, log-normal ticket sizing, and weighted discrete sampling.
 */
export class SeededPrng {
  private state: number;

  constructor(seed: number) {
    // Mix input integer with SplitMix32 so nearby seeds diverge strongly.
    let z = (Math.trunc(seed) + 0x9e3779b9) >>> 0;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    this.state = (z ^ (z >>> 16)) >>> 0;
  }

  /** Return a deterministic uniform float in [0, 1). */
  nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Return a deterministic integer in [min, maxInclusive]. */
  nextInt(min: number, maxInclusive: number): number {
    if (maxInclusive <= min) {
      return min;
    }
    return min + Math.floor(this.nextFloat() * (maxInclusive - min + 1));
  }

  /** Sample a zero-based index in [0, count - 1] following a Zipf power-law distribution. */
  sampleZipfIndex(count: number, exponent: number): number {
    if (count <= 1) {
      return 0;
    }
    const exp = Math.max(0, exponent);
    let totalWeight = 0;
    const weights: number[] = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      const w = 1 / Math.pow(i + 1, exp);
      weights[i] = w;
      totalWeight += w;
    }
    let threshold = this.nextFloat() * totalWeight;
    for (let i = 0; i < count; i++) {
      threshold -= weights[i];
      if (threshold <= 0) {
        return i;
      }
    }
    return count - 1;
  }

  /** Sample a positive integer minor-unit amount from a clamped log-normal distribution. */
  sampleLogNormalMinor(
    medianMinor: number,
    sigma: number,
    minMinor = 500,
    maxMinor = 500_000,
  ): number {
    const u1 = Math.max(this.nextFloat(), 1e-12);
    const u2 = this.nextFloat();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const mu = Math.log(Math.max(1, medianMinor));
    const raw = Math.round(Math.exp(mu + Math.max(0, sigma) * z));
    return Math.min(maxMinor, Math.max(minMinor, raw));
  }

  /** Sample an item from a non-empty weighted array. */
  sampleWeighted<T extends { weight: number }>(items: readonly T[]): T {
    let total = 0;
    for (const item of items) {
      total += Math.max(0, item.weight);
    }
    if (total <= 0) {
      return items[0];
    }
    let threshold = this.nextFloat() * total;
    for (const item of items) {
      threshold -= Math.max(0, item.weight);
      if (threshold <= 0) {
        return item;
      }
    }
    return items[items.length - 1];
  }
}
