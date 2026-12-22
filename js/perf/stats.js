// Rolling statistics for the profiler (perf.js). Pure: no DOM, so the tests drive them with plain numbers.
// Ported from celestiary's js/perf/stats.js.

/** Samples a rolling window holds: 4 s of frames at 60 FPS. */
export const WINDOW = 240;

/** The nearest-rank percentile of values (p from 0 to 1; 0 for none). */
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const rank = Math.ceil(p * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/** The last `capacity` samples of a series. */
export class RollingStat {
  constructor(capacity = WINDOW) {
    this.capacity = capacity;
    this.values = new Float64Array(capacity);
    this.n = 0;
    this.head = 0;
  }

  /** A sample; a non-finite one is ignored. */
  add(v) {
    if (!Number.isFinite(v)) return;
    this.values[this.head] = v;
    this.head = (this.head + 1) % this.capacity;
    this.n = Math.min(this.n + 1, this.capacity);
  }

  /** Zeros for the frames before a series started. */
  backfill(count) {
    for (let i = 0; i < Math.min(count, this.capacity); i++) this.add(0);
  }

  /** The samples held, oldest first. */
  samples() {
    if (this.n < this.capacity) return Array.from(this.values.subarray(0, this.n));
    return [...this.values.subarray(this.head), ...this.values.subarray(0, this.head)];
  }

  mean() {
    if (!this.n) return 0;
    let sum = 0;
    for (let i = 0; i < this.n; i++) sum += this.values[i];
    return sum / this.n;
  }

  p50() { return percentile(this.samples(), 0.5); }
  p95() { return percentile(this.samples(), 0.95); }

  max() {
    let m = 0;
    for (let i = 0; i < this.n; i++) m = Math.max(m, this.values[i]);
    return m;
  }

  sum() {
    let s = 0;
    for (let i = 0; i < this.n; i++) s += this.values[i];
    return s;
  }

  /** The share of samples above zero (a pass that ran), 0 to 1. */
  activeShare() {
    if (!this.n) return 0;
    let active = 0;
    for (let i = 0; i < this.n; i++) active += this.values[i] > 0 ? 1 : 0;
    return active / this.n;
  }

  clear() {
    this.n = 0;
    this.head = 0;
  }

  summary(digits = 3) {
    const round = (v) => Number(v.toFixed(digits));
    return { mean: round(this.mean()), p50: round(this.p50()), p95: round(this.p95()), max: round(this.max()), runShare: Number(this.activeShare().toFixed(2)), n: this.n };
  }
}

/** A named family of RollingStats, one sample per frame each: zero for the frames a name was not in. */
export class StatFamily {
  constructor(capacity = WINDOW) {
    this.capacity = capacity;
    this.stats = new Map();
    this.frames = 0;
  }

  /** One frame's values: a name missing from it is zero; a name new to the family is zero for the frames before. */
  add(values) {
    for (const name of Object.keys(values)) {
      if (!this.stats.has(name)) {
        const stat = new RollingStat(this.capacity);
        stat.backfill(Math.min(this.frames, this.capacity));
        this.stats.set(name, stat);
      }
    }
    for (const [name, stat] of this.stats) stat.add(values[name] ?? 0);
    this.frames++;
  }

  get(name) { return this.stats.get(name); }
  names() { return Array.from(this.stats.keys()); }

  clear() {
    this.stats.clear();
    this.frames = 0;
  }
}
