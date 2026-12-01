import { manager, Vec } from "../sensors/sensorManager";
import { tracker } from "./tracker";
import { vision } from "../vision/engine";
import { Pt } from "./grid";

/*
 * REFERENCE POINT (default X 600, Y 600 mm = the + where the four tiles meet) and relative movement.
 * "Set reference point" does three things:
 *   1. stores the sensor values at that instant (accelerometer, gyroscope, orientation, compass) as the reference snapshot;
 *   2. calibrates the IMU engine at the reference (needs sensors running and the phone still and flat);
 *   3. if a locked floor grid and a camera fix exist, stores camOff = reference − camera-estimated position. From then on the camera
 *      position shown is  reference + (camera position now − camera position at the reference), so only the camera's RELATIVE
 *      movement matters and fixed errors (grid placement, assumed focal length) cancel.
 */
export interface RefSnap { at: number; acc: Vec | null; gyro: Vec | null; ori: Vec | null; cmp: Vec | null; camera: boolean; imu: boolean; gridLocked: boolean }
export interface RefState { camOff: Pt | null; snap: RefSnap | null; paused: boolean; held: Pt | null; msg: string }

class RefStore {
  private st: RefState = { camOff: null, snap: null, paused: false, held: null, msg: "" };
  private ls = new Set<() => void>();
  constructor() {
    manager.subscribe(() => { void this.autoStart(); });
    let locked = false;
    vision.subscribe(() => { const now = vision.getSnapshot().calib.phase === "locked"; if (locked && !now && this.st.camOff) this.set({ camOff: null, snap: this.st.snap ? { ...this.st.snap, gridLocked: false } : null, msg: "Floor calibration changed, so the camera reference was cleared. Press Set reference point again." }); locked = now; });
  }
  /**
   * AUTO-START: turning the sensors on is enough. When accelerometer + orientation are live and the IMU is not calibrated yet, calibrate at the reference
   * point (phone still and flat for 2 s) and start tracking, so position/telemetry appear without pressing anything else. If calibration is refused (phone
   * moving or tilted) it retries every few seconds, up to 6 times; the manual buttons still work. Turning the sensors off re-arms it.
   */
  private autoBusy = false; private autoTries = 0; private autoAt = 0;
  private async autoStart() {
    if (!manager.isRunning()) { this.autoTries = 0; return; }
    if (this.autoBusy || this.autoTries >= 6 || Date.now() - this.autoAt < 4000) return;
    const t = tracker.getSnapshot(); if (t.status !== "not-calibrated" || t.busy) return;
    const views = manager.getSnapshot().views, live = (k: string) => views.find((x) => x.key === k)?.tone === "ok";
    if (!(live("acc") && live("ori"))) return;
    this.autoBusy = true; this.autoTries++;
    try {
      await this.setReference();
      if (tracker.getSnapshot().status === "ready") { this.startTracking(); this.autoTries = 99; } // once per sensor session: a later manual "Recalibrate" is respected
    } finally { this.autoBusy = false; this.autoAt = Date.now(); }
  }
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  getSnapshot = () => this.st;
  private set(p: Partial<RefState>) { this.st = { ...this.st, ...p }; this.ls.forEach((l) => l()); }
  offset(): Pt { return this.st.camOff ?? { x: 0, y: 0 }; }
  camOffset(): Pt { return this.offset(); }

  async setReference() {
    const ref = tracker.getSnapshot().start, v = vision.getSnapshot(), views = manager.getSnapshot().views, val = (k: string) => views.find((x) => x.key === k)?.v ?? null;
    const fix = v.fix, camOk = v.calib.phase === "locked" && !!fix && !v.lost;
    const snap: RefSnap = { at: Date.now(), acc: val("acc"), gyro: val("gyro"), ori: val("ori"), cmp: val("cmp"), camera: camOk, imu: false, gridLocked: v.calib.phase === "locked" };
    if (camOk) vision.resetTrail();
    const camOff = camOk ? { x: ref.x - fix!.phone.x, y: ref.y - fix!.phone.y } : null;
    tracker.setStart(ref);
    const msgs: string[] = [];
    if (manager.isRunning()) {
      if (tracker.getSnapshot().status === "not-calibrated") { await tracker.calibrate(); snap.imu = tracker.getSnapshot().status === "ready"; } else { tracker.resetPosition(); snap.imu = true; }
      msgs.push(snap.imu ? "IMU calibrated at the reference." : "IMU was not calibrated: " + tracker.getSnapshot().msg);
    } else msgs.push("Sensors are off, so the IMU was not calibrated (start the sensors for IMU/hybrid/walking).");
    msgs.push(camOk ? `Camera reference stored (grid locked, camera fix at X ${fix!.phone.x.toFixed(0)}, Y ${fix!.phone.y.toFixed(0)} mm before offset).` : "No locked floor grid with a live camera fix, so the camera reference was NOT stored. Calibrate the floor first.");
    this.set({ camOff, snap, paused: false, held: null, msg: `Reference X ${ref.x}, Y ${ref.y} mm. ` + msgs.join(" ") });
  }
  startTracking() { this.set({ paused: false, held: null }); tracker.startTracking(); }
  pause(held: Pt | null) { this.set({ paused: true, held }); tracker.pause(); }
  resume() { this.set({ paused: false, held: null }); tracker.resume(); }
  /** Put the estimate back on the reference point and restart the trail. The camera offset is recomputed from the current camera fix. */
  resetToReference() {
    const ref = tracker.getSnapshot().start, v = vision.getSnapshot(), fix = v.fix;
    vision.resetTrail(); tracker.clearTrail();
    if (v.calib.phase === "locked" && fix && !v.lost) this.set({ camOff: { x: ref.x - fix.phone.x, y: ref.y - fix.phone.y }, paused: false, held: null, msg: "Position reset: the phone's current place is now the reference." });
    else this.set({ paused: false, held: null, msg: "Position reset to the reference (no camera fix to re-anchor)." });
    if (tracker.getSnapshot().status !== "not-calibrated") tracker.resetPosition();
  }
  clearTrail() { vision.resetTrail(); tracker.clearTrail(); }
  recalibrate() { tracker.recalibrate(); this.set({ camOff: null, snap: null, paused: false, held: null, msg: "Recalibrating: redo the floor corners, then Set reference point." }); if (vision.getSnapshot().calib.phase === "locked") vision.editCalib(); else if (vision.getSnapshot().running) vision.beginCalib(); }
}
export const refStore = new RefStore();
