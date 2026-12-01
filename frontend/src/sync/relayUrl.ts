/*
 * Where the phone and the laptop meet.
 *  - Local (npm run dev): the relay lives inside the dev server, so the address is this page's own host + /ws.
 *  - Deployed (Vercel/Netlify serve static files only and cannot hold WebSocket connections): run the relay on an always-on
 *    server and set VITE_RELAY_URL to its address, e.g. wss://my-relay.onrender.com  (https://… and a missing /ws are fixed up).
 */
export function relayWsUrl(raw: string = String(import.meta.env.VITE_RELAY_URL ?? "")): string {
  const v = raw.trim();
  if (!v) return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  let u = v.replace(/^http/i, "ws");
  if (!/^wss?:\/\//i.test(u)) u = "wss://" + u;
  try { const x = new URL(u); if (x.pathname === "/" || x.pathname === "") x.pathname = "/ws"; return x.toString(); } catch { return u; }
}
