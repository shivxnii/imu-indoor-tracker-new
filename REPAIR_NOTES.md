# Repair notes — IMU Indoor Tracker

## Changes made

1. `frontend/src/tracking/tracker.ts`
   - Reduced the walking step threshold from 1.2 to 0.75 m/s² as a more sensitive starting point.
   - Added a lower release threshold (hysteresis) to avoid counting the same impact more than once.
   - Rejects incomplete/non-finite accelerometer samples.
   - Resets step timing when a new tracking run starts.
   - Updates X/Y, trail, step count, distance, uncertainty, clamp status, heading and cadence-based speed on each detected step.
   - Keeps the existing camera-fusion and sliding-mode functions.

2. `frontend/src/tracking/mode.ts`
   - IMU mode is now the first-run default, so camera availability cannot silently gate a basic walking test.
   - Uses a new preference key so an old saved Hybrid setting does not override the new default. Users can still select Camera or Hybrid.

3. `frontend/src/sensors/sensorManager.ts`
   - Isolates sample-listener exceptions so one consumer cannot interrupt sensor delivery to the others.
   - Adds a clear diagnostic if neither DeviceMotion nor Generic Sensor accelerometer APIs are exposed.
   - Guards `start()` in non-browser contexts.

## Continuous operation

The existing animation-frame loop in `Floor3D.tsx`, camera processing loop in `vision/engine.ts`, and sensor event listeners remain continuous while their respective features are running. No automatic tracking timeout was added. The existing Stop and Pause controls remain available intentionally; the app should not become impossible to stop.

## Important physical limitations

- IMU walking mode is step-based dead reckoning. It updates position only when a step is detected. Its coordinates drift and depend on the user's configured step length and heading.
- IMU sliding mode integrates acceleration and is inherently drift-prone. It cannot reliably recover constant-speed motion or absolute position from accelerometer data alone.
- Camera mode requires a valid floor calibration, registered markers, or another supported visual anchor. Optical flow can drift or lose tracking on low-texture, reflective, blurred, or changing-light floors.
- The lower step threshold is a tunable starting value, not a universally correct threshold. If the device counts false steps, increase `STEP_THRESHOLD`; if it misses real steps, lower it carefully.

## Validation performed here

- Transpiled 41 TypeScript/TSX source files with the installed TypeScript compiler: zero syntax diagnostics.
- A full `npm run build` could not be completed in this environment because the uploaded archive does not contain installed npm package contents (`vite/client` is missing), and dependency installation did not complete. Run `npm ci` in `frontend` on your Windows machine, then `npm run build`.
- Real sensor, camera, permission, network, and floor-accuracy tests require your Android device and physical environment. They cannot be truthfully certified from a static source review.
