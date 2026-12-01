import { useMemo, useSyncExternalStore } from "react";
import { tracker, TState } from "./tracker";
import { vision, CamFix, VisionState } from "../vision/engine";
import { camera } from "../camera/cameraManager";
import { Mode, modeStore } from "./mode";
import { Pt, TileHit, clampToFloor, onFloor, tileAt } from "./grid";
import { refStore, RefState } from "./reference";

/*
 * FUSION / DISPLAY LAYER
 *  IMU mode    : shows the IMU engine only (steps while walking, integrated acceleration with zero-velocity updates while sliding).
 *  Camera mode : shows the camera pose only (registered markers, manual/auto-locked tile grid, optical flow). Smoothed here so the map does not jitter.
 *  Hybrid mode : EVERY camera fix (marker, manual/auto grid, optical flow) drives the position and heading; the IMU keeps the same floor frame
 *                (its heading is pulled to the camera) and takes over alone only while the camera has no fix (covered, blurred, off).
 *                Before this change optical-flow fixes were ignored in hybrid mode, so a slid phone did not move on the map at all.
 * Every update is logged with its source (IMU, Camera or Hybrid).
 * FLOOR LIMIT: whatever the source, the displayed position and trail are held on the floor rectangle, so a drifting estimate can never leave the 3D/2D map.
 *  When the raw estimate ran past the edge, the position is shown at the edge and the zone reads "outside the floor" (view.clamped is true).
 */
export type Src = "IMU" | "Camera" | "Hybrid";
export interface LogEntry { t: number; src: Src; text: string }
export interface CamSmooth { pos: Pt; heading: number; z: number; at: number }
export interface FusionState { lastSrc: Src | null; lastAt: number; counts: Record<Src, number>; log: LogEntry[]; lastGain: number | null; cam: CamSmooth | null }

const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const wrap360 = (d: number) => ((d % 360) + 360) % 360;
const FRESH_MS = 700; // a camera fix older than this no longer counts as "the camera has the floor"

class Fusion {
  private st: FusionState = { lastSrc: null, lastAt: 0, counts: { IMU: 0, Camera: 0, Hybrid: 0 }, log: [], lastGain: null, cam: null };
  private listeners = new Set<() => void>(); private lastFixId = 0; private lastSteps = 0;
  constructor() {
    vision.subscribe(() => this.onVision()); tracker.subscribe(() => this.onTracker());
    modeStore.subscribe(() => { this.lastSteps = tracker.getSnapshot().steps; this.st = { ...this.st, cam: null }; this.watch(); });
    if (typeof window !== "undefined") window.setInterval(() => this.watch(), 200);
  }
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getSnapshot = () => this.st;
  private emit() { this.listeners.forEach((l) => l()); }
  private push(src: Src, text: string, gain: number | null = this.st.lastGain) {
    const t = Date.now(), counts = { ...this.st.counts, [src]: this.st.counts[src] + 1 };
    // camera/hybrid fixes arrive ~10 times a second: count every one, but list at most one per second
    const dup = src !== "IMU" && this.st.log[0]?.src === src && t - this.st.log[0].t < 1000;
    const log = dup ? this.st.log : [{ t, src, text }, ...this.st.log].slice(0, 8);
    this.st = { ...this.st, lastSrc: src, lastAt: t, counts, log, lastGain: gain }; this.emit();
  }
  clear() { this.st = { ...this.st, lastSrc: null, lastAt: 0, counts: { IMU: 0, Camera: 0, Hybrid: 0 }, log: [], lastGain: null }; this.emit(); }
  /** Does the camera currently have a usable fix? */
  cameraHasFloor(): boolean { const v = vision.getSnapshot(), f = v.fix; return camera.getSnapshot().status === "live" && !!f && !v.lost && Date.now() - f.t < FRESH_MS; }
  private watch() { // tells the IMU engine whether the camera is driving the position (hybrid only)
    const mode = modeStore.getSnapshot(); tracker.setVisionOk(mode === "hybrid" && this.cameraHasFloor());
  }
  private onTracker() {
    const mode = modeStore.getSnapshot(), s = tracker.getSnapshot();
    if (s.steps > this.lastSteps && mode !== "camera") this.push("IMU", `step ${s.steps} (IMU dead reckoning)`);
    this.lastSteps = s.steps;
  }
  private onVision() {
    const v = vision.getSnapshot(), fix = v.fix; if (!fix || fix.id === this.lastFixId) return;
    this.lastFixId = fix.id;
    if (refStore.getSnapshot().paused) return;
    const mode = modeStore.getSnapshot(), off = refStore.camOffset();
    const how = fix.source === "marker" ? `${fix.nMarkers} marker${fix.nMarkers > 1 ? "s" : ""}` : fix.source === "manual" ? "tile grid" : "optical flow";
    const m = { x: fix.phone.x + off.x, y: fix.phone.y + off.y };
    // smoothed camera pose (camera mode display): light low-pass, snaps on a big jump
    const prev = this.st.cam, a = !prev || Math.hypot(m.x - prev.pos.x, m.y - prev.pos.y) > 200 ? 1 : 0.7;
    const cam: CamSmooth = prev ? { pos: { x: prev.pos.x + a * (m.x - prev.pos.x), y: prev.pos.y + a * (m.y - prev.pos.y) }, heading: wrap360(prev.heading + 0.6 * wrap180(fix.heading - prev.heading)), z: prev.z + 0.4 * (fix.cam.z - prev.z), at: Date.now() } : { pos: m, heading: fix.heading, z: fix.cam.z, at: Date.now() };
    this.st = { ...this.st, cam };
    if (mode === "camera") { if (fix.id % 5 === 0 || fix.source !== "flow") this.push("Camera", `${how} → X ${m.x.toFixed(0)}, Y ${m.y.toFixed(0)}, Z ${fix.cam.z.toFixed(0)} mm`); else this.emit(); return; }
    if (mode === "hybrid") {
      const first = tracker.getSnapshot().status === "not-calibrated";
      tracker.visionUpdate({ pos: m, sigma: fix.sigma, heading: fix.heading, z: fix.cam.z });
      if (first) this.push("Camera", `initialised from ${how}: X ${m.x.toFixed(0)}, Y ${m.y.toFixed(0)} mm`, 1);
      else if (fix.source !== "flow" || fix.id % 5 === 0) this.push("Hybrid", `${how} drives the position (IMU keeps heading in the same frame)`, fix.source === "flow" ? 0.65 : 1);
      else this.emit();
    }
  }
}
export const fusion = new Fusion();

