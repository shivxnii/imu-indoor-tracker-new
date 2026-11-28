import { SESSION_ID, manager } from "../sensors/sensorManager";
import { camera } from "../camera/cameraManager";
import { vision } from "../vision/engine";
import { tracker } from "./../tracking/tracker";
import { getDisplay } from "../tracking/fusion";
import { refStore } from "../tracking/reference";
import { MODE_LABEL } from "../tracking/mode";
import type { RemoteState } from "./protocol";

/*
 * PHONE SIDE OF THE LIVE LINK
 *
 * Sends:
 * - JSON sensor/tracking state
 * - JPEG camera frames
 *
 * Supports:
 * - Local development
 * - Remote Render relay
 */

export type LinkStatus =
  | "connecting"
  | "open"
  | "closed"
  | "unavailable";

export interface LinkState {
  status: LinkStatus;
  dashboards: number;
  sent: number;
  frames: number;
  sid: string;
}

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

class PhoneLink {
  private ws: WebSocket | null = null;

  private ls = new Set<() => void>();

  private started = false;

  private retry = 0;

  private inflight = false;

  private st: LinkState = {
    status: "connecting",
    dashboards: 0,
    sent: 0,
    frames: 0,
    sid: SESSION_ID,
  };

  private cv = document.createElement("canvas");

  subscribe = (l: () => void) => {
    this.ls.add(l);

    return () => {
      this.ls.delete(l);
    };
  };

  getSnapshot = () => this.st;

  private set(p: Partial<LinkState>) {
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
      this.sendState();
    }, 100);

    window.setInterval(() => {
      void this.sendFrame();
    }, 160);
  }

  private connect() {
    let ws: WebSocket;

    try {
      ws = new WebSocket(getRelayUrl());
    } catch {
      this.set({
        status: "unavailable",
      });

      return;
    }

    ws.binaryType = "arraybuffer";

    this.ws = ws;

    this.set({
      status: "connecting",
    });

    ws.onopen = () => {
      this.retry = 0;

      this.set({
        status: "open",
      });

      ws.send(
        JSON.stringify({
          t: "hello",
          role: "phone",
          sid: SESSION_ID,
          info: {
            ua: navigator.userAgent,
            w: screen.width,
            h: screen.height,
          },
        })
      );
    };

    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        try {
          const message = JSON.parse(e.data);

          if (message.t === "ack") {
            this.set({
              dashboards: message.dashboards,
            });
          }
        } catch {
          // Ignore malformed messages
        }
      }
    };

    ws.onclose = () => {
      this.ws = null;

      this.set({
        status: "closed",
        dashboards: 0,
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

  private open() {
    return this.ws &&
      this.ws.readyState === WebSocket.OPEN
      ? this.ws
      : null;
  }

  private sendState() {
    const ws = this.open();

    if (!ws || ws.bufferedAmount > 1_000_000) {
      return;
    }

    const d = getDisplay();
    const v = vision.getSnapshot();
    const r = refStore.getSnapshot();
    const t = tracker.getSnapshot();
    const sn = manager.getSnapshot();

    const msg: RemoteState = {
      t: "state",
      sid: SESSION_ID,
      ts: Date.now(),

      device: /Android/i.test(navigator.userAgent)
        ? "Android phone"
        : "Browser",

      mode: d.mode,
      modeLabel: MODE_LABEL[d.mode],

      view: {
        ...d.view,
        trail: d.view.trail.slice(-400),
      },

      pos: d.pos,
      start: t.start,
      heading: d.heading,
      zone: d.zone,
      outside: d.outside,

      source: d.source,
      sourceNote: d.sourceNote,
      sigma: d.sigma,
      quality: d.quality,
      lost: d.lost,
      paused: r.paused,

      cameraStatus: d.cameraStatus,
      imuStatus: d.imuStatus,
      trackStatus: d.trackStatus,

      msg: r.msg || t.msg,

      camZ: v.fix?.cam.z ?? null,
      flowFeatures: v.flowFeatures,

      refSet: !!r.snap,
      refAt: r.snap?.at ?? null,

      calib: {
        phase: v.calib.phase,
        pts: v.calib.pts,
        mids: v.calib.mids,
        H: v.H,
        calibH: v.calibH,
        procW: v.procW,
        procH: v.procH,
      },

      cam: {
        fix: v.fix
          ? {
              source: v.fix.source,
              heading: v.fix.heading,
              tiltDeg: v.fix.tiltDeg,
              x: v.fix.phone.x,
              y: v.fix.phone.y,
              z: v.fix.cam.z,
              rmsPx: v.fix.rmsPx,
              nMarkers: v.fix.nMarkers,
            }
          : null,

        markers: v.markers,
        flowPathMm: v.flowPathMm,
        fps: v.fps,
      },

      sensorsRunning: sn.running,

      sensors: Object.fromEntries(
        sn.views.map((s) => [
          s.key,
          {
            v: s.v,
            unit: s.unit,
            hz: s.hz,
            status: s.status,
            tone: s.tone,
          },
        ])
      ),
    };

    ws.send(JSON.stringify(msg));

    this.st.sent++;
  }

  private async sendFrame() {
    const ws = this.open();

    if (
      !ws ||
      this.inflight ||
      ws.bufferedAmount > 400_000 ||
      this.st.dashboards === 0
    ) {
      return;
    }

    const video = camera.getVideo();

    const src: CanvasImageSource | null =
      video &&
      video.readyState >= 2 &&
      video.videoWidth > 0
        ? video
        : null;

    if (!src) return;

    const sw =
      src instanceof HTMLVideoElement
        ? src.videoWidth
        : (src as HTMLCanvasElement).width;

    const sh =
      src instanceof HTMLVideoElement
        ? src.videoHeight
        : (src as HTMLCanvasElement).height;

    this.inflight = true;

    try {
      const w = 480;

      const h = Math.round((sh * w) / sw);

      this.cv.width = w;
      this.cv.height = h;

      this.cv
        .getContext("2d")!
        .drawImage(src, 0, 0, w, h);

      const blob: Blob | null = await new Promise(
        (resolve) => {
          this.cv.toBlob(
            resolve,
            "image/jpeg",
            0.55
          );
        }
      );

      const currentWs = this.open();

      if (blob && currentWs) {
        currentWs.send(await blob.arrayBuffer());

        this.st.frames++;
      }
    } finally {
      this.inflight = false;
    }
  }
}

export const phoneLink = new PhoneLink();