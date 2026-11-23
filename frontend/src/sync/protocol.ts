import type { TState } from "../tracking/tracker";
import type { Pt, TileHit } from "../tracking/grid";
import type { Mat3, P2 } from "../vision/geometry";
import type { Vec } from "../sensors/sensorManager";

export interface RemoteSensor { v: Vec; unit: string; hz: number | null; status: string; tone: string }
/** One live snapshot from the phone. The relay stamps `sid`; JPEG camera frames travel as separate binary messages. */
export interface RemoteState {
  t: "state"; sid: string; ts: number; device: string;
  mode: string; modeLabel: string; view: TState; pos: Pt | null; start: Pt; heading: number | null; zone: TileHit | null; outside: boolean;
  source: string; sourceNote: string; sigma: number | null; quality: string; lost: boolean; paused: boolean;
  cameraStatus: string; imuStatus: string; trackStatus: string; msg: string; camZ: number | null; flowFeatures: number; refSet: boolean; refAt: number | null;
  calib: { phase: string; pts: P2[]; mids: (P2 | null)[]; H: Mat3 | null; calibH: Mat3 | null; procW: number; procH: number };
  /** Camera pose of the latest fix (what the phone's Camera page shows), markers in view, optical-flow drift. */
  cam: { fix: { source: string; heading: number; tiltDeg: number; x: number; y: number; z: number; rmsPx: number | null; nMarkers: number } | null; markers: { id: number; known: boolean; corners: P2[] }[]; flowPathMm: number; fps: number };
  sensorsRunning: boolean; sensors: Record<string, RemoteSensor>;
}
export interface PhoneInfo { sid: string; info: { ua?: string; w?: number; h?: number }; seen: number; since: number }
