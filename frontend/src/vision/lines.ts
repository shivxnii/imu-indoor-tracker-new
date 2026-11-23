import type { P2 } from "./geometry";
import type { Gray } from "./flow";

/* Automatic tile-line (grout) detection.
 *
 * Old approach: Sobel step edges + a fixed magnitude threshold (>= 40). A thin grout line on beige marble has a LOW gradient
 * (a few grey levels over 1-3 px), so nothing passed the threshold and no line was ever drawn.
 *
 * New approach, built for thin, low-contrast lines:
 *   1. light smoothing, then the Hessian (second derivative) at ~2 px scale. A thin dark OR bright line gives one large
 *      eigenvalue across the line and one near zero along it, so  strength = |big| - |small|  responds to lines, not to blobs or steps.
 *   2. the threshold is ADAPTIVE (median + k * MAD of this very frame), so a faint floor still produces lines and a busy floor does not flood.
 *   3. non-maximum suppression across the line gives 1-px-wide ridge pixels with a known orientation.
 *   4. oriented Hough: every ridge pixel votes only for lines whose normal matches its own measured orientation.
 *   5. every candidate is verified against the pixels: it must be long, and the ridge must cover most of its length (veins and
 *      reflections are short or patchy and are rejected).
 * The result is used as an overlay AND (in engine.ts) to calibrate / correct the floor grid automatically.
 */
export interface Seg { a: P2; b: P2; votes: number; angle: number; rho: number; cover: number; strength: number }
export interface LineResult { segs: Seg[]; corners: P2[]; edgePx: number; thr: number }

const sortedMedian = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

