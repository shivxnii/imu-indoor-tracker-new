import { useEffect, useRef } from "react";
import { apply } from "../vision/geometry";
import { fitCalib, worldMids } from "../vision/calib";
import { FLOOR } from "../tracking/tracker";
import type { RemoteState } from "../sync/protocol";

/* Laptop view of the phone's camera: the received JPEG frame with the four-tile grid drawn from the phone's own calibration
 * (homography, corner handles). The grid is computed on the phone and drawn here at the frame's scale, never baked into the video. */
export default function RemoteVideo({ url, state, live }: { url: string | null; state: RemoteState | null; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return; const g = c.getContext("2d")!;
    const paint = (img: HTMLImageElement | null) => {
      const w = img?.naturalWidth || 480, h = img?.naturalHeight || 360; c.width = w; c.height = h; g.fillStyle = "#0b0e13"; g.fillRect(0, 0, w, h);
      if (img) g.drawImage(img, 0, 0, w, h);
      else { g.fillStyle = "#9ca3af"; g.font = "16px system-ui"; g.fillText("No camera frames yet. Start the camera on the phone.", 16, h / 2); }
      const cs = state?.calib; if (!img || !cs || !cs.procW) return;
      const k = w / cs.procW, P = (p: { x: number; y: number }) => ({ x: p.x * k, y: p.y * k });
      const text = (t: string, x: number, y: number, col: string) => { g.font = "bold 13px system-ui,sans-serif"; g.lineWidth = 3.5; g.strokeStyle = "rgba(0,0,0,.85)"; g.strokeText(t, x, y); g.fillStyle = col; g.fillText(t, x, y); };
      const grid = (H: number[], col: string, dash: boolean) => {
        const { tileL, tileB, roomL, roomB } = FLOOR; g.save(); if (dash) g.setLineDash([8, 6]); g.lineWidth = 2; g.strokeStyle = col;
        for (let r = 0; r < roomB / tileB; r++) for (let q = 0; q < roomL / tileL; q++) {
          const cs4 = [[q, r], [q + 1, r], [q + 1, r + 1], [q, r + 1]].map(([i, j]) => P(apply(H, { x: i * tileL, y: j * tileB })));
          g.fillStyle = "rgba(250,204,21,.08)"; g.beginPath(); cs4.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); if (!dash) g.fill(); g.stroke();
          const m = P(apply(H, { x: q * tileL + tileL / 2, y: r * tileB + tileB / 2 })); text(`R${r + 1}C${q + 1}`, m.x - 18, m.y, col);
        }
        const A = worldMids(); g.strokeStyle = "#fb923c"; g.lineWidth = 3; ([[0, 2], [3, 1]]).forEach(([i, j]) => { const a = P(apply(H, A[i])), b = P(apply(H, A[j])); g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); });
        g.restore();
      };
      if (cs.phase === "locked") { if (cs.H && !state!.lost) grid(cs.H, "#facc15", false); else if (cs.calibH) { grid(cs.calibH, "#9ca3af", true); text("STATIC GRID: tracking lost", 10, h - 12, "#f87171"); } }
      else if (cs.phase === "edit" || cs.phase === "tap") {
        const H = cs.pts.length === 4 ? fitCalib(cs.pts, cs.mids) : null; if (H) grid(H, "#facc15", false);
        else if (cs.pts.length >= 2) { g.strokeStyle = "#f0abfc"; g.lineWidth = 2; g.beginPath(); cs.pts.forEach((p, i) => { const q = P(p); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); }); if (cs.pts.length === 4) g.closePath(); g.stroke(); } // invalid corner shape: show the outline so the problem is visible
        cs.pts.forEach((p, i) => { const q = P(p); g.beginPath(); g.arc(q.x, q.y, 7, 0, 7); g.strokeStyle = "#f0abfc"; g.lineWidth = 2.5; g.stroke(); text(String(i + 1), q.x + 9, q.y - 7, "#f0abfc"); });
      }
      // tracking points: green dots = optical-flow points being followed; cyan rings = candidate points while tracking is held / lost
      if (state!.cam?.pts?.length) { const hold = !!state!.cam.ptsHold; g.save(); g.lineWidth = 1.5; g.strokeStyle = hold ? "#22d3ee" : "#052e16"; g.fillStyle = "#4ade80"; state!.cam.pts.forEach((p) => { const q = P(p); g.beginPath(); g.arc(q.x, q.y, hold ? 3.5 : 2.6, 0, 7); if (!hold) g.fill(); g.stroke(); }); g.restore(); }
      state!.cam?.markers.forEach((m) => { g.strokeStyle = m.known ? "#4ade80" : "#fb923c"; g.lineWidth = 2.5; g.beginPath(); m.corners.forEach((c, i) => { const q = P(c); i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y); }); g.closePath(); g.stroke(); const q = P(m.corners[0]); text(`ID ${m.id}`, q.x, q.y - 6, g.strokeStyle as string); });
      const lines = [`Calibration: ${cs.phase === "off" ? "not calibrated" : cs.phase}`, `Tracking: ${state!.trackStatus}${cs.phase === "locked" && state!.lost ? " (re-acquiring)" : ""}`]; lines.forEach((t, i) => text(t, 10, 18 + i * 16, "#e5e7eb"));
    };
    if (!url) { paint(null); return; }
    const img = new Image(); img.onload = () => paint(img); img.src = url;
  }, [url, state]);
  return <canvas ref={ref} style={{ width: "100%", background: "#0b0e13", border: "1px solid var(--line)", borderRadius: 4, opacity: live ? 1 : 0.5 }} />;
}
