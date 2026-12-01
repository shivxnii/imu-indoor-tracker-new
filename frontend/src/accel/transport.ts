/*
 * Phone -> Firebase Realtime Database -> laptop dashboard.
 * Uses Firebase's public Realtime Database REST/SSE interface, so the Vercel
 * static site needs only VITE_FIREBASE_DATABASE_URL (no API key or SDK setup).
 */
export interface AccelSample {
  n: number;
  t: number;
  ax: number; ay: number; az: number;
  lx: number | null; ly: number | null; lz: number | null;
  hz: number;
  sim: boolean;
}
export type Kind = "firebase" | "local";
export interface Transport {
  kind: Kind;
  label: string;
  onConnection(code: string, cb: (up: boolean) => void): () => void;
  serverNow(): number;
  setOnline(code: string, on: boolean): void;
  onOnline(code: string, cb: (on: boolean) => void): () => void;
  send(code: string, s: AccelSample): Promise<void>;
  onSample(code: string, cb: (s: AccelSample) => void): () => void;
}
const databaseURL = String(import.meta.env.VITE_FIREBASE_DATABASE_URL || "").trim().replace(/\/+$/, "");
export const firebaseConfigured = () => /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i.test(databaseURL);
export const cleanCode = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "test1";
const url = (path: string) => `${databaseURL}/${path}.json`;

async function firebaseTransport(): Promise<Transport> {
  if (!firebaseConfigured()) {
    throw new Error("Firebase URL is missing. Set VITE_FIREBASE_DATABASE_URL in Vercel → Settings → Environment Variables, then redeploy. For local testing, set it in .env.local in the extracted project root.");
  }
  let serverOffset = 0;
  fetch(url(".info/serverTimeOffset"), { cache: "no-store" })
    .then(async (r) => { if (r.ok) serverOffset = Number(await r.json()) || 0; })
    .catch(() => {});
  const read = async (path: string) => {
    const r = await fetch(url(path), { cache: "no-store" });
    if (!r.ok) {
      const detail = await r.text().catch(() => "");
      throw new Error(`Firebase read failed (${r.status}). Check Realtime Database URL and Rules. ${detail.slice(0, 180)}`);
    }
    return r.json();
  };
  const put = async (path: string, value: unknown) => {
    const r = await fetch(url(path), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
      cache: "no-store"
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => "");
      throw new Error(`Firebase write failed (${r.status}). Check Realtime Database Rules. ${detail.slice(0, 180)}`);
    }
  };
  const stream = (path: string, cb: (value: unknown) => void) => {
    const es = new EventSource(url(path));
    const apply = (event: MessageEvent) => {
      try {
        const envelope = JSON.parse(event.data);
        // Firebase REST SSE wraps data as { path: "/", data: ... }.
        if (envelope && typeof envelope === "object" && "data" in envelope) cb(envelope.data);
      } catch { /* ignore keep-alive or malformed events */ }
    };
    es.addEventListener("put", apply as EventListener);
    es.addEventListener("patch", apply as EventListener);
    return () => es.close();
  };
  const numeric = (x: unknown): number | null => typeof x === "number" && Number.isFinite(x) ? x : null;
  return {
    kind: "firebase",
    label: "Firebase Realtime Database",
    onConnection: (code, cb) => {
      let active = true;
      const check = () => read(`accel/${cleanCode(code)}/live`)
        .then(() => { if (active) cb(true); })
        .catch(() => { if (active) cb(false); });
      void check();
      const id = window.setInterval(check, 8000);
      const online = () => { if (!navigator.onLine && active) cb(false); };
      window.addEventListener("offline", online);
      window.addEventListener("online", check);
      return () => { active = false; clearInterval(id); window.removeEventListener("offline", online); window.removeEventListener("online", check); };
    },
    serverNow: () => Date.now() + serverOffset,
    setOnline: (code, on) => {
      void put(`accel/${cleanCode(code)}/online`, on).catch(() => {});
    },
    onOnline: (code, cb) => stream(`accel/${cleanCode(code)}/online`, (v) => cb(v === true)),
    send: (code, sample) => put(`accel/${cleanCode(code)}/live`, sample),
    onSample: (code, cb) => stream(`accel/${cleanCode(code)}/live`, (v) => {
      if (!v || typeof v !== "object") return;
      const x = v as Record<string, unknown>;
      const ax = numeric(x.ax), ay = numeric(x.ay), az = numeric(x.az);
      if (ax === null || ay === null || az === null) return;
      cb({
        n: numeric(x.n) ?? 0, t: numeric(x.t) ?? Date.now(),
        ax, ay, az,
        lx: numeric(x.lx), ly: numeric(x.ly), lz: numeric(x.lz),
        hz: numeric(x.hz) ?? 0, sim: x.sim === true
      });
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
    kind: "local", label: "Local demo (same browser only)",
    onConnection: (_code, cb) => { cb(true); return () => {}; },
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
