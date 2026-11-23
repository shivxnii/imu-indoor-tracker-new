export type Mode = "imu" | "camera" | "hybrid";

export const MODE_LABEL: Record<Mode, string> = {
  imu: "IMU Tracking",
  camera: "Live Camera Tracking",
  hybrid: "Hybrid Tracking (Camera + IMU)"
};

// Use a new key so an old saved Hybrid selection cannot silently override
// the safer first-run IMU mode after the tracking fixes are installed.
const KEY = "imu-tracker.mode.v2";

let mode: Mode = (() => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "imu" || saved === "camera" || saved === "hybrid") return saved;
  } catch {
    // Storage can be disabled in private/restricted browser contexts.
  }
  return "imu";
})();

const subs = new Set<() => void>();

export const modeStore = {
  subscribe: (listener: () => void) => {
    subs.add(listener);
    return () => subs.delete(listener);
  },
  getSnapshot: () => mode,
  set(next: Mode) {
    mode = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // The in-memory selection still works without persistent storage.
    }
    subs.forEach((listener) => listener());
  }
};
