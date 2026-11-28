/*
 * Accelerometer test transport: how samples travel from the phone (sender) to the dashboard.
 *  - "firebase": Firebase Realtime Database (the cloud path the test is meant to validate).
 *  - "local":    BroadcastChannel between two tabs of the SAME browser. Only for trying the dashboard without a cloud project.
 * The Firebase SDK is loaded lazily, so the existing tracker app bundle is not affected.
 */
export interface AccelSample {
  n: number;                                   // sequence number (detects dropped / coalesced samples)
  t: number;                                   // sender timestamp, ms, corrected to the Firebase server clock
  ax: number; ay: number; az: number;          // accelerationIncludingGravity (m/s²)
  lx: number | null; ly: number | null; lz: number | null; // acceleration without gravity (m/s²), null if the phone does not provide it
  hz: number;                                  // measured sensor event rate on the phone
  sim: boolean;                                // true when the sender is generating simulated data, not reading the sensor
}
export type Kind = "firebase" | "local";
export interface Transport {
  kind: Kind; label: string;
  onConnection(cb: (up: boolean) => void): () => void;
  serverNow(): number;
  setOnline(code: string, on: boolean): void;
  onOnline(code: string, cb: (on: boolean) => void): () => void;
  send(code: string, s: AccelSample): Promise<void>;
  onSample(code: string, cb: (s: AccelSample) => void): () => void;
}

const env = import.meta.env;
const cfg = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  databaseURL: env.VITE_FIREBASE_DATABASE_URL as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined
};
export const firebaseConfigured = () => !!(cfg.apiKey && cfg.databaseURL && cfg.projectId);
/** Firebase keys cannot contain . $ # [ ] / so the session code is reduced to letters, digits, - and _. */
export const cleanCode = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "test1";

async function firebaseTransport(): Promise<Transport> {
  if (!firebaseConfigured()) throw new Error("Firebase is not configured. Set the VITE_FIREBASE_* variables (see ACCEL_TEST.md) and rebuild, or switch to Local demo.");
  const { initializeApp, getApps } = await import("firebase/app");
  const db = await import("firebase/database");
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  const d = db.getDatabase(app);
  let offset = 0;
  db.onValue(db.ref(d, ".info/serverTimeOffset"), (s) => { offset = Number(s.val()) || 0; });
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  return {
    kind: "firebase", label: "Firebase Realtime Database",
    onConnection: (cb) => db.onValue(db.ref(d, ".info/connected"), (s) => cb(s.val() === true)),
    serverNow: () => Date.now() + offset,
    setOnline: (code, on) => {
      const r = db.ref(d, `accel/${code}/online`);
      (async () => { if (on) await db.onDisconnect(r).set(false); await db.set(r, on); })().catch(() => { /* shown by the connection pill */ });
    },
    onOnline: (code, cb) => db.onValue(db.ref(d, `accel/${code}/online`), (s) => cb(s.val() === true)),
    send: (code, s) => db.set(db.ref(d, `accel/${code}/live`), s),
    onSample: (code, cb) => db.onValue(db.ref(d, `accel/${code}/live`), (snap) => {
      const v = snap.val(); if (!v || num(v.ax) === null || num(v.ay) === null || num(v.az) === null) return;
      cb({ n: num(v.n) ?? 0, t: num(v.t) ?? Date.now(), ax: v.ax, ay: v.ay, az: v.az, lx: num(v.lx), ly: num(v.ly), lz: num(v.lz), hz: num(v.hz) ?? 0, sim: v.sim === true });
    })
  };
}

function localTransport(): Transport {
  const ch = new BroadcastChannel("imu-accel-demo");
  const mine = new Map<string, boolean>();
  const subs = new Set<(m: any) => void>();
  ch.onmessage = (e) => subs.forEach((f) => f(e.data));
  subs.add((m) => { if (m.k === "who") mine.forEach((on, code) => ch.postMessage({ k: "online", code, on })); });
  return {
    kind: "local", label: "Local demo (two tabs of this browser)",
    onConnection: (cb) => { cb(true); return () => {}; },
    serverNow: () => Date.now(),
    setOnline: (code, on) => { mine.set(code, on); ch.postMessage({ k: "online", code, on }); },
    onOnline: (code, cb) => { const f = (m: any) => { if (m.k === "online" && m.code === code) cb(!!m.on); }; subs.add(f); ch.postMessage({ k: "who" }); return () => { subs.delete(f); }; },
    send: async (code, s) => { ch.postMessage({ k: "sample", code, s }); },
    onSample: (code, cb) => { const f = (m: any) => { if (m.k === "sample" && m.code === code) cb(m.s); }; subs.add(f); return () => { subs.delete(f); }; }
  };
}

const cache: Partial<Record<Kind, Promise<Transport>>> = {};
export function createTransport(kind: Kind): Promise<Transport> {
  const p = cache[kind] ?? (cache[kind] = kind === "firebase" ? firebaseTransport() : Promise.resolve(localTransport()));
  p.catch(() => { delete cache[kind]; });
  return p;
}
