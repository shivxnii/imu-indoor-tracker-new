import type { PhoneInfo, RemoteState } from "./protocol";

/*
 * LAPTOP SIDE OF THE LIVE LINK
 *
 * Receives:
 * - Phone sensor/tracking state
 * - Camera JPEG frames
 *
 * Supports:
 * - Local development
 * - Remote Render relay
 */

function getRelayUrl(): string {
  const configured = import.meta.env.VITE_RELAY_URL;

  if (configured) {
    const url = new URL(configured);

    url.protocol =
      url.protocol === "https:"
        ? "wss:"
        : "ws:";

    url.pathname =
      url.pathname.replace(/\/$/, "") + "/ws";

    return url.toString();
  }

  return (
    `${location.protocol === "https:" ? "wss" : "ws"}://` +
    `${location.host}/ws`
  );
}

export interface DashState {
  ws: "connecting" | "open" | "closed";

  phones: PhoneInfo[];

  sid: string | null;

  state: RemoteState | null;

  stateAt: number;

  frameUrl: string | null;

  frameAt: number;

  frames: number;

  states: number;
}

class DashLink {
  private st: DashState = {
    ws: "connecting",
    phones: [],
    sid: null,
    state: null,
    stateAt: 0,
    frameUrl: null,
    frameAt: 0,
    frames: 0,
    states: 0,
  };

  private ls = new Set<() => void>();

  private ws: WebSocket | null = null;

  private retry = 0;

  private started = false;

  private manual = false;

  subscribe = (l: () => void) => {
    this.ls.add(l);

    return () => {
      this.ls.delete(l);
    };
  };

  getSnapshot = () => this.st;

  private set(p: Partial<DashState>) {
    this.st = {
      ...this.st,
      ...p,
    };

    this.ls.forEach((l) => l());
  }

  start() {
    if (this.started) return;

    this.started = true;

    this.connect();

    window.setInterval(() => {
      this.ls.forEach((l) => l());
    }, 1000);
  }

  select(sid: string | null, manual = true) {
    this.manual = manual;

    if (this.st.frameUrl) {
      URL.revokeObjectURL(this.st.frameUrl);
    }

    this.set({
      sid,
      state: null,
      stateAt: 0,
      frameUrl: null,
      frameAt: 0,
    });

    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN
    ) {
      this.ws.send(
        JSON.stringify({
          t: "select",
          sid,
        })
      );
    }
  }

  private connect() {
    let ws: WebSocket;

    try {
      ws = new WebSocket(getRelayUrl());
    } catch {
      this.set({
        ws: "closed",
      });

      return;
    }

    ws.binaryType = "arraybuffer";

    this.ws = ws;

    this.set({
      ws: "connecting",
    });

    ws.onopen = () => {
      this.retry = 0;

      this.set({
        ws: "open",
      });

      ws.send(
        JSON.stringify({
          t: "hello",
          role: "dash",
        })
      );

      if (this.st.sid) {
        ws.send(
          JSON.stringify({
            t: "select",
            sid: this.st.sid,
          })
        );
      }
    };

    ws.onmessage = (e) => {
      // Camera frame
      if (typeof e.data !== "string") {
        const url = URL.createObjectURL(
          new Blob([e.data], {
            type: "image/jpeg",
          })
        );

        const old = this.st.frameUrl;

        this.set({
          frameUrl: url,
          frameAt: Date.now(),
          frames: this.st.frames + 1,
        });

        if (old) {
          window.setTimeout(() => {
            URL.revokeObjectURL(old);
          }, 500);
        }

        return;
      }

      let message: any;

      try {
        message = JSON.parse(e.data);
      } catch {
        return;
      }

      // Phone list received
      if (message.t === "phones") {
        const list: PhoneInfo[] = message.list;

        this.set({
          phones: list,
        });

        const gone =
          this.st.sid &&
          !list.some(
            (phone) => phone.sid === this.st.sid
          );

        /*
         * Automatically choose the best phone:
         * - Mobile device preferred
         * - Newest session preferred
         */
        if (
          list.length &&
          (!this.st.sid || gone || !this.manual)
        ) {
          const mobile = (phone: PhoneInfo) =>
            /Android|Mobile|iPhone|iPad/i.test(
              phone.info.ua ?? ""
            )
              ? 1
              : 0;

          const pick = [...list].sort(
            (a, b) =>
              mobile(b) - mobile(a) ||
              b.since - a.since
          )[0];

          if (pick.sid !== this.st.sid) {
            this.select(pick.sid, false);
          }
        }
      }

      // Sensor state
      else if (message.t === "state") {
        if (message.sid === this.st.sid) {
          this.set({
            state: message,
            stateAt: Date.now(),
            states: this.st.states + 1,
          });
        }
      }

      // Phone disconnected
      else if (
        message.t === "gone" &&
        message.sid === this.st.sid
      ) {
        this.set({
          stateAt: 0,
        });
      }
    };

    ws.onclose = () => {
      this.set({
        ws: "closed",
      });

      window.setTimeout(
        () => this.connect(),
        Math.min(5000, 500 * 2 ** this.retry++)
      );
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    };
  }
}

export const dashLink = new DashLink();