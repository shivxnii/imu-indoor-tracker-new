import { useEffect, useRef, useState } from "react";
import { AXIS, MoveDetector, windowStats, type MoveEvent, type Pt, type V3 } from "../accel/analysis";
import { cleanCode, createTransport, type AccelSample, type Kind, type Transport } from "../accel/transport";

/*
 * Step 1 test: raw accelerometer X/Y/Z from the phone -> cloud (Firebase Realtime Database) -> live dashboard.
 * #accel-send = phone page (reads the sensor and uploads), #accel = dashboard page (any browser). No positioning logic here.
 */
const load = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const useTick = (ms: number) => { const [, set] = useState(0); useEffect(() => { const id = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(id); }, [ms]); };
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const f2 = (x: number | null | undefined) => (x == null ? "–" : (x >= 0 ? "+" : "") + x.toFixed(2));
const AXC = ["#d1483a", "#2f9e5b", "#2f6fdc"];
const Pill = ({ ok, label, text }: { ok: boolean; label: string; text: string }) => <span className={"pill " + (ok ? "on" : "off")}><i className="dot" />{label}: <b>{text}</b></span>;
// #accel-send = phone sender, #accel = dashboard; with no hash a phone gets the sender and a laptop gets the dashboard.
const roleFromHash = () => (location.hash === "#accel-send" || (location.hash !== "#accel" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) ? "send" : "monitor") as "send" | "monitor";

