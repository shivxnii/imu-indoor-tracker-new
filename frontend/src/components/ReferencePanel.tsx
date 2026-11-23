import { useState, useSyncExternalStore } from "react";
import { manager } from "../sensors/sensorManager";
import { useSensors } from "../sensors/useSensors";
import { tracker } from "../tracking/tracker";
import { refStore } from "../tracking/reference";
import { modeStore } from "../tracking/mode";
import { deltaInfo } from "../tracking/derive";
import { useDisplay } from "../tracking/fusion";

const f0 = (v: number) => v.toFixed(0);

/* Phone-side controls for the first milestone: set the reference (default X 600, Y 600 = the + of the four tiles), then move and read the change. */
export default function ReferencePanel() {
  const t = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot);
  const r = useSyncExternalStore(refStore.subscribe, refStore.getSnapshot);
  const snap = useSensors(), d = useDisplay();
  const [walkDist, setWalkDist] = useState(3000), [walkFrom, setWalkFrom] = useState<number | null>(null);
  const del = deltaInfo(t.start, d.pos, d.view.trail), mode = modeStore.getSnapshot();
  const sliding = d.mode === "camera" || t.mode === "sliding";
  const finishWalk = () => { if (walkFrom === null) return; const n = t.steps - walkFrom; if (n >= 3 && walkDist > 0) tracker.setStepLen(Math.round(walkDist / n)); setWalkFrom(null); };
  return (
    <div style={{ margin: "10px 0", padding: 12, border: "1px solid var(--line)", borderRadius: 6 }}>
      <h2 style={{ marginTop: 0 }}>Reference point and movement</h2>
      <p className="note">Place the phone flat on the <b>+</b> where the four tiles meet (top edge facing +Y), then press <b>Set reference point</b>.</p>
      <div className="row">
        <label className="inline">Reference X <input type="number" style={{ width: 80 }} value={t.start.x} onChange={(e) => tracker.setStart({ x: Number(e.target.value), y: t.start.y })} /> mm</label>
        <label className="inline">Y <input type="number" style={{ width: 80 }} value={t.start.y} onChange={(e) => tracker.setStart({ x: t.start.x, y: Number(e.target.value) })} /> mm</label>
        <button className="alt" onClick={() => tracker.setStart({ x: 600, y: 600 })}>Use + intersection (600, 600)</button>
      </div>
      <div className="row">
        <button className={sliding ? "" : "alt"} onClick={() => { modeStore.set("camera"); tracker.setMode("sliding"); }}>Phone sliding on floor (camera)</button>
        <button className={!sliding ? "" : "alt"} onClick={() => { modeStore.set("imu"); tracker.setMode("walking"); }}>Phone carried while walking (steps)</button>
        {!snap.running && <button className="alt" onClick={() => manager.start()}>Start sensors</button>}
      </div>
      <div className="row">
        <button onClick={() => refStore.setReference()}>SET REFERENCE POINT</button>
        <button className="alt" disabled={!r.snap} onClick={() => refStore.startTracking()}>Start tracking</button>
        <button className="alt" disabled={!r.snap || r.paused} onClick={() => refStore.pause(d.pos)}>Pause</button>
        <button className="alt" disabled={!r.paused} onClick={() => refStore.resume()}>Resume</button>
        <button className="alt" disabled={!r.snap} onClick={() => refStore.resetToReference()}>Reset to reference</button>
        <button className="alt" onClick={() => refStore.recalibrate()}>Recalibrate</button>
        <button className="alt" onClick={() => refStore.clearTrail()}>Clear movement trail</button>
      </div>
      {r.msg && <p className="note">{r.msg}</p>}
      <table><tbody>
        <tr><td>Starting X / Y</td><td>{f0(t.start.x)} / {f0(t.start.y)} mm {r.snap ? "(reference set)" : "(reference not set yet)"}</td></tr>
        <tr><td>Current estimated X / Y</td><td><b>{d.pos ? `${f0(d.pos.x)} / ${f0(d.pos.y)} mm` : "–"}</b></td></tr>
        <tr><td>Delta X / Delta Y</td><td>{del ? `${del.dx >= 0 ? "+" : ""}${f0(del.dx)} / ${del.dy >= 0 ? "+" : ""}${f0(del.dy)} mm` : "–"}</td></tr>
        <tr><td>Direction of movement</td><td>{del ? `${del.dir}${del.bearing === null ? "" : `, ${f0(del.bearing)}° from +Y, clockwise`}` : "–"}</td></tr>
        <tr><td>Distance from reference / path travelled</td><td>{del ? `${f0(del.straight)} mm / ${f0(del.path)} mm (path includes jitter)` : "–"}</td></tr>
        <tr><td>Current tile</td><td>{d.zone ? `${d.zone.id} (Zone ${d.zone.zone})` : d.outside ? "outside the floor" : "–"}</td></tr>
        <tr><td>Position source</td><td>{d.source}</td></tr>
        <tr><td>Tracking status</td><td className={d.lost ? "bad" : ""}>{d.lost ? "TRACKING LOST: position held, not invented" : r.paused ? "paused" : d.trackStatus}</td></tr>
        <tr><td>Uncertainty</td><td>{d.sigma === null ? "not calculated" : `±${f0(d.sigma)} mm (model estimate, not a measured accuracy)`}</td></tr>
      </tbody></table>
      {!sliding && <div className="row">
        <span className="note">Walking step length: <b>{t.stepLen} mm</b>. Calibrate it: press Start walk, walk a known distance, enter it, press Finish.</span>
        <label className="inline"><input type="number" style={{ width: 80 }} value={walkDist} onChange={(e) => setWalkDist(Number(e.target.value))} /> mm</label>
        <button className="alt" disabled={t.status !== "tracking" || walkFrom !== null} onClick={() => setWalkFrom(t.steps)}>Start walk</button>
        <button className="alt" disabled={walkFrom === null} onClick={finishWalk}>Finish walk{walkFrom !== null ? ` (${t.steps - walkFrom} steps)` : ""}</button>
      </div>}
      {sliding && <p className="note">Sliding mode tracks the floor with the camera (optical flow on the locked grid). It needs visible floor texture or grout, can drift, and reports LOST when it cannot track. Step counting is not used. Mode: {mode}.</p>}
    </div>
  );
}
