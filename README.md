# IMU Indoor Tracker

> **Accelerometer streaming test (phone -> Firebase -> dashboard):** see [ACCEL_TEST.md](ACCEL_TEST.md).

A web app (Vite + React + TypeScript). The default page is the simple accelerometer milestone: real phone X/Y/Z readings → Firebase Realtime Database → live laptop dashboard. The existing camera/tile/floor-calibration tracker is retained separately at `/#tracker` and is not needed for this milestone.

## Project layout

```
imu-indoor-tracker/
├── frontend/
│   ├── public/                 favicon
│   ├── src/
│   │   ├── sensors/            sensorManager.ts (the single real-sensor module), export, validation, device info
│   │   ├── tracking/           grid.ts (tile maths), tracker.ts (IMU engine), fusion.ts (hybrid + display), mode.ts
│   │   ├── camera/             cameraManager.ts (getUserMedia, permission + status, front/rear switch)
│   │   ├── vision/             engine.ts (marker pose, manual corners, optical flow), geometry.ts, markers.ts, flow.ts, lines.ts
│   │   ├── vendor/             js-aruco2 (MIT) ArUco detector, vendored as an ES module
│   │   ├── components/         Floor3D.tsx, CameraView.tsx (video + overlay), CameraPanel.tsx, ModeSelector.tsx
│   │   ├── pages/              Live3D.tsx, CameraPage.tsx, Diagnostics.tsx
│   │   └── App.tsx, main.tsx, styles.css
│   └── package.json, vite.config.ts, tsconfig.json, index.html
├── .env.example                optional settings (port, HTTPS, base path)
├── netlify.toml                public deploy settings
├── run.bat / run.ps1           start everything on Windows
└── .gitignore
```
A Python backend is not needed, so there is no `backend/` folder or `requirements.txt`.

## 1. Run on Windows (PowerShell)

Requirements: Node.js 18 or newer (`winget install OpenJS.NodeJS.LTS`, then reopen PowerShell).

```powershell
cd path\to\imu-indoor-tracker
powershell -ExecutionPolicy Bypass -File .\run.ps1
```
Or double-click `run.bat`. The first run checks for the actual Vite executable and installs dependencies if they are missing or incomplete, then prints a laptop URL and a phone URL. Open `https://localhost:5173` in Chrome or Edge and accept the self-signed certificate warning (Advanced, then Proceed).

Manual alternative:
```powershell
cd frontend
npm install
npm run dev
```

## 2. Open it on your Android phone (same Wi-Fi)

1. Connect the phone and laptop to the same Wi-Fi network.
2. Run `run.ps1`. It prints lines like `https://192.168.1.23:5173`.
3. On the phone, open that address in Chrome and choose Advanced, then Proceed (unsafe). The certificate is self-signed, and HTTPS is required for sensor access.
4. Tap **Start Sensors** and allow any sensor prompt.
5. If the phone cannot connect, allow Node.js through Windows Firewall for Private networks (a prompt appears the first time), and check that the Wi-Fi does not isolate clients (some guest or office networks do).

Plain `http://192.168.x.x` will **not** deliver sensor data in Chrome because it is not a secure context. Keep `HTTPS=1` (the default).

### Alternative: secure tunnel (any network, no certificate warning)
Copy `.env.example` to `.env` and set `HTTPS=0` (the tunnel provides HTTPS), start the dev server, then in a second PowerShell window:
```powershell
winget install Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:5173
```
It prints a public `https://….trycloudflare.com` URL that works on any phone until you close the command.

## 3. Deploy publicly so your manager can open it from anywhere

Deploy the built site to any static HTTPS host. Each phone runs the app itself and reads its own sensors, so two phones never share a stream.

**Netlify**
1. Push this folder to a GitHub repository.
2. In Netlify choose Add new site, then Import from Git, and pick the repository. `netlify.toml` already sets base `frontend`, the build command and the publish folder `dist`.
3. Send your manager the `https://….netlify.app` URL.

**Netlify drag-and-drop**: run `npm run build` in `frontend`, then drag the `dist` folder onto https://app.netlify.com/drop.

**Vercel**: import the repository, set Root Directory to `frontend`, preset Vite, deploy.

**Cloudflare Pages**: root directory `frontend`, build command `npm run build`, output directory `dist`.

**GitHub Pages**: set `BASE=/your-repo-name/` in `.env`, run `npm run build` in `frontend`, and publish the `dist` folder.

## 4. Using the app

Two tabs share the same real-sensor module (`sensors/sensorManager.ts`):

