import { manager, Sample } from "../sensors/sensorManager";
import { Config, Pt, clampToFloor, gridSize } from "./grid";

/*
 * POSITIONING ENGINE (reads only the real samples published by sensors/sensorManager.ts)
 *
 * Heading H is in degrees, clockwise from the floor's +Y axis:  X += d*sin(H),  Y += d*cos(H).
 * The starting position and starting heading are DECLARED by the user. An IMU cannot discover an absolute location.
 *
 * Heading   : gyroscope yaw rate (about the phone's Z axis) is integrated, then pulled gently toward the
 *             orientation-sensor yaw (alpha) and, weakly, toward the compass. Only used while the phone is held roughly flat.
 * Movement  : "walking" mode detects steps from the accelerometer and advances the position one step at a time.
 *             "sliding" mode never changes the position automatically, because step detection does not measure sliding.
 * Uncertainty: a simple model (step-length error + heading bias). It is a planning figure, NOT a measured accuracy.
 *
 * All step parameters below are untested starting values. Replace this class with a camera/AprilTag estimator later
 * by keeping the same TState fields and methods.
 */

export type Status = "not-calibrated" | "ready" | "tracking" | "paused";
export type MoveMode = "walking" | "sliding";
export interface ReturnCheck { dx: number; dy: number; dist: number; steps: number; at: string }
export interface TState {
  cfg: Config; cols: number; rows: number;
  start: Pt; startHeading: number;
  status: Status; busy: boolean; msg: string;
  pos: Pt | null; heading: number | null; headingSrc: string; compassUsed: boolean;
  trail: Pt[]; steps: number; distance: number; sigma: number | null;
  mode: MoveMode; stepLen: number; clamped: boolean; returnCheck: ReturnCheck | null;
  /** Camera height above the floor (mm) from the last vision update, and whether vision is currently driving the position. */
  z: number | null; visionOk: boolean; speed: number;
}

export const FLOOR: Config = { roomL: 1200, roomB: 1200, tileL: 600, tileB: 600 };
const STEP_THRESHOLD = 0.75;   // m/s²; starting threshold for typical phone-carried walking
const STEP_RELEASE_THRESHOLD = 0.25; // hysteresis prevents duplicate steps from one impact
const STEP_MIN_GAP_MS = 320;
const REF_AMPLITUDE = 3;      // m/s² peak-to-valley that maps to the nominal step length
const START_SIGMA = 50;       // mm, tolerance of placing the phone on the declared start point
const MAX_TRAIL = 5000;
const SLIDE_LEAK = 0.2;       // 1/s velocity damping in sliding mode (was 0.45, which under-read a 25 cm slide by about 30%; stationary resets still stop drift)
const PROCESS_NOISE = 40;     // mm per sqrt(second): how fast the IMU-only estimate loses certainty (used only when fusing with a camera)
const REF_KEY = "imu-tracker.ref.v1";
const loadRef = (): Pt => { try { const o = JSON.parse(localStorage.getItem(REF_KEY) || "null"); if (o && Number.isFinite(o.x) && Number.isFinite(o.y)) return { x: o.x, y: o.y }; } catch { /* ignore */ } return { x: 600, y: 600 }; }; // default: the + where the four tiles meet
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const wrap360 = (d: number) => ((d % 360) + 360) % 360;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// Every position source (steps, integrated acceleration, camera) is held on the floor rectangle. The map, the 3D scene and the telemetry never show the
// phone beyond the floor edge; `clamped` tells the UI that the raw estimate ran past the edge (then the zone reads "outside the floor").

