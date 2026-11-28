import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// https://<laptop>:5173/#monitor opens the laptop dashboard (no sensors, no camera). Anything else is the phone app.
const monitor = location.hash === "#monitor";
// The plain address now opens the accelerometer streaming test (phone sender on phones, dashboard on laptops).
// The camera tracker is still here: #tracker (or #phone / #monitor / ?mode=). Switching between the two reloads the page.
const tracker = () => ["#tracker", "#phone", "#monitor"].includes(location.hash) || new URLSearchParams(location.search).has("mode");
const startedOnTracker = tracker();
window.addEventListener("hashchange", () => { if (tracker() !== startedOnTracker) location.reload(); });
const root = createRoot(document.getElementById("root")!);
(!startedOnTracker ? import("./pages/AccelTest") : monitor ? import("./pages/Dashboard") : import("./App")).then((m) => root.render(<StrictMode><m.default /></StrictMode>));