**Live 3D position tracking** (opens first)
1. Tap **Start Sensors** and allow any prompt. Wait until accelerometer and orientation show "live".
2. Choose the start point: type X/Y in mm, press a tile-centre button, or tap the floor in the 3D view. The open circle marks it.
3. Choose the initial direction the phone's top edge faces: 0° = up the map (+Y), 90° = right (+X), clockwise.
4. Put the phone flat, screen up, on that spot facing that way, and press **Calibrate Starting Position** (hold still for 2 s).
5. Press **Start Tracking**, then carry the phone flat in front of you and walk. The marker, heading arrow, highlighted tile and orange trail follow the estimate. **Pause**, **Resume**, **Reset Position**, **Recalibrate** and **Clear Movement Trail** are available.
6. Validation: walk into another tile, walk back to the start and press **Record return check**. The app shows the measured difference and never corrects it automatically.

Floor: 1200 × 1200 mm, four 600 × 600 mm tiles, origin at the bottom-left. Zone 1 = R1C1 (X 0–600, Y 0–600), Zone 2 = R1C2 (X 600–1200, Y 0–600), Zone 3 = R2C1 (X 0–600, Y 600–1200), Zone 4 = R2C2. Column = floor(X / 600), row = floor(Y / 600). Position updates use X += d·sin(heading), Y += d·cos(heading), with heading in degrees clockwise from +Y.

**Sensor diagnostics** (unchanged): Start/Stop, per-sensor status, units, Hz, last update, permissions, validation tests, CSV/JSON export. The raw magnetometer is reported honestly as unavailable when the browser does not expose it.

### How the positioning engine works, and its limits
- **Start position is declared by you.** An IMU cannot find its absolute location, so everything is relative to the calibration point.
- **Heading** integrates the gyroscope yaw rate, is pulled toward the orientation sensor, and is weakly corrected by the compass when it agrees (within 30°). It is only updated while the phone is roughly flat. Otherwise it is held and says so.
- **Walking mode** detects steps from the filtered accelerometer, scales the nominal step length slightly with step bounce, and moves the position one step at a time. Positions are clamped to the floor.
- **Sliding mode** in the IMU tracker keeps the position unchanged. Step detection does not measure sliding distance. For a phone physically sliding over the floor, select **Live Camera Tracking** (not IMU Tracking) and use the camera optical-flow pipeline after locking the floor calibration.
- **Uncertainty** comes from a simple model (15% step-length error plus a heading-bias term). It is a planning figure, not a measured accuracy, and is hidden in sliding mode.
- All thresholds (step threshold 1.2 m/s², minimum step gap 350 ms, filter gains) are untested starting values. A 1.2 m floor is only two or three steps wide, so expect coarse results; tune them from your logs.

## 4b. Live camera tracking (added in this version)

A **Tracking mode** selector at the top of every page chooses what drives the 3D marker:

1. **IMU Tracking**: the original engine only.
2. **Live Camera Tracking**: position comes only from camera fixes.
3. **Hybrid Tracking (Camera + IMU)**: the IMU moves the estimate between camera observations; every absolute camera fix is blended in using both uncertainties and also corrects the IMU heading. If the two disagree by more than 3σ, the camera wins ("re-acquired"). The source of each update (IMU, Camera or Hybrid) is shown and logged.

Selecting Camera or Hybrid starts the camera (the click is the user gesture the browser needs). The **Camera & calibration** tab has the full controls.

**How the camera finds where the phone is**
- **Registered ArUco markers (recommended, absolute, no drift).** Print the markers (tab section 5), stick them flat on the floor, and register each one's centre (X, Y in mm, origin bottom-left of the floor), printed size and direction in the calibration table (section 4). The default is IDs 0–3 at the centres of the four tiles, 100 mm, top edge facing +Y. One visible marker is enough: its four corners give a floor-to-image homography, from which the camera pose and so the phone's X/Y, height and heading follow. Markers whose fit error exceeds 4 px are rejected.
- **Manual tile corners (when no marker is visible).** Section 3: choose the whole floor or one tile, press Select corners, tap its four corners (bottom-left, bottom-right, top-right, top-left of the floor plan) on the frozen frame. That gives one absolute fix.
- **Optical-flow follow (relative, drifts).** After you lock the 4 floor corners, the engine enables optical flow and tracks visible floor features from frame to frame. It can estimate relative camera movement without a marker remaining in view, but it can drift or lose tracking on smooth, reflective, blurred, low-texture or changing-light floors. It is not a millimetre-accuracy guarantee. In hybrid mode flow is not used for corrections.
- **Tile-boundary detection (cyan).** Straight edges (Sobel + Hough) drawn over the video as candidates. They are **not** used for position, because a tile outline alone cannot say which tile you are looking at or how far you are from it. Plain or low-contrast floors may give none; use markers or manual corners then.

**Camera model.** The camera's focal length is assumed to be 0.75 × the image width (editable). Looking straight down, X/Y does not depend on it; on tilted views it does, so hold the phone roughly flat. The heading is the direction of the image's "up" edge (phone held in portrait). The camera lens is not at the phone's centre: enter its offset in the Camera model section to correct for it.

