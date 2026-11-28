import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// https://<laptop>:5173/#monitor opens the laptop dashboard (no sensors, no camera). Anything else is the phone app.
const monitor = location.hash === "#monitor";
const root = createRoot(document.getElementById("root")!);
(monitor ? import("./pages/Dashboard") : import("./App")).then((m) => root.render(<StrictMode><m.default /></StrictMode>));
