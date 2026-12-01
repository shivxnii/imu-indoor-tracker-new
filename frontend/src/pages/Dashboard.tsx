import { useEffect, useSyncExternalStore } from "react";
import { dashLink } from "../sync/dashLink";
import Floor3D from "../components/Floor3D";
import { FloorMapView } from "../components/FloorMap2D";
import RemoteVideo from "../components/RemoteVideo";
import Metric from "../components/Metric";
import { deltaInfo } from "../tracking/derive";
import MovePanel, { cm } from "../components/MovePanel";
import AccelPanel from "../components/AccelPanel";

const f0 = (v: number) => v.toFixed(0);
const vec = (v?: (number | null)[]) => (v ? v.map((x) => (x === null ? "–" : x.toFixed(2))).join("  ") : "–");
const Pill = ({ ok, label, text }: { ok: boolean; label: string; text: string }) => <span className={"pill " + (ok ? "on" : "off")}><i className="dot" />{label}: <b>{text}</b></span>;

/* Laptop monitoring view: everything here arrives over the local WebSocket from the phone. It reads no sensor and opens no camera on the laptop. */
export default function Dashboard() {
  useEffect(() => { dashLink.start(); }, []);
  const d = useSyncExternalStore(dashLink.subscribe, dashLink.getSnapshot);
  const s = d.state, age = d.stateAt ? Date.now() - d.stateAt : null, phoneOk = !!s && age !== null && age < 3000, frameOk = d.frameAt > 0 && Date.now() - d.frameAt < 3000;
  const del = s ? deltaInfo(s.start, s.pos, s.view.trail) : null;
  const camLive = !!s && s.cameraStatus.startsWith("live");
  return (
    <main className="wide">
      <header style={{ marginBottom: 8 }}>
        <h1 style={{ margin: "0 0 6px" }}>Yardwise indoor position monitor (laptop)</h1>
        <p className="note" style={{ margin: "0 0 8px" }}>Cloud accelerometer test (phone → Firebase → laptop): <a href="#accel">dashboard</a> · <a href="#accel-send">phone sender</a></p>
        <p className="note" style={{ margin: "0 0 8px" }}>This screen receives the phone's live camera frames, sensor readings and position estimates over your local Wi-Fi. Open the normal app URL on the Android phone (without #monitor), then start its camera and lock the floor calibration.</p>
        <div className="row" style={{ gap: 8 }}>
          <Pill ok={phoneOk} label="Phone" text={phoneOk ? "connected" : d.phones.length ? "listed, no data" : "disconnected"} />
          <Pill ok={camLive && frameOk} label="Camera" text={camLive ? (frameOk ? "live" : "live on phone, no frames") : "off"} />
          <Pill ok={d.ws === "open"} label="WebSocket" text={d.ws} />
          <Pill ok={!!s?.sensorsRunning} label="Sensors" text={s ? (s.sensorsRunning ? "running" : "off") : "–"} />
          <span className="note">Session: {d.sid ? d.sid.slice(0, 8) : "none"}</span>
          <span className="note" title="Shown only when the floor-limit fix is installed">Fix build: floor-limit v2</span>
          {d.phones.length > 1 && <label className="inline">Phone <select value={d.sid ?? ""} onChange={(e) => dashLink.select(e.target.value)}>{d.phones.map((p) => <option key={p.sid} value={p.sid}>{p.sid.slice(0, 8)} {/Android/i.test(p.info.ua ?? "") ? "Android" : "browser"}</option>)}</select></label>}
        </div>
        {!d.phones.length && <p className="warnbox">Waiting for a phone. Locally: open the address printed by run.ps1 (https://…:5173) on the phone, accept the certificate warning, and start the camera. On a deployed site the phone and laptop meet through the relay server named in VITE_RELAY_URL, which must be running. This page updates by itself.</p>}
      </header>
      <div className="dashgrid">
        <section>
          <h2>Phone camera</h2>
          <RemoteVideo url={d.frameUrl} state={s} live={phoneOk} />
          {s?.vmsg && s.calib.phase !== "off" && <p className="val pre">{s.vmsg}</p>}
          <p className="note">Live phone camera frames are JPEG, 480 px wide, about 6 per second. The grid overlay is drawn from the phone's calibration state.</p>
          <table><tbody>
            <tr><td>Camera calibration</td><td>{s ? (s.calib.phase === "locked" ? "locked" : s.calib.phase === "off" ? "not calibrated" : s.calib.phase) : "–"}</td></tr>
            <tr><td>Camera status</td><td>{s?.cameraStatus ?? "–"}</td></tr>
            <tr><td>Camera height (Z, approx.)</td><td>{s?.camZ != null ? `${f0(s.camZ)} mm` : "–"}</td></tr>
            <tr><td>Camera heading (image up)</td><td>{s?.cam?.fix ? `${Math.round(s.cam.fix.heading) % 360}° clockwise from +Y` : "–"}</td></tr>
            <tr><td>Camera tilt from straight down</td><td>{s?.cam?.fix ? `${s.cam.fix.tiltDeg.toFixed(1)}°` : "–"}</td></tr>
            <tr><td>Camera pose X / Y</td><td>{s?.cam?.fix ? `${f0(s.cam.fix.x)} / ${f0(s.cam.fix.y)} mm (${s.cam.fix.source})` : "–"}</td></tr>
            <tr><td>Markers in view</td><td>{s?.cam ? (s.cam.markers.length ? s.cam.markers.map((m) => `ID ${m.id}${m.known ? "" : " (not registered)"}`).join(", ") : "none") : "–"}</td></tr>
            <tr><td>Optical-flow travel since fix</td><td>{s?.cam ? `${f0(s.cam.flowPathMm)} mm, ${s.flowFeatures} features, ${s.cam.fps.toFixed(1)} fps` : "–"}</td></tr>
          </tbody></table>
        </section>
        <section>
          <h2>Floor map</h2>
          {s ? <Floor3D t={s.view} onPick={() => {}} /> : <p className="note">No phone data yet. Open the normal URL on the phone (without #monitor), then press Start camera there.</p>}
          {s && <div style={{ marginTop: 10 }}><FloorMapView data={{ H: s.calib.H, calibH: s.calib.calibH, lost: s.lost, probe: null, procW: s.calib.procW, procH: s.calib.procH, pos: s.pos, zone: s.zone, trail: s.view.trail, start: s.start }} /></div>}
        </section>
        <section>
          <h2>Position and telemetry</h2>
          <MovePanel s={s} />
          <div className="metrics">
            <Metric label="Floor X" value={s?.pos?.x ?? null} />
            <Metric label="Floor Y" value={s?.pos?.y ?? null} />
          </div>
          <table><tbody>
            <tr><td>Starting X / Y</td><td>{s ? `${f0(s.start.x)} / ${f0(s.start.y)} mm ${s.refSet ? "" : "(reference not set)"}` : "–"}</td></tr>
            <tr><td>Delta X / Y</td><td>{del ? `${del.dx >= 0 ? "+" : ""}${cm(del.dx)} / ${del.dy >= 0 ? "+" : ""}${cm(del.dy)} cm (${f0(del.dx)} / ${f0(del.dy)} mm)` : "–"}</td></tr>
            <tr><td>Direction / distance</td><td>{del ? `${del.dir}; ${cm(del.straight)} cm from reference, path ${cm(del.path)} cm` : "–"}</td></tr>
            <tr><td>Current zone</td><td><b>{s?.zone ? `${s.zone.id} (Zone ${s.zone.zone})` : s?.outside ? "outside the floor (estimate held at the floor edge)" : "–"}</b></td></tr>
            <tr><td>Heading</td><td>{s?.heading == null ? "–" : `${Math.round(s.heading) % 360}° (0° = +Y, clockwise)`}</td></tr>
            <tr><td>Mode / source</td><td>{s ? `${s.modeLabel}: ${s.source}` : "–"}</td></tr>
            <tr><td>Tracking status</td><td className={s?.lost ? "bad" : ""}>{s ? (s.lost ? "TRACKING LOST: position held" : s.paused ? "paused" : s.trackStatus) : "–"}</td></tr>
            <tr><td>Uncertainty</td><td>{s?.sigma != null ? `±${f0(s.sigma)} mm (model estimate)` : "not calculated"}</td></tr>
            <tr><td>Quality</td><td>{s?.quality ?? "–"}</td></tr>
            <tr><td>IMU status</td><td>{s?.imuStatus ?? "–"}</td></tr>
            <tr><td>Accelerometer</td><td>{vec(s?.sensors.acc?.v)} {s?.sensors.acc?.unit}</td></tr>
            <tr><td>Gyroscope</td><td>{vec(s?.sensors.gyro?.v)} {s?.sensors.gyro?.unit}</td></tr>
            <tr><td>Orientation α β γ</td><td>{vec(s?.sensors.ori?.v)}</td></tr>
            <tr><td>Compass</td><td>{vec(s?.sensors.cmp?.v)}</td></tr>
          </tbody></table>
          {s?.msg && <p className="note">{s.msg}</p>}
          <p className="note">Updates received: {d.states} states, {d.frames} frames. Last state {age === null ? "never" : `${(age / 1000).toFixed(1)} s ago`}.</p>
        </section>
        <AccelPanel s={s} live={phoneOk} />
      </div>
    </main>
  );
}