**When tracking is lost.** If no registered marker has been seen for 1.2 s (and optical flow, if on, has too few matches), the app shows "TRACKING LOST" over the video and in the status rows, and holds the last camera position. In hybrid mode the IMU carries on alone and the status says so.

**Confidence.** The app shows measured fit quality (marker reprojection error in px, number of markers) and an uncertainty in mm from a simple error model, labelled as a model. It shows no percentage "confidence".

**Phone use.** Open the same HTTPS address on the phone (section 2); camera permission needs HTTPS. Select **Live Camera Tracking**, allow the rear camera, and point it at the actual 2×2 tile floor area—not at the laptop, ceiling, or your hand. Keep the phone camera facing down, roughly parallel to the floor, and at a steady height. Calibrate the four outer corners of the 2×2 tile area on a frozen frame, then lock calibration. Start with a slow 10–20 cm slide and watch the phone's own map first; the laptop monitor mirrors that state. Use the front-camera button only to test; its mirror geometry is not corrected.

## 5. Status of features

**Code paths present in this project**
- Real phone camera acquisition through `getUserMedia`.
- Manual four-corner floor calibration and optical-flow propagation.
- Phone-to-laptop WebSocket relay for state snapshots and JPEG camera frames.
- Laptop monitor view for remote camera, position, heading and sensor telemetry.

**Not verified in this delivery**
- End-to-end behaviour on your specific Android phone, laptop, Wi-Fi network and four tiles.
- Actual sliding distance accuracy, rotation accuracy, optical-flow stability, and sensor permission behaviour on your device.
- A successful production build on this delivery. Run `npm ci` / `npm run build` locally to verify dependencies and compilation.

**Not yet tested (please verify on your phone)**
- A real phone camera: permission prompt, rear-camera choice, marker detection under your lighting and at your distance, printed marker size, the focal-length default
- Hybrid with real IMU steps (the camera test above had no motion sensors)
- Tile-line detection on your actual floor (tile contrast and grout colour decide whether it finds anything)
- Optical-flow drift on your floor
- The 3D scene rendering and touch controls (OrbitControls) on your Android phone
- Step detection and heading behaviour with real walking, and all thresholds
- Compass correction on your device
- Windows scripts (`run.ps1`, `run.bat`) on Windows

**Not implemented**
- Validated accuracy figures on your floor (the uncertainty is a model, not a measurement).
- Automatic localisation from tile outlines alone (deliberately not done, see 4b). AprilTag-family dictionaries (ArUco 36h12 is used).
- Lens distortion correction (phone cameras are close to rectilinear; strong wide-angle lenses will add error near the image edges).
- No backend or database.

## 4c. First controlled sliding test (recommended)
1. Put the phone on the floor with the rear camera facing down. Ensure the camera preview visibly shows all four tiles and their grout lines. If the preview shows the laptop keyboard or fabric, stop and point it at the floor.
2. On the phone choose **Live Camera Tracking**. Start the camera and allow permission.
3. In Camera & calibration, freeze a frame and tap the four OUTER corners of the complete 2×2 tile area in the order requested by the app. Lock calibration.
4. Confirm the status says calibration is locked and optical flow has features. If tracking says lost or features remain at zero, improve lighting/focus, avoid glare, and ensure the floor texture/grout lines are visible.
5. Place the phone at the four-tile intersection (+) and set the reference point there. Do this after floor calibration.
6. Start camera tracking and slide the phone slowly 10–20 cm in a straight line while keeping its height and tilt unchanged. First observe the map on the phone, then compare the laptop monitor.
7. Rotate the phone in place. The heading indicator should change; position should remain approximately in place. Repeat in the other direction.
8. Repeat each test 3 times and compare return-to-start error. Do not treat one successful run as a validated accuracy result.

**Important:** The laptop monitor is a mirror of the phone's estimate. It cannot improve a bad camera fix or create motion data that the phone did not measure. The camera image must contain the floor being tracked.

## Troubleshooting
- *No sensor data*: use HTTPS, open the page directly (not in an embedded frame), and tap Start Sensors. Desktop browsers have no motion sensors and will report "Not supported".
- *Camera blocked*: use the https:// address (a certificate warning is fine), allow the camera in the browser's site settings, and close other apps using the camera.
- *Markers not detected*: print at 100% scale, keep them flat and matte, make sure the whole black square and a white margin are in view, and register the same IDs in the table.
- *Port in use*: change `PORT` in `.env`.
- *`run.ps1` blocked*: use the `-ExecutionPolicy Bypass` command above, or `run.bat`.

---

## 5. Live phone → laptop monitoring (same Wi-Fi, no cloud)

