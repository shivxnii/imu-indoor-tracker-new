import Metric from "./Metric";
import { deltaInfo } from "../tracking/derive";
import type { RemoteState } from "../sync/protocol";

export const cm = (mm: number, digits = 1) => (mm / 10).toFixed(digits);
const sg = (mm: number) => (mm >= 0 ? "+" : "") + cm(mm);

/** How far the phone has moved from the still / reference point, in centimetres (floor frame: +X right, +Y up). */
export default function MovePanel({ s }: { s: RemoteState | null }) {
  const del = s ? deltaInfo(s.start, s.pos, s.view.trail) : null;
  let text: string;
  if (!s) text = "Waiting for the phone.";
  else if (!del) text = s.mode === "camera" ? "No position yet. Camera mode shows X/Y only after the floor calibration is locked on the phone. For accelerometer-only tracking press \"Start accelerometer tracking\" at the top of the phone app." : "No position yet. On the phone press \"Start accelerometer tracking\" at the top of the app and keep it still for 2 seconds.";
  else if (del.straight < 5) text = `At the reference point (${cm(s.start.x)}, ${cm(s.start.y)} cm on the floor), moved 0.0 cm.`;
  else text = `Moved ${cm(del.straight)} cm ${del.dir} from the reference point (${cm(s.start.x)}, ${cm(s.start.y)} cm on the floor). Path travelled ${cm(del.path)} cm.`;
  return (
    <div className="movebox">
      <div className="mlabel">Moved from the still / reference point</div>
      <div className="metrics">
        <Metric label="ΔX (right +)" value={del ? del.dx / 10 : null} unit="cm" digits={1} signed />
        <Metric label="ΔY (up +)" value={del ? del.dy / 10 : null} unit="cm" digits={1} signed />
        <Metric label="Distance" value={del ? del.straight / 10 : null} unit="cm" digits={1} />
      </div>
      <p className="note" style={{ margin: "0 0 8px" }}>{text}{s && del && s.sigma != null ? ` Model uncertainty ±${cm(s.sigma)} cm.` : ""}</p>
      {s && !s.refSet && <p className="note warn" style={{ margin: "0 0 8px" }}>Reference point not set on the phone yet, so the declared start point is used.</p>}
      {s && s.mode === "imu" && <p className="note" style={{ margin: "0 0 8px" }}>IMU-only distance drifts. For reliable centimetres use Camera or Hybrid mode with the floor calibration locked.</p>}
    </div>
  );
}
