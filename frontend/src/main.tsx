import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// The tracker (camera + floor map + phone/laptop sync) is the home page again.
//   https://<site>/            phone: tracker app, laptop: live monitor (as before)
//   https://<site>/#monitor    laptop monitor      https://<site>/#phone   phone app
//   https://<site>/#accel      Firebase accelerometer streaming test (dashboard), #accel-send = its phone sender
const monitor = location.hash === "#monitor";
const accel = () => location.hash.startsWith("#accel");
const startedOnAccel = accel();
window.addEventListener("hashchange", () => { if (accel() !== startedOnAccel) location.reload(); }); // switching between the two apps reloads the page
const root = createRoot(document.getElementById("root")!);
(startedOnAccel ? import("./pages/AccelTest") : monitor ? import("./pages/Dashboard") : import("./App")).then((m) => root.render(<StrictMode><m.default /></StrictMode>));