The **phone** reads its own sensors and camera, runs calibration and the position estimator, and sends the results over a local WebSocket
(`wss://<laptop-ip>:5173/ws`, served by the same Vite server, file `frontend/server/relay.ts`). The **laptop** only displays them.

1. Laptop and phone on the same Wi-Fi (not a guest network with client isolation).
2. Laptop: `powershell -ExecutionPolicy Bypass -File .\run.ps1` (adds a Private-network firewall rule if run as Administrator, otherwise prints the command).
3. Laptop browser: `https://localhost:5173` (desktop browsers now open the monitoring dashboard automatically; `/#monitor` also forces monitor mode). To force the phone interface on a desktop browser use `/#phone`. The `#monitor` route is handled by the application router.
4. Phone, Chrome: the `https://<laptop-ip>:5173` address that run.ps1 prints, without `#monitor`. Accept the certificate warning once (Advanced > Proceed), or make it trusted:
   - `winget install FiloSottile.mkcert`, then `powershell -ExecutionPolicy Bypass -File .\scripts\make-cert.ps1`
   - copy `certs\rootCA.crt` to the phone and install it (Settings > Security > Encryption & credentials > Install a certificate > CA certificate), then restart run.ps1.
5. The phone page shows "Laptop link: connected". The dashboard shows Phone / Camera / WebSocket / Sensors status and the session id.

Each phone page load has its own session id. The relay forwards state and camera frames only to dashboards watching that exact session, so readings from two phones never mix.
Camera frames are JPEG, 480 px wide, about 6 per second, and are sent only while a dashboard is open. The phone sends the live camera video, not the frozen calibration snapshot. State is sent about 10 times a second.

### Reference point and movement (Start here tab)
1. Start camera, Calibrate floor (tap the 4 outer corners: top-left, top-right, bottom-right, bottom-left), Lock calibration.
2. Put the phone flat on the + where the four tiles meet and press **SET REFERENCE POINT** (default X 600, Y 600 mm; editable, saved in the browser).
   It stores the sensor snapshot, calibrates the IMU (if sensors are on) and stores the camera reference. Camera position is then shown as
   reference + (camera position now − camera position at the reference).
3. Choose **Phone sliding on floor (camera)** or **Phone carried while walking (steps)**. Walking uses step detection; calibrate the step length with a known distance.
4. Move the phone. The panel shows start X/Y, current X/Y, ΔX, ΔY, direction, distance, tile, source and status; the laptop shows the same.

### What has been tested and what has not
**Verification status:** source-level implementation is provided, but a real Android phone, Windows firewall, trusted certificate and your physical marble floor have not been verified in this delivery. Do not treat a successful local page load or WebSocket connection as proof that camera frames or movement estimates are working. Confirm the dashboard counters, frame timestamp, flow-feature count and tracking status during the physical test.
Do not treat the validation test (move 100 mm on your real floor and compare) as passed until you have done it.

Limits: sliding tracking is optical flow and can drift or report LOST on plain or reflective floor; absolute phone position uses an assumed focal length (0.75 × image width);
no millimetre accuracy is claimed. Uncertainty is shown only where the code calculates one, and it is a model estimate.

## Updated sliding-mode IMU behavior (2026-11-19)
- Sliding mode now uses time-based gravity filtering rather than a fixed per-sample filter gain (which was too slow on many phones).
- Calibration resets the slide integration/filter state so old velocity or gravity estimates do not contaminate a new run.
- Stationary detection and velocity leak were adjusted for short slide tests.
- Important: IMU-only sliding is still a short-term estimate and cannot reliably determine constant-speed motion or absolute distance. For reliable floor movement, use the camera calibration/optical-flow or registered floor markers. Test on your specific Android phone; sensor availability varies by browser/device.


## Tracking repair update (2026-11-19)

The first-run tracking mode now defaults to IMU so a walking test can run without first starting the camera. Walking step detection uses a more sensitive threshold and hysteresis, validates accelerometer samples, and updates the live position/trail/counters/speed for every detected step. The Stop and Pause controls remain available. See `REPAIR_NOTES.md` for the changes, test status, and sensor/positioning limitations.


## 5. Accelerometer milestone demo (priority)
For the requested phone-to-cloud-to-dashboard demonstration, follow [DEPLOY_NOW.txt](DEPLOY_NOW.txt) and [ACCEL_TEST.md](ACCEL_TEST.md).

- Laptop dashboard: `https://YOUR-VERCEL-DOMAIN/#accel`
- Phone sender: `https://YOUR-VERCEL-DOMAIN/#accel-send`
- Optional original camera/tile tracker: `https://YOUR-VERCEL-DOMAIN/#tracker`

The Firebase REST transport requires only `VITE_FIREBASE_DATABASE_URL`. It does not use the old local WebSocket relay, which is unavailable on a static Vercel deployment.
