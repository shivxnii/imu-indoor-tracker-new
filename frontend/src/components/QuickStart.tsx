import { useState } from "react";
import { manager } from "../sensors/sensorManager";
import { useSensors } from "../sensors/useSensors";
import { tracker } from "../tracking/tracker";
import { useTracker } from "../tracking/useTracker";
import { refStore } from "../tracking/reference";
import { modeStore } from "../tracking/mode";
import { useDisplay } from "../tracking/fusion";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const c1 = (mm: number) => (mm / 10).toFixed(1);
const live = (k: string) => manager.getSnapshot().views.find((v) => v.key === k)?.tone === "ok";

/*
 * One-tap accelerometer tracking for the phone. It does, in order: IMU mode + sliding movement, start the sensors, wait for live readings,
 * set the floor centre (X 600, Y 600 mm = 60 cm / 60 cm) as the reference point, calibrate (phone still for 2 s), start tracking.
 * "Zero here" makes the phone's current spot the new reference, so the cm readout starts again from 0.
 */
export default function QuickStart() {
  const t = useTracker(), snap = useSensors(), d = useDisplay();
  const [busy, setBusy] = useState(false), [note, setNote] = useState("");
  const dx = d.pos ? d.pos.x - t.start.x : null, dy = d.pos ? d.pos.y - t.start.y : null;
  const tracking = t.status === "tracking";
  const badge = (k: string, label: string) => { const v = snap.views.find((x) => x.key === k); return <span className={"pill " + (v?.tone === "ok" ? "on" : "off")} key={k}><i className="dot" />{label}</span>; };

  const start = async () => {
    setBusy(true); setNote("");
    modeStore.set("imu"); tracker.setMode("sliding");           // accelerometer + gyroscope only, movement by sliding
    if (!manager.isRunning()) await manager.start();             // first awaited call in the tap, so iOS still shows its motion permission prompt
    for (let i = 0; i < 50 && !(live("acc") && live("ori")); i++) await sleep(100);
    if (!(live("acc") && live("ori"))) { setNote("No live accelerometer/orientation readings. Allow motion sensors for this site (Chrome: lock icon > Permissions) and use the HTTPS address."); setBusy(false); return; }
    if (tracker.getSnapshot().status !== "not-calibrated") tracker.recalibrate();
    tracker.setStart({ x: 600, y: 600 }); tracker.setStartHeading(0);
    setNote("Keep the phone still and flat for 2 seconds…");
    await refStore.setReference();                                // stores the reference and calibrates the IMU there
    if (tracker.getSnapshot().status === "ready") { refStore.startTracking(); setNote("Tracking. Slide the phone along the floor: the cm readout and the map follow."); }
    else setNote(tracker.getSnapshot().msg);
    setBusy(false);
  };
  const zero = () => { refStore.resetToReference(); refStore.startTracking(); setNote("Zeroed: this spot is now the reference. Movement is measured from here."); };

  return (
    <div style={{ margin: "10px 0", padding: 12, border: "1px solid var(--line)", borderRadius: 8 }}>
      <h2 style={{ margin: "0 0 6px" }}>Quick start: accelerometer tracking</h2>
      <ol className="note" style={{ margin: "0 0 8px", paddingLeft: 18 }}>
        <li>Put the phone flat on the floor or a table at the centre mark, screen up, top edge pointing to the top of the map.</li>
        <li>Press <b>Start accelerometer tracking</b> and keep the phone still for 2 seconds.</li>
        <li>Slide the phone. The movement from the still point appears below in cm, on the map and on the laptop.</li>
      </ol>
      <div className="row">
        <button disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : tracking ? "Restart from the centre" : "Start accelerometer tracking"}</button>
        <button className="alt" disabled={!tracking && t.status !== "paused"} onClick={zero}>Zero here (new still point)</button>
        <button className="alt" disabled={!tracking} onClick={() => refStore.pause(d.pos)}>Pause</button>
      </div>
      <div className="row">{badge("acc", "Accelerometer")}{badge("gyro", "Gyroscope")}{badge("ori", "Orientation")}<span className={"pill " + (tracking ? "on" : "off")}><i className="dot" />Tracking: <b>{tracking ? "on" : t.status === "ready" ? "ready" : t.status === "paused" ? "paused" : "off"}</b></span></div>
      <p className="val" style={{ margin: "8px 0 0" }}><b>{dx === null || dy === null ? "Moved from the still point: –" : `Moved from the still point: ΔX ${dx >= 0 ? "+" : ""}${c1(dx)} cm, ΔY ${dy >= 0 ? "+" : ""}${c1(dy)} cm, distance ${c1(Math.hypot(dx, dy))} cm`}</b></p>
      {(note || t.msg) && <p className="note" style={{ margin: "6px 0 0" }}>{note || t.msg}</p>}
    </div>
  );
}
