import { useEffect, useRef, useState } from "react";
import type { RemoteState } from "../sync/protocol";

/* Every accelerometer value the phone browser provides, live on the laptop: gravity included, gravity removed, totals, rotation rate, rates, rolling chart, CSV. */
type Row = { t: number; g: (number | null)[]; l: (number | null)[] };
const f3 = (x: number | null | undefined) => (x == null ? "–" : (x >= 0 ? "+" : "") + x.toFixed(3));
const trio = (v?: (number | null)[] | null) => (v ? v.map(f3).join("   ") : "–");
const mag = (v?: (number | null)[] | null) => (v && v.length === 3 && v.every((x) => x != null) ? Math.hypot(v[0]!, v[1]!, v[2]!) : null);
const COL = ["#ef6b5b", "#3fcf8e", "#5aa2ff"], AX = ["X", "Y", "Z"];

export default function AccelPanel({ s, live }: { s: RemoteState | null; live: boolean }) {
  const rows = useRef<Row[]>([]), lastTs = useRef(0), cv = useRef<HTMLCanvasElement>(null);
  const [noG, setNoG] = useState(false), noGRef = useRef(false); noGRef.current = noG;
  const m = s?.motion ?? null, hasL = !!m?.l;
  useEffect(() => {
    if (!s?.motion || s.ts === lastTs.current) return; lastTs.current = s.ts;
    for (const r of s.motion.batch) rows.current.push({ t: r[0] as number, g: [r[1], r[2], r[3]], l: [r[4], r[5], r[6]] });
    if (rows.current.length > 30000) rows.current.splice(0, 3000);
  }, [s]);

  useEffect(() => { // rolling 10 s chart, x axis relative to the newest sample
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = cv.current; if (!c) return;
      const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = 220;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.height = H + "px"; }
      const g = c.getContext("2d"); if (!g) return; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const all = rows.current, newest = all.length ? all[all.length - 1].t : 0, span = 10000, pts = all.filter((r) => r.t >= newest - span);
      const val = (r: Row) => (noGRef.current && r.l[0] != null ? r.l : r.g) as number[];
      let lo = -2, hi = 2; for (const p of pts) for (const x of val(p)) if (x != null) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
      const css = getComputedStyle(document.documentElement), mute = css.getPropertyValue("--mute").trim() || "#889", line = css.getPropertyValue("--line").trim() || "#334";
      const Y = (v: number) => H - 16 - ((v - lo) / (hi - lo)) * (H - 24), Xp = (t: number) => 40 + ((t - (newest - span)) / span) * (W - 48);
      g.font = "11px system-ui,sans-serif"; g.fillStyle = mute; g.strokeStyle = line; g.lineWidth = 1;
      const step = [0.5, 1, 2, 5, 10].find((q) => (hi - lo) / q <= 8) ?? 10;
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { g.beginPath(); g.moveTo(40, Y(v)); g.lineTo(W - 8, Y(v)); g.stroke(); g.fillText(v.toFixed(step < 1 ? 1 : 0), 4, Y(v) + 4); }
      for (let k = 0; k < 3; k++) { g.strokeStyle = COL[k]; g.lineWidth = 1.7; g.beginPath(); pts.forEach((p, i) => { const x = Xp(p.t), y = Y(val(p)[k]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); }
      g.fillStyle = mute; g.fillText("−10 s", 40, H - 3); g.fillText("now", W - 30, H - 3);
      if (!pts.length) g.fillText("waiting for accelerometer samples…", W / 2 - 90, H / 2);
    };
    raf = requestAnimationFrame(draw); return () => cancelAnimationFrame(raf);
  }, []);

  const csv = () => {
    const out = ["phone_time_ms,gx_incl_gravity,gy_incl_gravity,gz_incl_gravity,lx_no_gravity,ly_no_gravity,lz_no_gravity", ...rows.current.map((r) => [r.t, ...r.g, ...r.l].map((x) => (x == null ? "" : x)).join(","))];
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([out.join("\n")], { type: "text/csv" })); a.download = `accelerometer-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const gm = mag(m?.g), lm = mag(m?.l);
  return (
    <section style={{ gridColumn: "1 / -1" }}>
      <h2>Accelerometer: all values (m/s²)</h2>
      {s && !m && <p className="note warn">The phone is running an older version of the app without the full accelerometer feed. Reload the app on the phone.</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 16 }}>
        <div>
          <canvas ref={cv} style={{ width: "100%" }} />
          <div className="row">
            <span style={{ color: COL[0] }}>■ X</span><span style={{ color: COL[1] }}>■ Y</span><span style={{ color: COL[2] }}>■ Z</span>
            <label className="inline"><input type="checkbox" checked={noG} disabled={!hasL} onChange={(e) => setNoG(e.target.checked)} />Chart without gravity{hasL ? "" : " (not provided by this phone)"}</label>
            <button className="alt" disabled={!rows.current.length} onClick={csv}>Download CSV</button>
          </div>
        </div>
        <table><tbody>
          <tr><td>Including gravity X / Y / Z</td><td>{live ? trio(m?.g) : "–"}</td></tr>
          <tr><td>Without gravity X / Y / Z</td><td>{live ? (hasL ? trio(m?.l) : m ? "not provided by this phone" : "–") : "–"}</td></tr>
          <tr><td>Total |a| incl. gravity</td><td>{live && gm != null ? `${gm.toFixed(3)} (about 9.81 when still)` : "–"}</td></tr>
          <tr><td>Total |a| without gravity</td><td>{live && lm != null ? lm.toFixed(3) : "–"}</td></tr>
          <tr><td>Rotation rate X / Y / Z (°/s)</td><td>{live ? trio(m?.rot) : "–"}</td></tr>
          <tr><td>Phone sensor rate</td><td>{live && m?.hz != null ? `${m.hz.toFixed(0)} Hz${m.interval != null ? `, browser interval ${m.interval} ms` : ""}` : "–"}</td></tr>
          <tr><td>Samples received here</td><td>{rows.current.length}{m ? ` (phone has seen ${m.n})` : ""}</td></tr>
        </tbody></table>
      </div>
      <p className="note">Axes are the phone's own: +X to the right of the screen, +Y toward the top edge, +Z out of the screen. Lying flat and still, Z shows about +9.8 including gravity on Android. The laptop gets every raw sample, not only the 10 Hz position updates.</p>
    </section>
  );
}