class Tracker {
  private st: TState;
  private listeners = new Set<() => void>();
  private a0: number | null = null; private c0: number | null = null; private h0 = 0; private H = 0;
  private be = 0; private ga = 0; private al: number | null = null;
  private lastG = 0; private lastEmit = 0; private sigmaT = 0;
  private visionAt = 0; private vx = 0; private vy = 0; private lastA = 0; private stillMs = 0; private gyroMag = 0; private lpX = 0; private lpY = 0; private lpInit = false; private slideBiasX = 0; private slideBiasY = 0;
  private base = 0; private baseInit = false; private sm = 0; private above = false; private lastStep = 0; private wMax = -1e9; private wMin = 1e9;

  constructor() {
    const { cols, rows } = gridSize(FLOOR);
    this.st = {
      cfg: FLOOR, cols, rows, start: loadRef(), startHeading: 0, status: "not-calibrated", busy: false,
      msg: "Not calibrated. Position is unknown until you calibrate.", pos: null, heading: null, headingSrc: "–", compassUsed: false,
      trail: [], steps: 0, distance: 0, sigma: null, mode: "walking", stepLen: 600, clamped: false, returnCheck: null, z: null, visionOk: false, speed: 0
    };
    manager.onSample((s) => this.onSample(s));
  }
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getSnapshot = () => this.st;
  private set(p: Partial<TState>) { this.st = { ...this.st, ...p }; this.listeners.forEach((l) => l()); }

  /* ---- setup ---- */
  setStart(p: Pt) {
    if (this.st.status === "tracking") return;
    const { roomL, roomB } = this.st.cfg;
    const q = { x: Math.round(clamp(p.x, 0, roomL)), y: Math.round(clamp(p.y, 0, roomB)) };
    try { localStorage.setItem(REF_KEY, JSON.stringify(q)); } catch { /* ignore */ }
    this.set({ start: q });
  }
  setStartHeading(deg: number) { if (this.st.status !== "tracking") this.set({ startHeading: wrap360(Number.isFinite(deg) ? deg : 0) }); }
  setStepLen(mm: number) { if (mm > 0) this.set({ stepLen: mm }); }
  setMode(m: MoveMode) {
    this.set({ mode: m, sigma: m === "walking" && this.st.status !== "not-calibrated" ? this.st.sigma ?? START_SIGMA : null,
      msg: m === "sliding" ? "Sliding mode: acceleration is integrated with gravity filtering, velocity leak and stationary resets. This is drift-prone; camera/visual fixes are required for reliable distance." : this.st.msg });
  }

  /* ---- calibration ---- */
  private flat() { return Math.abs(this.be) < 50 && Math.abs(this.ga) < 50; }

