import http from "node:http";
import { attachRelay } from "./relay";

/*
 * Stand-alone relay for DEPLOYED use. Vercel/Netlify host only static files and cannot keep WebSocket connections open, so the phone and
 * the laptop dashboard meet through this small always-on server (Render, Railway, Fly.io, a VPS, ...). It is the same relay that runs
 * inside the dev server locally. Start it with:  npm run relay   (reads PORT, default 8080)
 * Then set VITE_RELAY_URL=wss://<your-relay-host> on the static site and redeploy it.
 */
const port = Number(process.env.PORT || 8080);
const server = http.createServer((_req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("IMU tracker relay is running. WebSocket path: /ws\n"); });
attachRelay(server, (m) => console.log("[relay]", m));
server.listen(port, "0.0.0.0", () => console.log(`relay listening on port ${port}`));
