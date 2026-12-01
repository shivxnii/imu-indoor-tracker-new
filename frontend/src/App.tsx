import { useEffect, useState } from "react";
import LinkStatus from "./components/LinkStatus";
import { phoneLink } from "./sync/phoneLink";
import Diagnostics from "./pages/Diagnostics";
import Live3D from "./pages/Live3D";
import CameraPage from "./pages/CameraPage";
import Guided from "./pages/Guided";
import ModeSelector from "./components/ModeSelector";
import Dashboard from "./pages/Dashboard";
import QuickStart from "./components/QuickStart";

export default function App() {
  const [tab, setTab] = useState<"guide" | "live" | "cam" | "diag">("guide");
  // Laptop browsers open the monitoring dashboard by default. Phones open the sensor/camera UI.
  // Explicit overrides: #monitor or ?mode=monitor for laptop; #phone or ?mode=phone for device.
  const detectMonitor = () => {
    const params = new URLSearchParams(window.location.search);
    if (window.location.hash === "#monitor" || params.get("mode") === "monitor") return true;
    if (window.location.hash === "#phone" || params.get("mode") === "phone") return false;
    return !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  };
  const [monitor, setMonitor] = useState(detectMonitor);
  useEffect(() => {
    const syncRoute = () => setMonitor(detectMonitor());
    window.addEventListener("hashchange", syncRoute);
    return () => window.removeEventListener("hashchange", syncRoute);
  }, []);
  useEffect(() => { if (!monitor) phoneLink.start(); }, [monitor]);
  if (monitor) return <Dashboard />;
  return (
    <main>
      <header>
        <h1>IMU Indoor Tracker</h1>
        <p className="lead">This phone reads its own camera and sensors. When a laptop monitor connects on the same Wi-Fi, live data is shared only over your local network.</p>
        <LinkStatus />
        <p className="note" style={{ marginTop: 4 }}>Laptop browsers open the live monitor automatically. To force phone mode use <b>#phone</b>; to force monitor mode use <b>#monitor</b>.</p>
        <p className="note" style={{ marginTop: 4 }}>Cloud accelerometer test (phone → Firebase → laptop): <a href="#accel-send">phone sender</a> · <a href="#accel">dashboard</a></p>
        <QuickStart />
        <ModeSelector />
        <nav role="tablist">
          <button role="tab" aria-selected={tab === "guide"} className={tab === "guide" ? "" : "alt"} onClick={() => setTab("guide")}>Start here</button>
          <button role="tab" aria-selected={tab === "live"} className={tab === "live" ? "" : "alt"} onClick={() => setTab("live")}>Live 3D position tracking</button>
          <button role="tab" aria-selected={tab === "cam"} className={tab === "cam" ? "" : "alt"} onClick={() => setTab("cam")}>Camera &amp; calibration</button>
          <button role="tab" aria-selected={tab === "diag"} className={tab === "diag" ? "" : "alt"} onClick={() => setTab("diag")}>Sensor diagnostics</button>
        </nav>
      </header>
      {tab === "guide" ? <Guided /> : tab === "live" ? <Live3D /> : tab === "cam" ? <CameraPage /> : <Diagnostics />}
    </main>
  );
}