export function detectLines(g: Gray, maxLines = 14): LineResult {
  const { w, h, d } = g, K = 2, B = K + 2;
  if (w < 40 || h < 40) return { segs: [], corners: [], edgePx: 0, thr: 0 };
  const sm = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    sm[i] = (4 * d[i] + 2 * (d[i - 1] + d[i + 1] + d[i - w] + d[i + w]) + d[i - w - 1] + d[i - w + 1] + d[i + w - 1] + d[i + w + 1]) / 16;
  }
  const S = new Float32Array(w * h), kw = K * w, HB = 2000, hist = new Int32Array(HB); // strength histogram (0.05 grey-level bins): cheap robust median / MAD
  let cntS = 0;
  for (let y = B; y < h - B; y++) for (let x = B; x < w - B; x++) {
    const i = y * w + x, c = sm[i];
    const ixx = sm[i - K] + sm[i + K] - 2 * c, iyy = sm[i - kw] + sm[i + kw] - 2 * c;
    const ixy = (sm[i + kw + K] - sm[i + kw - K] - sm[i - kw + K] + sm[i - kw - K]) / 4;
    const tr = (ixx + iyy) / 2, a0 = (ixx - iyy) / 2, df = Math.sqrt(a0 * a0 + ixy * ixy), l1 = tr + df, l2 = tr - df;
    const v = Math.abs(l1) >= Math.abs(l2) ? Math.abs(l1) - Math.abs(l2) : Math.abs(l2) - Math.abs(l1);
    S[i] = v; hist[Math.min(HB - 1, (v * 20) | 0)]++; cntS++;
  }
  const quant = (q: number) => { let acc = 0; for (let k = 0; k < HB; k++) { acc += hist[k]; if (acc >= q * cntS) return (k + 0.5) / 20; } return HB / 20; };
  const med = quant(0.5), mad = (quant(0.75) - quant(0.25)) / 1.349; // robust sigma from the inter-quartile range
  const thr = Math.max(1.6, med + 4.5 * mad);

  // non-maximum suppression across the line (the normal direction is only computed for the few pixels above the threshold)
  const ridge: number[] = []; // x, y, normal angle in [0, pi), strength
  for (let y = B; y < h - B; y++) for (let x = B; x < w - B; x++) {
    const i = y * w + x, sv = S[i]; if (sv < thr) continue;
    const c = sm[i], ixx = sm[i - K] + sm[i + K] - 2 * c, iyy = sm[i - kw] + sm[i + kw] - 2 * c;
    const ixy = (sm[i + kw + K] - sm[i + kw - K] - sm[i - kw + K] + sm[i - kw - K]) / 4;
    const tr = (ixx + iyy) / 2, a0 = (ixx - iyy) / 2, df = Math.sqrt(a0 * a0 + ixy * ixy), l1 = tr + df, l2 = tr - df;
    const a = 0.5 * Math.atan2(2 * ixy, ixx - iyy) + (Math.abs(l1) >= Math.abs(l2) ? 0 : Math.PI / 2); // normal = direction of the dominant curvature
    const ox = Math.round(Math.cos(a)), oy = Math.round(Math.sin(a));
    if (sv < S[i + oy * w + ox] || sv <= S[i - oy * w - ox]) continue;
    ridge.push(x, y, ((a % Math.PI) + Math.PI) % Math.PI, sv);
  }
  const nR = ridge.length / 4;
  if (nR < 30) return { segs: [], corners: [], edgePx: nR, thr };

  // oriented Hough
  const NT = 90, dr = 1.5, diag = Math.hypot(w, h), NR = Math.ceil((2 * diag) / dr) + 3, acc = new Int32Array(NT * NR);
  const cs = Array.from({ length: NT }, (_, t) => Math.cos((t * Math.PI) / NT)), sn = Array.from({ length: NT }, (_, t) => Math.sin((t * Math.PI) / NT));
  for (let e = 0; e < ridge.length; e += 4) {
    const x = ridge[e], y = ridge[e + 1], t0 = Math.round((ridge[e + 2] / Math.PI) * NT);
    for (let dt = -1; dt <= 1; dt++) { const t = (((t0 + dt) % NT) + NT) % NT, r = x * cs[t] + y * sn[t]; acc[t * NR + Math.round((r + diag) / dr)]++; }
  }
  let vmax = 0; for (let k = 0; k < acc.length; k++) if (acc[k] > vmax) vmax = acc[k];
  const minV = Math.max(14, vmax * 0.22), peaks: { t: number; r: number; v: number }[] = [];
  for (let t = 0; t < NT; t++) for (let r = 2; r < NR - 2; r++) {
    const v = acc[t * NR + r]; if (v < minV) continue;
    let isMax = true;
    for (let dt = -3; dt <= 3 && isMax; dt++) for (let dd = -3; dd <= 3; dd++) {
      if (!dt && !dd) continue; const tt = t + dt, rr = r + dd; if (rr < 0 || rr >= NR) continue;
      const wrapT = (tt + NT) % NT, flip = tt < 0 || tt >= NT, rrr = flip ? NR - 1 - rr : rr;
      const o = acc[wrapT * NR + rrr]; if (o > v || (o === v && (dt < 0 || (dt === 0 && dd < 0)))) { isMax = false; break; }
    }
    if (isMax) peaks.push({ t, r, v });
  }
  peaks.sort((a, b) => b.v - a.v);

  const segs: Seg[] = [], minLen = Math.min(w, h) * 0.3;
  for (const pk of peaks.slice(0, maxLines * 3)) {
    let rho = pk.r * dr - diag, ang = (pk.t * Math.PI) / NT, c = Math.cos(ang), s = Math.sin(ang);
    let pix: number[] = [];
    // two rounds: collect the ridge pixels that belong to the line, then refit the line to them (removes the 2 degree Hough quantisation)
    for (let it = 0; it < 3; it++) {
      const tolD = it === 0 ? 2.6 : 1.5, tolA = it === 0 ? 0.12 : 0.06; pix = [];
      for (let e = 0; e < ridge.length; e += 4) {
        if (Math.abs(ridge[e] * c + ridge[e + 1] * s - rho) > tolD) continue;
        let da = Math.abs(ridge[e + 2] - ang); da = Math.min(da, Math.PI - da); if (da > tolA) continue;
        pix.push(e);
      }
      if (pix.length < 12) break;
      let mx = 0, my = 0; for (const e of pix) { mx += ridge[e]; my += ridge[e + 1]; } mx /= pix.length; my /= pix.length;
      let sxx = 0, sxy = 0, syy = 0; for (const e of pix) { const ex = ridge[e] - mx, ey = ridge[e + 1] - my; sxx += ex * ex; sxy += ex * ey; syy += ey * ey; }
      const phi = 0.5 * Math.atan2(2 * sxy, sxx - syy); // direction of the line
      ang = (((phi + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI; c = Math.cos(ang); s = Math.sin(ang); rho = mx * c + my * s;
    }
    if (pix.length < 12) continue;
    const dx = -s, dy = c, us: number[] = []; let sumS = 0, res2 = 0;
    for (const e of pix) { const x = ridge[e], y = ridge[e + 1], r0 = x * c + y * s - rho; us.push(x * dx + y * dy); sumS += ridge[e + 3]; res2 += r0 * r0; }
    if (Math.sqrt(res2 / pix.length) > 1.3) continue; // a curved vein does not stay on a straight line
    us.sort((p, q) => p - q);
    // longest run of ridge support with gaps <= GAP px (a dashed/patchy line is not a grout line)
    const GAP = Math.max(10, Math.min(w, h) * 0.05); let best = [0, 0], bi = 0;
    for (let k = 1; k <= us.length; k++) if (k === us.length || us[k] - us[k - 1] > GAP) { if (k - bi > best[1] - best[0]) best = [bi, k]; bi = k; }
    const lo = us[best[0]], hi = us[best[1] - 1], len = hi - lo, cnt = best[1] - best[0];
    if (len < minLen) continue;
    const cover = cnt / Math.max(1, len); // ridge pixels per pixel of length: a continuous line gives ~1
    if (cover < 0.5) continue;
    segs.push({ a: { x: rho * c + lo * dx, y: rho * s + lo * dy }, b: { x: rho * c + hi * dx, y: rho * s + hi * dy }, votes: cnt, angle: ang, rho, cover, strength: sumS / pix.length });
  }
  // drop near-duplicates (same angle and offset): keep the better supported one
  segs.sort((a, b) => b.votes - a.votes);
  const out: Seg[] = [];
  for (const sg of segs) {
    const dupe = out.some((o) => { let da = Math.abs(o.angle - sg.angle); da = Math.min(da, Math.PI - da); const mid = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 }; const dist = Math.abs(mid.x * Math.cos(o.angle) + mid.y * Math.sin(o.angle) - o.rho); return da < 0.09 && dist < 6; });
    if (!dupe) out.push(sg); if (out.length >= maxLines) break;
  }

  const corners = cornersOf(out, w, h);
  return { segs: out, corners, edgePx: nR, thr };
}

/** Tile grout forms two families of parallel lines (roughly perpendicular in a downward view). Keep the lines that belong to the best
 * pair of families (or the single strongest family) and drop the rest (marble veins, cracks, reflections). */
export function gridFamilies(segs: Seg[], tolDeg = 9): { keep: Seg[]; fam: [number, number] | null } {
  if (segs.length < 2) return { keep: segs.slice(), fam: null };
  const T = (tolDeg * Math.PI) / 180, dir = (s: Seg) => (s.angle + Math.PI / 2) % Math.PI; // line direction in [0, pi)
  const circ = (a: number, b: number) => { let d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };
  let best = -1, bi = -1, bj = -1;
  const score = (s: Seg) => s.votes;
  for (let i = 0; i < segs.length; i++) for (let j = i; j < segs.length; j++) {
    const di = dir(segs[i]), dj = dir(segs[j]);
    if (i !== j) { const sep = circ(di, dj); if (Math.abs(sep - Math.PI / 2) > 0.45) continue; } // 26 deg of perspective slack
    let tot = 0; for (const s of segs) { const d = dir(s); if (circ(d, di) <= T || (i !== j && circ(d, dj) <= T)) tot += score(s); }
    if (tot > best) { best = tot; bi = i; bj = j; }
  }
  if (bi < 0) return { keep: segs.slice(), fam: null };
  const di = dir(segs[bi]), dj = dir(segs[bj]);
  const keep = segs.filter((s) => { const d = dir(s); return circ(d, di) <= T || (bi !== bj && circ(d, dj) <= T); });
  return { keep, fam: [di, dj] };
}

/** Intersections of clearly non-parallel segments that lie near both segments' extents. */
export function cornersOf(segs: Seg[], w: number, h: number): P2[] {
  const corners: P2[] = [];
  const distToSeg = (p: P2, s: Seg) => { const vx = s.b.x - s.a.x, vy = s.b.y - s.a.y, t = Math.max(0, Math.min(1, ((p.x - s.a.x) * vx + (p.y - s.a.y) * vy) / (vx * vx + vy * vy))); return Math.hypot(p.x - s.a.x - t * vx, p.y - s.a.y - t * vy); };
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const A = segs[i], Bq = segs[j], ux = A.b.x - A.a.x, uy = A.b.y - A.a.y, vx = Bq.b.x - Bq.a.x, vy = Bq.b.y - Bq.a.y;
    const cr = ux * vy - uy * vx, sinA = Math.abs(cr) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)); if (sinA < 0.5) continue;
    const t = ((Bq.a.x - A.a.x) * vy - (Bq.a.y - A.a.y) * vx) / cr, p = { x: A.a.x + t * ux, y: A.a.y + t * uy };
    if (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h || distToSeg(p, A) > 14 || distToSeg(p, Bq) > 14) continue;
    if (!corners.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 8)) corners.push(p);
  }
  return corners;
}
