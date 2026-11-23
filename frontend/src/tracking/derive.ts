import { Pt } from "./grid";

/** Movement relative to the reference point. Directions use the floor frame: +X right, +Y up. */
export interface Delta { dx: number; dy: number; straight: number; path: number; bearing: number | null; dir: string }
export function pathLength(trail: Pt[]) { let d = 0; for (let i = 1; i < trail.length; i++) d += Math.hypot(trail[i].x - trail[i - 1].x, trail[i].y - trail[i - 1].y); return d; }
export function deltaInfo(start: Pt | null, pos: Pt | null, trail: Pt[]): Delta | null {
  if (!start || !pos) return null;
  const dx = pos.x - start.x, dy = pos.y - start.y, straight = Math.hypot(dx, dy);
  if (straight < 5) return { dx, dy, straight, path: pathLength(trail), bearing: null, dir: "at the reference point" };
  const bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360; // 0 = +Y (up), clockwise
  const names = ["up (+Y)", "up-right", "right (+X)", "down-right", "down (−Y)", "down-left", "left (−X)", "up-left"];
  return { dx, dy, straight, path: pathLength(trail), bearing, dir: names[Math.round(bearing / 45) % 8] };
}
