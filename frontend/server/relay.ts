import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";

/*
 * LOCAL WEBSOCKET RELAY (runs inside the same HTTPS server as the app, path /ws, so one port and one certificate cover both).
 *  - A phone registers with {t:"hello", role:"phone", sid, info}; it then sends JSON state messages and binary JPEG camera frames.
 *  - A dashboard registers with {t:"hello", role:"dash"} and subscribes to exactly ONE phone session id with {t:"select", sid}.
 *  - State and frames are forwarded ONLY to dashboards subscribed to the sender's own session id, so readings from different phones never mix.
 * Nothing is stored on disk and nothing leaves the local network.
 */
interface Phone { ws: WebSocket; sid: string; info: Record<string, unknown>; seen: number; since: number; last: string | null }
interface Dash { ws: WebSocket; sid: string | null }
const MAX_BUFFERED = 1_500_000; // bytes: a slow dashboard drops frames instead of building up lag

export function attachRelay(server: Server | null | undefined, log: (m: string) => void = () => {}) {
  if (!server) return;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 3 * 1024 * 1024 });
  const phones = new Map<string, Phone>(), dashes = new Map<WebSocket, Dash>(), role = new WeakMap<WebSocket, { r: "phone" | "dash"; sid?: string }>();

  server.on("upgrade", (req, socket, head) => {
    if (!req.url || !req.url.startsWith("/ws")) return; // leave Vite's own HMR socket alone
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  const send = (ws: WebSocket, m: unknown) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
  const send2 = (ws: WebSocket, raw: string) => { if (ws.readyState === WebSocket.OPEN) ws.send(raw); };
  const phoneList = () => [...phones.values()].map((p) => ({ sid: p.sid, info: p.info, seen: p.seen, since: p.since }));
  const tellDashes = () => { const m = { t: "phones", list: phoneList() }; dashes.forEach((_, ws) => send(ws, m)); };
  const tellPhones = () => { const n = dashes.size; phones.forEach((p) => send(p.ws, { t: "ack", dashboards: n })); };

  wss.on("connection", (ws, req) => {
    let alive = true; ws.on("pong", () => { alive = true; });
    const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; try { ws.ping(); } catch { /* closed */ } }, 15000);

    ws.on("message", (data, isBinary) => {
      const me = role.get(ws);
      if (isBinary) { // camera frame from a phone: forward to dashboards watching this phone only
        if (!me || me.r !== "phone") return;
        dashes.forEach((d, dws) => { if (d.sid === me.sid && dws.readyState === WebSocket.OPEN && dws.bufferedAmount < MAX_BUFFERED) dws.send(data, { binary: true }); });
        const p = phones.get(me.sid!); if (p) p.seen = Date.now();
        return;
      }
      let m: any; try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.t === "hello" && m.role === "phone" && typeof m.sid === "string") {
        const old = phones.get(m.sid); if (old && old.ws !== ws) old.ws.terminate();
        phones.set(m.sid, { ws, sid: m.sid, info: m.info ?? {}, seen: Date.now(), since: Date.now(), last: null });
        role.set(ws, { r: "phone", sid: m.sid });
        log(`phone ${m.sid.slice(0, 8)} connected from ${req.socket.remoteAddress}`);
        tellDashes(); tellPhones();
      } else if (m.t === "hello" && m.role === "dash") {
        dashes.set(ws, { sid: null }); role.set(ws, { r: "dash" });
        send(ws, { t: "phones", list: phoneList() }); tellPhones();
      } else if (m.t === "select" && me?.r === "dash") {
        const d = dashes.get(ws)!; d.sid = typeof m.sid === "string" ? m.sid : null;
        const p = d.sid ? phones.get(d.sid) : null; if (p?.last) send2(ws, p.last);
      } else if (m.t === "state" && me?.r === "phone") {
        const p = phones.get(me.sid!); if (!p) return;
        m.sid = me.sid; // the server, not the client, decides which session a message belongs to
        const s = JSON.stringify(m); p.last = s; p.seen = Date.now();
        dashes.forEach((d, dws) => { if (d.sid === me.sid && dws.readyState === WebSocket.OPEN) dws.send(s); }); // never send to a closing socket: that would throw and stop the dev server
      }
    });

    ws.on("close", () => {
      clearInterval(beat); const me = role.get(ws);
      if (me?.r === "phone" && phones.get(me.sid!)?.ws === ws) { phones.delete(me.sid!); log(`phone ${me.sid!.slice(0, 8)} disconnected`); tellDashes(); dashes.forEach((d, dws) => { if (d.sid === me.sid) send(dws, { t: "gone", sid: me.sid }); }); }
      if (me?.r === "dash") { dashes.delete(ws); tellPhones(); }
    });
    ws.on("error", () => { /* handled by close */ });
  });
}
