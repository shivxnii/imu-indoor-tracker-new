/* Small helpers for the accelerometer test dashboard: window statistics and a simple "which way did the phone move" detector. */
export type V3 = [number, number, number];
export interface Pt { t: number; v: V3; lin: V3 | null }
export interface WinStats { n: number; mean: V3; std: V3; min: V3; max: V3 }

export function windowStats(buf: Pt[], from: number, pick: (p: Pt) => V3): WinStats {
  const s = { n: 0, sum: [0, 0, 0], sq: [0, 0, 0], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let i = buf.length - 1; i >= 0 && buf[i].t >= from; i--) {
    const v = pick(buf[i]); s.n++;
    for (let k = 0; k < 3; k++) { s.sum[k] += v[k]; s.sq[k] += v[k] * v[k]; if (v[k] < s.min[k]) s.min[k] = v[k]; if (v[k] > s.max[k]) s.max[k] = v[k]; }
  }
  const mean = s.sum.map((x) => (s.n ? x / s.n : 0)) as V3;
  const std = s.sq.map((x, k) => (s.n ? Math.sqrt(Math.max(0, x / s.n - mean[k] * mean[k])) : 0)) as V3;
  return { n: s.n, mean, std, min: s.min as V3, max: s.max as V3 };
}

export interface MoveEvent { t: number; axis: 0 | 1 | 2; sign: 1 | -1; peak: number; peaks: V3; label: string }
/** Phone lying flat, screen up, top edge pointing away from you: +X = right, +Y = forward, +Z = up. */
export const dirLabel = (axis: number, sign: number) => (axis === 0 ? (sign < 0 ? "LEFT" : "RIGHT") : axis === 1 ? (sign > 0 ? "FORWARD" : "BACKWARD") : sign > 0 ? "UP" : "DOWN");
export const AXIS = ["X", "Y", "Z"] as const;

const ON = 0.8, OFF = 0.4, MIN_PEAK = 1.2, QUIET_MS = 350, MAX_MS = 1500, TAU_MS = 1000;
/**
 * Removes the slowly changing part (gravity / sensor bias) with a ~1 s running average and watches what is left.
 * A stroke is a push (acceleration one way) followed by a stop (the other way), so the SIGN OF THE FIRST big swing gives the direction
 * and the axis with the largest swing says which variable responded most.
 */
export class MoveDetector {
  dev: V3 = [0, 0, 0];
  private base: V3 | null = null; private lastT = 0; private lin: boolean | null = null;
  private hist: { t: number; a: V3 }[] = [];
  private act: { t0: number; last: number; peaks: V3; first: V3 } | null = null;
  reset() { this.base = null; this.act = null; this.hist = []; this.dev = [0, 0, 0]; this.lin = null; }
  /** Largest |deviation| per axis in the last `ms` milliseconds (what the live bars show). */
  recent(now: number, ms = 2000): V3 {
    const o: V3 = [0, 0, 0];
    for (let i = this.hist.length - 1; i >= 0 && this.hist[i].t >= now - ms; i--) for (let k = 0; k < 3; k++) o[k] = Math.max(o[k], this.hist[i].a[k]);
    return o;
  }
  feed(t: number, v: V3, linear: boolean): MoveEvent | null {
    if (this.lin !== linear || !this.base || t < this.lastT) { this.base = [...v] as V3; this.lin = linear; this.act = null; this.hist = []; }
    const a = 1 - Math.exp(-Math.max(1, t - this.lastT) / TAU_MS); this.lastT = t;
    const base = this.base!;
    this.dev = v.map((x, k) => x - base[k]) as V3;
    for (let k = 0; k < 3; k++) base[k] += a * this.dev[k];
    const mag = Math.max(Math.abs(this.dev[0]), Math.abs(this.dev[1]), Math.abs(this.dev[2]));
    this.hist.push({ t, a: this.dev.map(Math.abs) as V3 }); while (this.hist.length && this.hist[0].t < t - 4000) this.hist.shift();
    if (!this.act) { if (mag > ON) this.act = { t0: t, last: t, peaks: [0, 0, 0], first: [0, 0, 0] }; else return null; }
    const e = this.act;
    for (let k = 0; k < 3; k++) { const m = Math.abs(this.dev[k]); if (m > e.peaks[k]) e.peaks[k] = m; if (e.first[k] === 0 && m > ON) e.first[k] = Math.sign(this.dev[k]); }
    if (mag > OFF) e.last = t;
    if (t - e.last < QUIET_MS && t - e.t0 < MAX_MS) return null;
    this.act = null;
    const axis = (e.peaks[0] >= e.peaks[1] && e.peaks[0] >= e.peaks[2] ? 0 : e.peaks[1] >= e.peaks[2] ? 1 : 2) as 0 | 1 | 2;
    if (e.peaks[axis] < MIN_PEAK) return null;
    const sign = (e.first[axis] || 1) as 1 | -1;
    return { t: e.t0, axis, sign, peak: e.peaks[axis], peaks: e.peaks, label: dirLabel(axis, sign) };
  }
}
