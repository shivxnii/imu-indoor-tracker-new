import { useEffect, useRef, useState } from "react";

/** Big readout whose number glides to the new value (about 0.3 s) instead of jumping. Shows "–" when there is no value. */
export default function Metric({ label, value, unit = "mm", signed = false, text, tone, digits = 0 }: { label: string; value?: number | null; unit?: string; signed?: boolean; text?: string; tone?: "ok" | "bad"; digits?: number }) {
  const [shown, setShown] = useState<number | null>(value ?? null), raf = useRef(0), cur = useRef<number | null>(value ?? null);
  useEffect(() => {
    cancelAnimationFrame(raf.current);
    if (value === null || value === undefined) { cur.current = null; setShown(null); return; }
    const from = cur.current ?? value, to = value, t0 = performance.now();
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 300), e = 1 - Math.pow(1 - k, 3); cur.current = from + (to - from) * e; setShown(cur.current); if (k < 1) raf.current = requestAnimationFrame(step); };
    raf.current = requestAnimationFrame(step); return () => cancelAnimationFrame(raf.current);
  }, [value]);
  const s = text ?? (shown === null ? "–" : (signed && shown >= 0.5 * 10 ** -digits ? "+" : "") + shown.toFixed(digits));
  return (
    <div className="metric">
      <div className="mlabel">{label}</div>
      <div className={"mvalue " + (tone ?? "")}>{s}{text === undefined && shown !== null && <small> {unit}</small>}</div>
    </div>
  );
}
