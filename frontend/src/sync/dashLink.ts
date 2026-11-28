import type { PhoneInfo, RemoteState } from "./protocol";

/* LAPTOP SIDE of the live link: receives state + JPEG frames for exactly ONE selected phone session. */
export interface DashState {
  ws: "connecting" | "open" | "closed"; phones: PhoneInfo[]; sid: string | null; state: RemoteState | null; stateAt: number;
  frameUrl: string | null; frameAt: number; frames: number; states: number;
}
class DashLink {
  private st: DashState = { ws: "connecting", phones: [], sid: null, state: null, stateAt: 0, frameUrl: null, frameAt: 0, frames: 0, states: 0 };
  private ls = new Set<() => void>(); private ws: WebSocket | null = null; private retry = 0; private started = false; private manual = false;
  subscribe = (l: () => void) => { this.ls.add(l); return () => { this.ls.delete(l); }; };
  getSnapshot = () => this.st;
  private set(p: Partial<DashState>) { this.st = { ...this.st, ...p }; this.ls.forEach((l) => l()); }
  start() { if (this.started) return; this.started = true; this.connect(); window.setInterval(() => this.ls.forEach((l) => l()), 1000); }
  select(sid: string | null, manual = true) {
    this.manual = manual;
    if (this.st.frameUrl) URL.revokeObjectURL(this.st.frameUrl);
    this.set({ sid, state: null, stateAt: 0, frameUrl: null, frameAt: 0 });
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: "select", sid }));
  }
  private connect() {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`); ws.binaryType = "arraybuffer"; this.ws = ws; this.set({ ws: "connecting" });
    ws.onopen = () => { this.retry = 0; this.set({ ws: "open" }); ws.send(JSON.stringify({ t: "hello", role: "dash" })); if (this.st.sid) ws.send(JSON.stringify({ t: "select", sid: this.st.sid })); };
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") { // binary: a JPEG frame of the selected phone
        const url = URL.createObjectURL(new Blob([e.data], { type: "image/jpeg" })), old = this.st.frameUrl; this.set({ frameUrl: url, frameAt: Date.now(), frames: this.st.frames + 1 });
        if (old) window.setTimeout(() => URL.revokeObjectURL(old), 500); return;
      }
      let m: any; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "phones") {
        const list: PhoneInfo[] = m.list; this.set({ phones: list });
        const gone = this.st.sid && !list.some((p) => p.sid === this.st.sid);
        // Follow the best phone automatically (a real phone beats a desktop browser tab, then the newest session) unless the user picked one by hand and it is still connected.
        // Without this the laptop stayed on the first session that connected (for example the app opened on the laptop itself) and never showed the real phone.
        if (list.length && (!this.st.sid || gone || !this.manual)) {
          const mobile = (p: PhoneInfo) => (/Android|Mobile|iPhone|iPad/i.test(p.info.ua ?? "") ? 1 : 0);
          const pick = [...list].sort((a, b) => mobile(b) - mobile(a) || b.since - a.since)[0];
          if (pick.sid !== this.st.sid) this.select(pick.sid, false);
        }
      } else if (m.t === "state") { if (m.sid === this.st.sid) this.set({ state: m, stateAt: Date.now(), states: this.st.states + 1 }); }
      else if (m.t === "gone" && m.sid === this.st.sid) this.set({ stateAt: 0 });
    };
    ws.onclose = () => { this.set({ ws: "closed" }); window.setTimeout(() => this.connect(), Math.min(5000, 500 * 2 ** this.retry++)); };
    ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
  }
}
export const dashLink = new DashLink();