export default function AccelTest() {
  const [role, setRole] = useState(roleFromHash);
  useEffect(() => { const f = () => setRole(roleFromHash()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  const [kind, setKind] = useState<Kind>(() => {
    const saved = load("accel.backend", "");
    return saved === "local" ? "local" : "firebase";
  });
  const [code, setCode] = useState(() => cleanCode(load("accel.code", "test1")));
  const [tp, setTp] = useState<Transport | null>(null);
  const [tpErr, setTpErr] = useState("");
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    let off = false; setTp(null); setTpErr("");
    createTransport(kind).then((t) => { if (!off) setTp(t); }).catch((e) => { if (!off) setTpErr(String(e?.message ?? e)); });
    return () => { off = true; };
  }, [kind]);
  const go = (r: "send" | "monitor") => { location.hash = r === "send" ? "#accel-send" : "#accel"; };
  return (
    <main className="wide">
      <header>
        <h1 style={{ margin: "0 0 6px" }}>Accelerometer streaming test</h1>
        <p className="note" style={{ margin: "0 0 8px" }}>The phone reads its own physical accelerometer. Its exact X/Y/Z samples are sent to Firebase and displayed on the laptop. Open <b>Phone sender</b> on the phone and <b>Dashboard</b> on the laptop using the same session code. Choose Firebase on both.</p>
        <div className="row">
          <button className={role === "send" ? "" : "alt"} onClick={() => go("send")}>Phone sender</button>
          <button className={role === "monitor" ? "" : "alt"} onClick={() => go("monitor")}>Dashboard</button>
          <label className="inline">Session code <input value={code} disabled={locked} style={{ width: 110, padding: 8, border: "1px solid var(--line)", borderRadius: 4, background: "var(--bg)", color: "var(--ink)" }} onChange={(e) => { const c = cleanCode(e.target.value); setCode(c); save("accel.code", c); }} /></label>
          <label className="inline">Backend <select value={kind} disabled={locked} onChange={(e) => { const k = e.target.value as Kind; setKind(k); save("accel.backend", k); }}><option value="firebase">Firebase (cloud)</option><option value="local">Local demo (same browser)</option></select></label>
          <a className="note" href="#tracker">Camera tracker app →</a>
        </div>
        {tpErr && <p className="warnbox">{tpErr}</p>}
      </header>
      {tp ? (role === "send" ? <Sender key={kind + code} tp={tp} code={code} onRunning={setLocked} /> : <Monitor key={kind + code} tp={tp} code={code} />) : !tpErr && <p className="note">Connecting…</p>}
    </main>
  );
}

/* ---------- phone side ---------- */
function simulate(tSec: number): { g: V3; l: V3 } {
  const n = () => (Math.random() - 0.5) * 0.06, slot = Math.floor(tSec / 4) % 5, ph = tSec % 4; // 4 s per slot: left, right, forward, back, rest
  let l: V3 = [0, 0, 0];
  if (slot < 4 && ph < 0.6) { const a = 4 * Math.sin((2 * Math.PI * ph) / 0.6), d = [[-1, 0], [1, 0], [0, 1], [0, -1]][slot]; l = [d[0] * a, d[1] * a, 0]; }
  return { l: [l[0] + n(), l[1] + n(), l[2] + n()], g: [l[0] + n(), l[1] + n(), l[2] + 9.81 + n()] };
}

function Sender({ tp, code, onRunning }: { tp: Transport; code: string; onRunning: (b: boolean) => void }) {
  const [running, setRunning] = useState<"" | "sensor" | "sim">("");
  const [rate, setRate] = useState(10); const rateRef = useRef(10); rateRef.current = rate;
  const [err, setErr] = useState(""); const [conn, setConn] = useState(false);
  const S = useRef({ n: 0, acked: 0, dropped: 0, ackMs: 0, evTotal: 0, evCount: 0, evHz: 0, evT: 0, last: null as AccelSample | null, inflight: 0, lastSend: 0 });
  const stopRef = useRef<() => void>(() => {});
  useTick(250);
  useEffect(() => tp.onConnection(code, setConn), [tp]);
  useEffect(() => () => stopRef.current(), []);

  const start = async (mode: "sensor" | "sim") => {
    setErr(""); stopRef.current();
    const st = S.current; Object.assign(st, { n: 0, acked: 0, dropped: 0, ackMs: 0, evTotal: 0, evCount: 0, evHz: 0, evT: performance.now(), last: null, inflight: 0, lastSend: 0 });
    const undo: Array<() => void> = [];
    const emit = (g: V3, l: V3 | null) => {
      const now = performance.now(); st.evTotal++; st.evCount++;
      if (now - st.evT >= 1000) { st.evHz = (st.evCount * 1000) / (now - st.evT); st.evCount = 0; st.evT = now; }
      if (now - st.lastSend < 1000 / rateRef.current - 6) return; // send at the chosen rate, not at the (faster) sensor rate
      st.lastSend = now;
      const s: AccelSample = { n: ++st.n, t: Math.round(tp.serverNow()), ax: r3(g[0]), ay: r3(g[1]), az: r3(g[2]), lx: l ? r3(l[0]) : null, ly: l ? r3(l[1]) : null, lz: l ? r3(l[2]) : null, hz: Math.round(st.evHz), sim: mode === "sim" };
      st.last = s;
      if (st.inflight > 8) { st.dropped++; return; } // network slower than the sample rate: skip instead of queueing up lag
      st.inflight++; const t0 = performance.now();
      tp.send(code, s).then(() => { st.acked++; st.ackMs = performance.now() - t0; }).catch((e) => setErr("Upload failed: " + String(e?.message ?? e))).finally(() => { st.inflight--; });
    };
    if (mode === "sensor") {
      const DME = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
      if (!DME) { setErr("This browser has no motion sensor API (normal on a laptop). Use “Start simulated data”, or open this page on the phone over HTTPS."); return; }
      if (typeof DME.requestPermission === "function") {
        try { if ((await DME.requestPermission()) !== "granted") { setErr("Motion permission was denied. Allow it in the browser/site settings and try again."); return; } }
        catch (e) { setErr("Could not ask for motion permission: " + String((e as Error)?.message ?? e)); return; }
      }
      const onMotion = (e: DeviceMotionEvent) => {
        const g = e.accelerationIncludingGravity, a = e.acceleration;
        if (!g || g.x == null || g.y == null || g.z == null) return;
        emit([g.x, g.y, g.z], a && a.x != null && a.y != null && a.z != null ? [a.x, a.y, a.z] : null);
      };
      window.addEventListener("devicemotion", onMotion); undo.push(() => window.removeEventListener("devicemotion", onMotion));
      const w = window.setTimeout(() => { if (st.evTotal === 0) setErr("No motion events arrived. Check that the page is HTTPS, motion/sensor access is allowed for this site, and (Android Chrome) Settings > Site settings > Motion sensors is on."); }, 2500);
      undo.push(() => clearTimeout(w));
    } else {
      const t0 = performance.now(), id = window.setInterval(() => { const x = simulate((performance.now() - t0) / 1000); emit(x.g, x.l); }, 10);
      undo.push(() => clearInterval(id));
    }
    tp.setOnline(code, true); undo.push(() => tp.setOnline(code, false));
    let lock: { release(): Promise<void> } | null = null;
    const getLock = () => { (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => { /* optional */ }); };
    const vis = () => { if (document.visibilityState === "visible") getLock(); };
    getLock(); document.addEventListener("visibilitychange", vis);
    undo.push(() => { document.removeEventListener("visibilitychange", vis); lock?.release().catch(() => {}); });
    stopRef.current = () => { undo.forEach((f) => f()); stopRef.current = () => {}; setRunning(""); onRunning(false); };
    setRunning(mode); onRunning(true);
  };

  const st = S.current, l = st.last;
  return (
    <section>
      <h2>Phone sender</h2>
      <div className="row">
        <Pill ok={conn} label="Firebase" text={conn ? "connected" : "checking connection"} />
        <Pill ok={!!running} label="Streaming" text={running ? (running === "sim" ? "simulated" : "phone sensor") : "stopped"} />
      </div>
      <div className="row">
        {!running ? <>
          <button onClick={() => void start("sensor")}>Start streaming (phone sensor)</button>
          <button className="alt" onClick={() => void start("sim")}>Start simulated data</button>
        </> : <button onClick={() => stopRef.current()}>Stop</button>}
        <label className="inline">Send rate <select value={rate} onChange={(e) => setRate(Number(e.target.value))}>{[10, 20, 30, 60].map((r) => <option key={r} value={r}>{r} Hz</option>)}</select></label>
      </div>
      <p className="note">Lay the phone flat, screen up, then start. 10 Hz is enough for the stationary test; use 30 Hz or more for the movement strokes. Keep this tab open and the screen on (the page asks the phone to stay awake).</p>
      {err && <p className="warnbox">{err}</p>}
      <div className="acc-vals">{[0, 1, 2].map((k) => <div className="acc-val" key={k}><b style={{ color: AXC[k] }}>{AXIS[k]} (incl. gravity)</b><span>{f2(l ? [l.ax, l.ay, l.az][k] : null)}</span></div>)}</div>
      <table><tbody>
        <tr><td>Samples uploaded / confirmed by cloud</td><td>{st.n} / {st.acked}{st.dropped ? `  (${st.dropped} skipped: slow network)` : ""}</td></tr>
        <tr><td>Last upload round trip</td><td>{st.acked ? st.ackMs.toFixed(0) + " ms" : "–"}</td></tr>
        <tr><td>Sensor event rate on this phone</td><td>{st.evHz ? st.evHz.toFixed(0) + " Hz" : "–"}</td></tr>
        <tr><td>Gravity-free reading available</td><td>{l ? (l.lx != null ? "yes" : "no (dashboard falls back to detrended raw values)") : "–"}</td></tr>
      </tbody></table>
    </section>
  );
}

/* ---------- dashboard side ---------- */
function Monitor({ tp, code }: { tp: Transport; code: string }) {
  const buf = useRef<Pt[]>([]), det = useRef(new MoveDetector()), rx = useRef<number[]>([]), lat = useRef<number[]>([]);
  const m = useRef({ total: 0, missed: 0, lastN: -1, lastRx: 0, last: null as AccelSample | null });
  const [events, setEvents] = useState<MoveEvent[]>([]);
  const [online, setOnline] = useState(false), [conn, setConn] = useState(false), [useLin, setUseLin] = useState(false);
  const linRef = useRef(false); linRef.current = useLin;
  const ck = useRef({ sensor: false, sim: false, cloud: false, rt: false, still: false, dirs: new Set<string>() }); // latched: stays ticked once seen, until Clear
  const cv = useRef<HTMLCanvasElement>(null);
  useTick(150);

  useEffect(() => {
    const offC = tp.onConnection(code, setConn), offO = tp.onOnline(code, setOnline);
    const offS = tp.onSample(code, (s) => {
      const wall = Date.now(), st = m.current;
      if (tp.serverNow() - s.t > 15000) return; // an old sample that was still stored in the cloud, not a live one
      if (s.n === st.lastN) return;
      if (s.n < st.lastN) st.lastN = s.n - 1; // sender restarted
      if (st.lastN >= 0 && s.n > st.lastN + 1) st.missed += s.n - st.lastN - 1;
      st.lastN = s.n; st.total++; st.last = s; st.lastRx = wall;
      if (s.sim) ck.current.sim = true; else if (s.hz > 0) ck.current.sensor = true;
      if (tp.kind === "firebase") ck.current.cloud = true;
      rx.current.push(wall); while (rx.current.length && rx.current[0] < wall - 1000) rx.current.shift();
      lat.current.push(tp.serverNow() - s.t); if (lat.current.length > 20) lat.current.shift();
      const lin: V3 | null = s.lx != null && s.ly != null && s.lz != null ? [s.lx, s.ly, s.lz] : null, v: V3 = [s.ax, s.ay, s.az];
      buf.current.push({ t: s.t, v, lin }); if (buf.current.length > 20000) buf.current.splice(0, 2000);
      const ev = det.current.feed(s.t, lin ?? v, !!lin);
      if (ev) { ck.current.dirs.add(ev.label); setEvents((e) => [ev, ...e].slice(0, 8)); }
    });
    return () => { offC(); offO(); offS(); };
  }, [tp, code]);

  useEffect(() => { // rolling 15 s chart
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = cv.current; if (!c) return;
      const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = 240;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.height = H + "px"; }
      const g = c.getContext("2d")!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const now = tp.serverNow(), span = 15000, pts = buf.current.filter((p) => p.t >= now - span);
      const val = (p: Pt) => (linRef.current ? p.lin ?? p.v : p.v);
      let lo = -2, hi = 2; for (const p of pts) for (const x of val(p)) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
      const css = getComputedStyle(document.documentElement), mute = css.getPropertyValue("--mute").trim() || "#888", line = css.getPropertyValue("--line").trim() || "#ccc";
      const Y = (v: number) => H - 16 - ((v - lo) / (hi - lo)) * (H - 24), Xp = (t: number) => 38 + ((t - (now - span)) / span) * (W - 46);
      g.font = "11px system-ui,sans-serif"; g.fillStyle = mute; g.strokeStyle = line; g.lineWidth = 1;
      const step = [0.5, 1, 2, 5, 10].find((s) => (hi - lo) / s <= 8) ?? 10;
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { g.beginPath(); g.moveTo(38, Y(v)); g.lineTo(W - 8, Y(v)); g.stroke(); g.fillText(v.toFixed(step < 1 ? 1 : 0), 4, Y(v) + 4); }
      for (let k = 0; k < 3; k++) {
        g.strokeStyle = AXC[k]; g.lineWidth = 1.8; g.beginPath();
        pts.forEach((p, i) => { const x = Xp(p.t), y = Y(val(p)[k]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke();
      }
      g.fillStyle = mute; g.fillText("−15 s", 38, H - 3); g.fillText("now", W - 30, H - 3);
      if (!pts.length) g.fillText("waiting for data…", W / 2 - 50, H / 2);
    };
    raf = requestAnimationFrame(draw); return () => cancelAnimationFrame(raf);
  }, [tp]);

  const st = m.current, now = tp.serverNow(), age = st.lastRx ? Date.now() - st.lastRx : null, live = age !== null && age < 2000;
  const last = st.last, cur: (number | null)[] = last ? (useLin ? [last.lx, last.ly, last.lz] : [last.ax, last.ay, last.az]) : [null, null, null];
  const hz = rx.current.filter((x) => x > Date.now() - 1000).length, lats = lat.current, avgLat = lats.length ? lats.reduce((a, b) => a + b, 0) / lats.length : null;
  const ws = windowStats(buf.current, now - 3000, (p) => (useLin ? p.lin ?? p.v : p.v)), enough = live && ws.n >= 5, maxStd = Math.max(...ws.std), stable = enough && maxStd < 0.15;
  const gmag = enough && !useLin ? Math.sqrt(ws.mean[0] ** 2 + ws.mean[1] ** 2 + ws.mean[2] ** 2) : null;
  const pk = det.current.recent(now), pkMax = Math.max(...pk), top = pkMax > 0.5 ? pk.indexOf(pkMax) : -1;
  if (live && hz >= 8 && avgLat !== null && avgLat < 1500) ck.current.rt = true;
  if (stable) ck.current.still = true;
  const c = ck.current, dirs = ["LEFT", "RIGHT", "FORWARD", "BACKWARD"], got = dirs.filter((d) => c.dirs.has(d));
  const checks: { ok: boolean; text: string }[] = [
    { ok: c.sensor, text: c.sensor ? "1. Phone accelerometer is accessible and producing live readings" : c.sim ? "1. Accelerometer: only SIMULATED data seen so far (start the real phone sensor)" : "1. Phone accelerometer is accessible and producing live readings" },
    { ok: c.cloud, text: c.cloud ? "2. Readings reach the cloud database (Firebase)" : tp.kind === "local" ? "2. Cloud transmission: not tested (Local demo is selected, switch to Firebase)" : "2. Readings reach the cloud database (Firebase)" },
    { ok: c.rt, text: `3. Dashboard updates in real time (needs 8+ samples/s and under 1.5 s delay)${live ? `: now ${hz}/s, ${avgLat !== null ? avgLat.toFixed(0) : "–"} ms` : ""}` },
    { ok: got.length === 4, text: `4. Directional movement is distinguishable (${got.length}/4: ${got.length ? got.join(", ") : "none yet"})` },
    { ok: c.still, text: "5. Stationary readings stay stable" }
  ];
  const passed = checks.filter((x) => x.ok).length;
  const csv = () => {
    const rows = ["server_ms,ax,ay,az,lx,ly,lz", ...buf.current.map((p) => [p.t, ...p.v, ...(p.lin ?? ["", "", ""])].join(","))];
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" })); a.download = `accel-${code}-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const clear = () => { ck.current = { sensor: false, sim: false, cloud: false, rt: false, still: false, dirs: new Set() }; buf.current = []; det.current.reset(); lat.current = []; rx.current = []; Object.assign(m.current, { total: 0, missed: 0 }); setEvents([]); };

  return (
    <div className="dashgrid" style={{ gridTemplateColumns: "minmax(300px,1.6fr) minmax(280px,1fr)" }}>
      <section>
        <h2>Live accelerometer (m/s²)</h2>
        <div className="row">
          <Pill ok={conn} label={tp.kind === "firebase" ? "Cloud" : "Link"} text={conn ? "connected" : "not connected"} />
          <Pill ok={online && live} label="Phone" text={online && live ? "sending" : "not sending / stale"} />
          <Pill ok={live} label="Data" text={live ? "live" : st.total ? "stalled" : "waiting"} />
        </div>
        <div className="acc-vals">{[0, 1, 2].map((k) => <div className="acc-val" key={k}><b style={{ color: AXC[k] }}>{AXIS[k]}</b><span>{live ? f2(cur[k]) : "–"}</span></div>)}</div>
        <canvas ref={cv} style={{ marginTop: 10, cursor: "default" }} />
        <div className="row">
          <label className="inline"><input type="checkbox" checked={useLin} onChange={(e) => setUseLin(e.target.checked)} />Without gravity (if the phone provides it)</label>
          <button className="alt" onClick={csv} disabled={!buf.current.length}>Download CSV</button>
          <button className="alt" onClick={clear}>Clear</button>
        </div>
        <table><tbody>
          <tr><td>Samples received / rate</td><td>{st.total} total, {hz} per second (phone sensor: {last?.hz ?? "–"} Hz)</td></tr>
          <tr><td>Delay phone → dashboard</td><td>{avgLat !== null && live ? `${avgLat.toFixed(0)} ms average, ${lats[lats.length - 1].toFixed(0)} ms latest` : "–"}{tp.kind === "firebase" ? "  (estimated using the Firebase server clock (may vary slightly))" : ""}</td></tr>
          <tr><td>Missed samples (sequence gaps)</td><td>{st.missed}</td></tr>
        </tbody></table>
      </section>
      <div style={{ display: "grid", gap: 16 }}>
        <section>
          <h2>Milestone checklist: {passed}/5{passed === 5 && !c.sim ? " ✓ all established" : ""}</h2>
          {checks.map((x, i) => <div key={i} className={x.ok ? "ok" : "mute"} style={{ fontFamily: "system-ui,sans-serif", fontSize: 14, margin: "3px 0" }}>{x.ok ? "✓" : "○"} {x.text}</div>)}
          <p className="note">Ticks stay once seen and reset with Clear. Simulated data never ticks item 1.</p>
        </section>
        <section>
          <h2>1. Stationary check (last 3 s)</h2>
          <p style={{ margin: "0 0 8px" }} className={enough ? (stable ? "ok" : "warn") : "mute"}><b>{!enough ? "Waiting for data" : stable ? "STABLE: only minor fluctuations" : "NOT STABLE: the phone is moving or noisy"}</b></p>
          <table><tbody>
            {[0, 1, 2].map((k) => <tr key={k}><td style={{ color: AXC[k] }}>{AXIS[k]}</td><td>{enough ? `mean ${f2(ws.mean[k])},  ±${ws.std[k].toFixed(3)} (std),  range ${(ws.max[k] - ws.min[k]).toFixed(2)}` : "–"}</td></tr>)}
            {gmag !== null && <tr><td>|g|</td><td>{gmag.toFixed(2)} (should be about 9.81 when still)</td></tr>}
          </tbody></table>
          <p className="note">Stable means the spread (std) of every axis stays below 0.15 m/s². Flat and screen up, Z reads about +9.8 on Android with gravity included.</p>
        </section>
        <section>
          <h2>2. Which axis responded most (last 2 s)</h2>
          {[0, 1, 2].map((k) => <div key={k} style={{ margin: "6px 0", fontFamily: "system-ui,sans-serif", fontSize: 13 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><b style={{ color: AXC[k] }}>{AXIS[k]}{top === k ? "  ← largest" : ""}</b><span>{pk[k].toFixed(2)} m/s²</span></div>
            <div className="acc-bar"><i style={{ width: Math.min(100, (pk[k] / 6) * 100) + "%", background: AXC[k] }} /></div>
          </div>)}
          <h2 style={{ marginTop: 14 }}>Detected strokes</h2>
          {events.length ? <table><tbody>{events.map((e, i) => <tr key={e.t + "-" + i}><td>{new Date(e.t).toLocaleTimeString()}</td><td><b>{e.label}</b>  ({AXIS[e.axis]}{e.sign > 0 ? "+" : "−"} first, peak {e.peak.toFixed(1)} m/s²)</td></tr>)}</tbody></table> : <p className="note">Move the phone in one straight stroke left, right, forward, back. Each stroke is listed here.</p>}
          <p className="note">Labels assume the phone lies flat, screen up, top edge pointing away from you: +X = right, +Y = forward. A stroke is a push then a stop, so the first swing's sign gives the direction (left = X first goes negative). At 10 Hz a quick stroke has only a few samples; use 30 Hz for this test.</p>
        </section>
      </div>
    </div>
  );
}
