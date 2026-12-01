import { useEffect, useState } from "react";
import type { RemoteMotion } from "../sync/protocol";

/*
 * Reads EVERY value of the browser's DeviceMotion event (gravity included, gravity removed, rotation rate, event interval) next to the
 * tracker's own sensorManager. It only listens: it never changes what the tracker uses. The phone sends the latest values plus all
 * raw samples since the previous message to the laptop, so the laptop can show every accelerometer value.
 */
type V = (number | null)[];
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const v3 = (a: { x?: unknown; y?: unknown; z?: unknown } | null | undefined): V | null => (a && num(a.x) && num(a.y) && num(a.z) ? [a.x, a.y, a.z] : null);

class MotionExtras {
  private started = false; private g: V | null = null; private l: V | null = null; private rot: V | null = null;
  private interval: number | null = null; private times: number[] = []; private n = 0; private pending: V[] = [];
  start() { if (this.started || typeof window === "undefined") return; this.started = true; window.addEventListener("devicemotion", this.on); }
  private on = (e: DeviceMotionEvent) => {
    const g = v3(e.accelerationIncludingGravity), l = v3(e.acceleration), r = e.rotationRate;
    if (!g && !l) return;
    this.g = g; this.l = l; this.n++; this.interval = num(e.interval) ? e.interval : this.interval;
    this.rot = r && num(r.beta) && num(r.gamma) && num(r.alpha) ? [r.beta, r.gamma, r.alpha] : null;
    this.times.push(performance.now()); if (this.times.length > 60) this.times.shift();
    this.pending.push([Date.now(), ...(g ?? [null, null, null]), ...(l ?? [null, null, null])]); if (this.pending.length > 60) this.pending.shift();
  };
  private hz() { if (this.times.length < 3 || performance.now() - this.times[this.times.length - 1] > 1500) return null; const d = (this.times[this.times.length - 1] - this.times[0]) / 1000; return d > 0 ? (this.times.length - 1) / d : null; }
  /** Current values without consuming the pending raw samples (phone screen). */
  peek(): RemoteMotion { return { g: this.g, l: this.l, rot: this.rot, interval: this.interval, hz: this.hz(), n: this.n, batch: [] }; }
  /** Current values plus the raw samples collected since the last call (sent to the laptop). */
  take(): RemoteMotion { const m = { ...this.peek(), batch: this.pending }; this.pending = []; return m; }
}
export const motion = new MotionExtras();
export function useMotion(ms = 250): RemoteMotion { const [m, set] = useState(() => motion.peek()); useEffect(() => { const id = setInterval(() => set(motion.peek()), ms); return () => clearInterval(id); }, [ms]); return m; }