  async calibrate() {
    if (!manager.isRunning()) { this.set({ msg: "Start the sensors first." }); return; }
    this.set({ busy: true, status: "not-calibrated", msg: "Hold the phone still and flat on the start point, top edge facing the chosen heading. Reading for 2 s…" });
    const d = await manager.collect(2000);
    if (d.ori.length < 5 || d.acc.length < 5) { this.set({ busy: false, msg: `Not enough live readings (orientation ${d.ori.length}, accelerometer ${d.acc.length}). Calibration was not completed.` }); return; }
    const spread = sd(d.acc.map((v) => Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0)));
    if (spread > 0.5) { this.set({ busy: false, msg: `The phone moved during calibration (variation ${spread.toFixed(2)} m/s²). Hold it still and try again.` }); return; }
    const o = d.ori[d.ori.length - 1];
    if (Math.abs(o[1] ?? 0) > 30 || Math.abs(o[2] ?? 0) > 30) { this.set({ busy: false, msg: "Hold the phone flat (screen up) during calibration, then try again." }); return; }
    this.a0 = o[0] as number; this.al = this.a0; this.be = o[1] as number; this.ga = o[2] as number;
    this.lpInit = false; this.lpX = 0; this.lpY = 0; this.vx = 0; this.vy = 0; this.lastA = 0; this.stillMs = 0; this.slideBiasX = 0; this.slideBiasY = 0;
    this.c0 = d.cmp.length ? (d.cmp[d.cmp.length - 1][0] as number) : null;
    this.h0 = this.st.startHeading; this.H = this.h0; this.lastG = 0;
    this.set({
      busy: false, status: "ready", pos: { ...this.st.start }, heading: this.h0, headingSrc: "calibrated", compassUsed: false,
      trail: [{ ...this.st.start }], steps: 0, distance: 0, sigma: this.st.mode === "walking" ? START_SIGMA : null, clamped: false, returnCheck: null,
      msg: `Calibrated at X ${this.st.start.x}, Y ${this.st.start.y} mm facing ${this.h0.toFixed(0)}°. ` + (this.c0 === null ? "No compass reading, so heading uses gyroscope and orientation only." : "Compass reference captured.")
    });
  }
  recalibrate() { this.vx = 0; this.vy = 0; this.set({ z: null, visionOk: false, speed: 0, status: "not-calibrated", pos: null, heading: null, trail: [], steps: 0, distance: 0, sigma: null, returnCheck: null, msg: "Choose a start point and heading, place the phone there, then calibrate." }); }

  /* ---- tracking control ---- */
  startTracking() {
    if (this.st.status !== "ready") return;
    this.baseInit = false; this.sm = 0; this.above = false; this.lastStep = 0; this.wMax = -1e9; this.wMin = 1e9;
    this.set({ status: "tracking", msg: this.st.mode === "walking" ? "Tracking. Carry the phone flat in front of you and walk." : "Tracking in sliding mode: slide the phone; acceleration is integrated and corrected whenever it is still." });
  }
  pause() { if (this.st.status === "tracking") this.set({ status: "paused", msg: "Paused. Steps are ignored." }); }
  resume() { if (this.st.status === "paused") { this.baseInit = false; this.set({ status: "tracking", msg: "Tracking resumed." }); } }
  resetPosition() {
    if (this.st.status === "not-calibrated") return;
    const s = this.st.start;
    this.H = this.a0 !== null && this.al !== null && this.flat() ? wrap360(this.h0 + wrap180(this.a0 - this.al)) : this.h0;
    this.set({ status: "ready", pos: { ...s }, trail: [{ ...s }], steps: 0, distance: 0, sigma: this.st.mode === "walking" ? START_SIGMA : null, clamped: false, returnCheck: null, heading: this.H, msg: "Position reset to the calibration start point. Press Start Tracking to continue." });
  }
  clearTrail() { this.set({ trail: this.st.pos ? [{ ...this.st.pos }] : [] }); }
  setManual(p: Pt) {
    if (this.st.status === "not-calibrated") return;
    const q = { x: Math.round(clamp(p.x, 0, this.st.cfg.roomL)), y: Math.round(clamp(p.y, 0, this.st.cfg.roomB)) };
    this.set({ pos: q, trail: [...this.st.trail, q].slice(-MAX_TRAIL), sigma: null, clamped: false, msg: "Position placed manually." });
  }
  /**
   * Absolute position observation from the camera (a registered marker or manually selected tile corners).
   * If the engine has no position yet it is initialised from the camera. Otherwise the fix is blended in proportion to the two
   * uncertainties (a 2-D Kalman-style gain), and the camera heading pulls the IMU heading. The IMU orientation reference (h0) is shifted by
   * the same amount, so the correction is not undone by the orientation sensor on the next sample.
   */
  applyExternalFix(f: { pos: Pt; sigma: number; heading: number | null }): { kind: "init" | "blend" | "reacquire"; gain: number; innovation: number } {
    const st = this.st, { roomL, roomB } = st.cfg;
    const q = { x: clamp(f.pos.x, 0, roomL), y: clamp(f.pos.y, 0, roomB) };
    if (st.status === "not-calibrated" && !st.busy) {
      this.a0 = this.al; this.c0 = null; this.h0 = f.heading ?? st.startHeading; this.H = this.h0; this.lastG = 0;
      this.baseInit = false; this.sm = 0; this.above = false; this.wMax = -1e9; this.wMin = 1e9; this.sigmaT = performance.now();
      this.set({ status: "tracking", pos: q, heading: this.H, headingSrc: "camera fix", compassUsed: false, trail: [q], steps: 0, distance: 0, sigma: f.sigma, clamped: false, returnCheck: null,
        msg: `Initialised from a camera fix at X ${q.x.toFixed(0)}, Y ${q.y.toFixed(0)} mm. IMU steps now continue from here.` });
      return { kind: "init", gain: 1, innovation: 0 };
    }
    if (!st.pos) return { kind: "blend", gain: 0, innovation: 0 };
    // Without a camera fix the IMU estimate becomes less certain with time even when no step is detected (sliding, missed steps).
    const now = performance.now(), dt = Math.min(30, Math.max(0, (now - this.sigmaT) / 1000)); this.sigmaT = now;
    const sT = Math.sqrt((st.sigma ?? 150) ** 2 + PROCESS_NOISE ** 2 * dt);
    const innovation = Math.hypot(q.x - st.pos.x, q.y - st.pos.y);
    if (f.heading !== null) { const d = 0.5 * wrap180(f.heading - this.H); this.H = wrap360(this.H + d); this.h0 = wrap360(this.h0 + d); }
    // Gate: if IMU and camera disagree by more than 3 combined standard deviations, the IMU estimate is not credible; take the camera.
    if (innovation > 3 * Math.sqrt(sT * sT + f.sigma * f.sigma)) {
      this.set({ pos: q, trail: [...st.trail, q].slice(-MAX_TRAIL), sigma: f.sigma, clamped: false, heading: this.H, headingSrc: f.heading !== null ? "IMU corrected by camera" : st.headingSrc });
      return { kind: "reacquire", gain: 1, innovation };
    }
    const gain = (sT * sT) / (sT * sT + f.sigma * f.sigma);
    const p = { x: st.pos.x + gain * (q.x - st.pos.x), y: st.pos.y + gain * (q.y - st.pos.y) };
    this.set({ pos: p, trail: [...st.trail, p].slice(-MAX_TRAIL), sigma: Math.sqrt((sT * sT * f.sigma * f.sigma) / (sT * sT + f.sigma * f.sigma)), clamped: false, heading: this.H, headingSrc: f.heading !== null ? "IMU corrected by camera" : st.headingSrc });
    return { kind: "blend", gain, innovation };
  }
  /**
   * VISION UPDATE (hybrid mode). Every camera fix, including optical-flow ones, drives the position directly. The IMU only fills the
   * gaps (camera lost / covered / off), so there is no more "hybrid does not move while sliding".
   * Jitter is smoothed, but a big disagreement snaps to the camera. The camera heading is also pushed into the IMU heading, so the
   * gyroscope keeps the SAME floor frame as the camera while the camera is working.
   */
  visionUpdate(f: { pos: Pt; sigma: number; heading: number | null; z: number }) {
    const st = this.st, now = performance.now();
    if (st.status === "paused") return;
    if (!Number.isFinite(f.pos.x) || !Number.isFinite(f.pos.y)) return; // never let a bad camera number reach the map
    const q = clampToFloor(st.cfg, f.pos), ranOff = q.x !== f.pos.x || q.y !== f.pos.y;
    this.visionAt = now; this.vx = 0; this.vy = 0;
    if (st.status === "not-calibrated" && !st.busy || !st.pos) {
      this.a0 = this.al; this.c0 = null; this.h0 = f.heading ?? st.startHeading; this.H = this.h0; this.lastG = 0;
      this.baseInit = false; this.sm = 0; this.above = false; this.wMax = -1e9; this.wMin = 1e9; this.sigmaT = now;
      this.set({ status: "tracking", pos: q, heading: this.H, headingSrc: "camera", compassUsed: false, trail: [q], steps: 0, distance: 0, sigma: f.sigma, clamped: ranOff, returnCheck: null, z: f.z, visionOk: true,
        msg: `Following the camera: X ${q.x.toFixed(0)}, Y ${q.y.toFixed(0)} mm. The IMU takes over only if the camera loses the floor.` });
      return;
    }
    const d = Math.hypot(q.x - st.pos.x, q.y - st.pos.y), a = d > 150 ? 1 : 0.65;
    const p = { x: st.pos.x + a * (q.x - st.pos.x), y: st.pos.y + a * (q.y - st.pos.y) };
    let heading = st.heading;
    if (f.heading !== null) { const dh = wrap180(f.heading - this.H) * (Math.abs(wrap180(f.heading - this.H)) > 40 ? 1 : 0.5); this.H = wrap360(this.H + dh); this.h0 = wrap360(this.h0 + dh); heading = this.H; }
    const tr = st.trail, last = tr[tr.length - 1], moved = !last || Math.hypot(last.x - p.x, last.y - p.y) > 5;
    this.set({ pos: p, heading, headingSrc: f.heading !== null ? "camera + gyroscope" : st.headingSrc, trail: moved ? [...tr, p].slice(-MAX_TRAIL) : tr, sigma: f.sigma, clamped: ranOff, z: st.z === null ? f.z : st.z + 0.4 * (f.z - st.z), visionOk: true, speed: 0 });
  }
  /** Called by the fusion layer when the camera has / has not got a usable fix. While vision is OK, IMU motion increments are ignored. */
  setVisionOk(ok: boolean) {
    if (this.st.visionOk === ok) return; // the fusion layer calls this every 200 ms; zeroing the velocity on EVERY call kept IMU sliding from ever building up speed, so the map never moved
    this.set({ visionOk: ok, msg: ok ? this.st.msg : "Camera lost the floor: the IMU continues from the last camera position until it is found again." });
    if (!ok) { this.vx = 0; this.vy = 0; }
  }

  recordReturnCheck() {
    const { pos, start, steps } = this.st;
    if (!pos || this.st.status === "not-calibrated") return;
    const dx = pos.x - start.x, dy = pos.y - start.y;
    this.set({ returnCheck: { dx, dy, dist: Math.hypot(dx, dy), steps, at: new Date().toLocaleTimeString() } });
  }

  /* ---- sensor input ---- */
  private onSample(s: Sample) {
    if (this.st.status === "not-calibrated" && !this.st.busy) { if (s.k === "ori") this.trackAttitude(s); return; }
    if (s.k === "ori") this.onOri(s);
    else if (s.k === "gyro") this.onGyro(s);
    else if (s.k === "cmp") this.onCmp(s);
    else if (s.k === "acc") this.onAcc(s);
  }
  private trackAttitude(s: Sample) { this.al = s.v[0]; this.be = s.v[1] ?? 0; this.ga = s.v[2] ?? 0; }
  private emitHeading(t: number, src: string) {
    if (t - this.lastEmit < 100) return;
    this.lastEmit = t; this.set({ heading: this.H, headingSrc: src });
  }
  private onOri(s: Sample) {
    if (s.v[0] === null) return;
    this.al = s.v[0]; this.be = s.v[1] ?? 0; this.ga = s.v[2] ?? 0;
    if (this.a0 === null || this.st.status === "not-calibrated") return;
    if (!this.flat()) { this.emitHeading(s.t, "held (phone not flat)"); return; }
    const ho = this.h0 + wrap180(this.a0 - s.v[0]); // alpha grows counter-clockwise; heading grows clockwise
    this.H = wrap360(this.H + 0.03 * wrap180(ho - this.H));
    this.emitHeading(s.t, this.c0 !== null ? "gyroscope + orientation + compass" : "gyroscope + orientation");
  }
  private onGyro(s: Sample) {
    { const k = manager.unit("gyro") === "rad/s" ? 57.29578 : 1; this.gyroMag = Math.hypot(s.v[0] ?? 0, s.v[1] ?? 0, s.v[2] ?? 0) * k; }
    if (this.st.status === "not-calibrated" || s.v[2] === null) return;
    const dt = (s.t - this.lastG) / 1000; this.lastG = s.t;
    if (dt <= 0 || dt > 0.2 || !this.flat()) return;
    const dps = manager.unit("gyro") === "rad/s" ? s.v[2] * 57.29578 : s.v[2]; // rate about the phone's Z axis, counter-clockwise positive
    this.H = wrap360(this.H - dps * dt);
  }
  private onCmp(s: Sample) {
    if (this.c0 === null || s.v[0] === null || this.st.status === "not-calibrated" || !this.flat()) return;
    const hc = this.h0 + wrap180(s.v[0] - this.c0);
    const diff = wrap180(hc - this.H);
    if (Math.abs(diff) < 30) { this.H = wrap360(this.H + 0.01 * diff); if (!this.st.compassUsed) this.set({ compassUsed: true }); } // large disagreements are treated as magnetic disturbance
  }
  /**
   * SLIDING dead reckoning (IMU only, used while the camera does not have the floor): linear acceleration in the phone frame is rotated into
   * the floor frame with the heading, integrated to velocity and position. Drift is bounded by (1) zero-velocity updates whenever the phone is
   * still (low acceleration AND low rotation for 0.25 s), (2) a velocity leak, and (3) a speed cap. It is good for a short slide, not for minutes.
   */
  private onSlide(s: Sample) {
    const st = this.st; if (!st.pos) return;
    let ax = s.v[0] ?? 0, ay = s.v[1] ?? 0;
    const dt = Math.min(0.1, Math.max(0, (s.t - this.lastA) / 1000)); this.lastA = s.t; if (dt <= 0) return;
    // DeviceMotion often supplies acceleration INCLUDING gravity. Estimate gravity/bias
    // with a time-based low-pass (the previous fixed 0.02/sample was far too sluggish).
    if (s.kind.includes("gravity included") || !this.lpInit) {
      if (!this.lpInit) { this.lpX = ax; this.lpY = ay; this.lpInit = true; }
      const alpha = dt / (0.65 + dt);
      this.lpX += alpha * (ax - this.lpX); this.lpY += alpha * (ay - this.lpY);
      ax -= this.lpX; ay -= this.lpY;
    }
    // Stationary floor-phone noise is learned as a small bias; reset on calibration.
    const mag = Math.hypot(ax, ay);
    if (mag < 0.22 && this.gyroMag < 5) this.stillMs += dt * 1000; else this.stillMs = 0;
    if (this.stillMs > 250) { this.vx = 0; this.vy = 0; if (st.speed) this.set({ speed: 0 }); return; }
    const th = (this.H * Math.PI) / 180, aE = ay * Math.sin(th) + ax * Math.cos(th), aN = ay * Math.cos(th) - ax * Math.sin(th); // phone frame -> floor (X right, Y up), m/s²
    this.vx = (this.vx + aE * 1000 * dt) * (1 - SLIDE_LEAK * dt); this.vy = (this.vy + aN * 1000 * dt) * (1 - SLIDE_LEAK * dt); // mm/s with gentle leak
    const sp = Math.hypot(this.vx, this.vy); if (sp > 2000) { this.vx *= 2000 / sp; this.vy *= 2000 / sp; }
    if (sp < 5) return;
    const rx = st.pos.x + this.vx * dt, ry = st.pos.y + this.vy * dt, p = clampToFloor(st.cfg, { x: rx, y: ry }), hitX = p.x !== rx, hitY = p.y !== ry;
    if (hitX) this.vx = 0; // the phone cannot slide through the edge of the floor: stop that velocity component instead of letting it wind up
    if (hitY) this.vy = 0;
    const tr = st.trail, last = tr[tr.length - 1], moved = !last || Math.hypot(last.x - p.x, last.y - p.y) > 5;
    this.set({ pos: p, clamped: hitX || hitY, trail: moved ? [...tr, p].slice(-MAX_TRAIL) : tr, distance: st.distance + Math.hypot(this.vx, this.vy) * dt, speed: sp, sigma: Math.sqrt((st.sigma ?? START_SIGMA) ** 2 + (PROCESS_NOISE * 2) ** 2 * dt) });
  }
  private onAcc(s: Sample) {
    const st = this.st;

    // In hybrid mode, do not double-apply movement while a fresh camera pose
    // is actively correcting the same position.
    if (st.visionOk && performance.now() - this.visionAt < 800) return;

    // Sliding mode is intentionally separate: accelerometer integration is
    // only a short-term estimate and will drift without camera corrections.
    if (st.status === "tracking" && st.mode === "sliding" && st.pos) {
      this.onSlide(s);
      return;
    }

    if (st.status !== "tracking" || st.mode !== "walking" || !st.pos) return;

    // Reject incomplete or invalid samples rather than turning null into zero.
    const [x, y, z] = s.v;
    if (![x, y, z].every((v) => typeof v === "number" && Number.isFinite(v))) return;

    // Magnitude is orientation-independent for a phone carried in the hand.
    const magnitude = Math.hypot(x as number, y as number, z as number);

    // Initialise the slow baseline on the first sample after calibration/start.
    if (!this.baseInit) {
      this.base = magnitude;
      this.baseInit = true;
      this.sm = 0;
      this.above = false;
      this.wMax = -1e9;
      this.wMin = 1e9;
      return;
    }

    // Remove gravity/constant acceleration offset and smooth high-frequency noise.
    // The coefficient is sample-based and works with typical 30–100 Hz phone data.
    this.base += 0.02 * (magnitude - this.base);
    const dynamic = magnitude - this.base;
    this.sm += 0.30 * (dynamic - this.sm);

    this.wMax = Math.max(this.wMax, this.sm);
    this.wMin = Math.min(this.wMin, this.sm);

    // Hysteresis: a step is armed again only after the signal falls below
    // the release threshold. This avoids counting one impact multiple times.
    if (this.above && this.sm <= STEP_RELEASE_THRESHOLD) this.above = false;

    const crossed = !this.above && this.sm >= STEP_THRESHOLD;
    const intervalOk = s.t - this.lastStep >= STEP_MIN_GAP_MS;
    if (!crossed || !intervalOk) return;

    this.above = true;
    const previousStep = this.lastStep;
    this.lastStep = s.t;

    const amplitude = Math.max(0.5, this.wMax - this.wMin);
    this.wMax = -1e9;
    this.wMin = 1e9;

    // Step length is a user-calibrated nominal stride with a deliberately
    // narrow amplitude adjustment; this remains dead reckoning, not ground truth.
    const L = st.stepLen * clamp(
      Math.pow(amplitude / REF_AMPLITUDE, 0.25),
      0.7,
      1.3
    );

    const headingRad = (this.H * Math.PI) / 180;
    const nx = st.pos.x + L * Math.sin(headingRad);
    const ny = st.pos.y + L * Math.cos(headingRad);
    const p = {
      x: clamp(nx, 0, st.cfg.roomL),
      y: clamp(ny, 0, st.cfg.roomB)
    };

    const sigma = Math.sqrt(
      (st.sigma ?? START_SIGMA) ** 2 + (0.15 * L) ** 2
    ) + 0.05 * L;

    this.sigmaT = performance.now();
    this.set({
      pos: p,
      trail: [...st.trail, p].slice(-MAX_TRAIL),
      steps: st.steps + 1,
      distance: st.distance + L,
      sigma,
      clamped: p.x !== nx || p.y !== ny,
      heading: this.H,
      speed: previousStep > 0 ? L / ((s.t - previousStep) / 1000) : 0
    });
  }
}

export const tracker = new Tracker();