export interface Display {
  mode: Mode; view: TState; pos: Pt | null; heading: number | null; z: number | null; zone: TileHit | null; outside: boolean;
  source: string; sourceNote: string; sigma: number | null; quality: string; lost: boolean; cameraStatus: string; imuStatus: string; trackStatus: string;
}

export function useDisplay(): Display {
  const t = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot);
  const v = useSyncExternalStore(vision.subscribe, vision.getSnapshot);
  const f = useSyncExternalStore(fusion.subscribe, fusion.getSnapshot);
  const c = useSyncExternalStore(camera.subscribe, camera.getSnapshot);
  const mode = useSyncExternalStore(modeStore.subscribe, modeStore.getSnapshot);
  const r = useSyncExternalStore(refStore.subscribe, refStore.getSnapshot);
  return useMemo(() => build(mode, t, v, f.lastSrc, f.cam, c.status, c.error, r), [r, mode, t, v.fix, v.lost, v.trail, v.anchor, v.flowOn, v.running, f.lastSrc, f.cam, c.status, c.error]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Non-hook version of useDisplay(): used by the phone-to-laptop sender. */
export function getDisplay(): Display {
  const c = camera.getSnapshot(), f = fusion.getSnapshot();
  return build(modeStore.getSnapshot(), tracker.getSnapshot(), vision.getSnapshot(), f.lastSrc, f.cam, c.status, c.error, refStore.getSnapshot());
}

function build(mode: Mode, t: TState, v: VisionState, last: Src | null, sm: CamSmooth | null, camStatus: string, camErr: string, ref: RefState): Display {
  const fix: CamFix | null = v.fix;
  const camLive = camStatus === "live";
  const cameraStatus = camStatus === "live" ? (v.lost ? "live — tracking LOST" : v.anchor ? `live — ${v.fix?.source === "flow" ? "optical flow (drifting)" : v.fix?.source === "manual" ? "tile-grid fix" : "marker fix"}` : "live — no fix yet") : camStatus === "starting" ? "starting…" : camStatus === "error" ? `error: ${camErr}` : "off";
  const imuStatus = { "not-calibrated": "not calibrated", ready: "calibrated", tracking: "tracking", paused: "paused" }[t.status];
  let view = t, pos: Pt | null = t.pos, heading = t.heading, sigma = t.sigma, source = "none", note = "", quality = "–", lost = false, trackStatus = imuStatus, z: number | null = t.z;
  if (mode === "imu") {
    source = !t.pos ? "none" : t.mode === "sliding" ? "IMU (integrated acceleration, zero-velocity corrected)" : t.steps ? "IMU (start point + detected steps, unvalidated)" : "IMU (declared start point)";
    note = "Camera is ignored in this mode."; z = null;
  } else if (mode === "camera") {
    const off = ref.camOff ?? { x: 0, y: 0 }, shift = (p: Pt) => ({ x: p.x + off.x, y: p.y + off.y });
    pos = fix ? (ref.paused && ref.held ? ref.held : sm ? sm.pos : shift(fix.phone)) : null; heading = fix ? (sm ? sm.heading : fix.heading) : null; sigma = fix?.sigma ?? null; lost = !!fix && v.lost; z = fix ? (sm ? sm.z : fix.cam.z) : null;
    source = !fix ? "none" : ref.camOff && !lost ? "Camera (relative to the reference point" + (fix.source === "flow" ? ", optical flow — drifts)" : ")") : lost ? "Camera — LOST, holding last fix" : fix.source === "marker" ? "Camera (registered marker)" : fix.source === "manual" ? "Camera (tile grid)" : "Camera (optical flow — drifts)";
    note = !camLive ? "Start the camera." : !fix ? "Waiting for a registered marker or a locked tile grid." : fix.source === "flow" ? "Absolute scale and position come from the last anchor; detected grout lines correct the drift." : "";
    trackStatus = !camLive ? "camera off" : !fix ? "no fix" : lost ? "lost" : ref.paused ? "paused" : "tracking";
    view = { ...t, pos, heading, z, trail: ref.camOff ? v.trail.map(shift) : v.trail, sigma, status: fix ? "tracking" : "not-calibrated", clamped: false, mode: "walking" };
    quality = fix ? (fix.rmsPx !== null ? `marker fit error ${fix.rmsPx.toFixed(2)} px, ${fix.nMarkers} marker(s)` : fix.source === "flow" ? `${fix.inliers ?? 0} flow inliers; ${v.gridFix.lines ? `${v.gridFix.lines} grout line(s) correcting drift` : "no grout line in view"}` : "locked tile grid (exact fit, no redundancy)") : "–";
  } else {
    lost = camLive && v.anchor !== null && (v.lost || (!!fix && Date.now() - fix.t > FRESH_MS));
    source = !t.pos ? "none" : t.visionOk && !lost ? "Hybrid (camera drives position, IMU keeps heading)" : last === "IMU" ? "IMU (camera has no fix)" : "Hybrid (waiting for the camera)";
    note = !camLive ? "Camera is off, so this is IMU only." : lost ? "Camera lost the floor: the IMU continues alone and will drift until the camera finds the tiles again." : "";
    trackStatus = !t.pos ? "waiting for first camera fix" : lost ? "camera lost, IMU only" : "tracking";
    quality = fix ? `${fix.source === "flow" ? `flow, ${fix.inliers ?? 0} inliers` : fix.source === "manual" ? "tile grid" : `${fix.nMarkers} marker(s)`}${v.gridFix.lines ? `, ${v.gridFix.lines} grout line(s)` : ""}` : "–";
  }
  // Floor limit (see the header). IMU/hybrid positions are already held by the tracker; the camera position comes straight from the vision engine, so it is held here.
  const ranOff = !!pos && (!onFloor(t.cfg, pos) || (mode !== "camera" && t.clamped));
  if (pos) pos = clampToFloor(t.cfg, pos);
  if (mode === "camera") view = { ...view, pos, clamped: ranOff, trail: view.trail.map((p) => clampToFloor(t.cfg, p)) };
  const zone = pos && !ranOff ? tileAt(t.cfg, pos.x, pos.y) : null;
  return { mode, view, pos, heading, z, zone, outside: !!pos && !zone, source, sourceNote: note, sigma, quality, lost, cameraStatus, imuStatus, trackStatus };
}
