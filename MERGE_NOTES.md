# Merge notes

## What this version is
* **Base: the earlier, better tracker** (`imu-indoor-tracker-repaired`): phone camera + floor calibration + 3D floor map, laptop live monitor, IMU / Camera / Hybrid modes. It is the home page again.
* **Kept from the newer zip** (`yardwise-accelerometer-demo-final`): the Firebase accelerometer test pages (`/#accel`, `/#accel-send`), its simpler Firebase connection (only the database URL), `vercel.json`, `database.rules.json`, `ACCEL_TEST.md`.
* **Not kept:** the newer zip made the Firebase test the home page and demoted the tracker to `/#tracker`. That is reversed.

## New in this version
1. **Movement from the still / reference point in cm** (laptop monitor and phone): ΔX, ΔY, straight-line distance, path length, direction and the model uncertainty, all in centimetres. The reference is the start point (default: floor centre, 60.0 cm / 60.0 cm). Camera and Hybrid modes give dependable values once the floor calibration is locked; IMU-only distance drifts (the screen says so).
2. **All accelerometer values on the laptop:** including gravity X/Y/Z, without gravity X/Y/Z, totals |a|, rotation rate, sensor rate, a 10 s live chart, and CSV download of every raw sample. The phone sends every raw sample (about 60 per second), not only the 10 Hz position updates. The phone screen shows the same values.
3. **Cloud sync of the tracker** (`sync/relayUrl.ts`): the phone and laptop connect to `VITE_RELAY_URL` when it is set, otherwise to the dev server's own `/ws`. Vercel cannot hold WebSocket connections, so a deployed site needs the relay running somewhere: `npm run relay` (new `server/standalone.ts`, reads `PORT`). Examples: a free Render web service with Root Directory `frontend`, Build Command `npm install`, Start Command `npm run relay`; then `VITE_RELAY_URL=wss://<service>.onrender.com`.

4. **Quick start button on the phone** (`components/QuickStart.tsx`, top of the app): one tap does IMU mode + sliding movement, starts the sensors, sets the floor centre (60 cm / 60 cm) as the reference, calibrates (phone still for 2 s) and starts tracking. **Zero here** makes the current spot the new still point (cm readout restarts at 0). Before this, the reference-point button was hidden in the "Camera & calibration" tab and Camera mode shows no X/Y until the floor grid is locked.
5. **Bug fixed: the map never moved in IMU sliding mode.** `fusion.ts` calls `tracker.setVisionOk(false)` every 200 ms and `setVisionOk` zeroed the sliding velocity on every call, so speed could never build up. It now resets only when the camera state actually changes. Also the sliding velocity damping was lowered from 0.45 to 0.2 per second (`SLIDE_LEAK` in `tracking/tracker.ts`) because 0.45 under-read a 25 cm slide by about 30% in simulation. 0.2 is a tuned guess: check it on the real phone.

## Tested here (no real phone or camera)
* Type check and production build pass.
* Real relay (in the dev/preview server and the stand-alone one): a phone message with the new motion data and a binary camera frame reached a laptop client unchanged.
* The laptop dashboard, fed by a simulated phone through the real sync code, showed the cm values (+8.2 / -4.7 cm, distance 9.4 cm) and every accelerometer row.
* Simulated accelerometer strokes through the real tracker: after the fix a 25 cm push reads about 22 cm in the right direction (right, left, up, down all correct); standing still stays at 0 mm. The one-tap Quick start was run end to end in a simulated phone (tap, calibrate, track, push, Zero here).
* `VITE_RELAY_URL` forms (`wss://host`, `https://host`, host only, with/without `/ws`) resolve correctly.
Not tested: real phone sensors, the camera/floor calibration, and your own hosted relay. Those need your devices.

## If the live sync does not work after deploying
The relay must speak the same messages as `server/relay.ts` (hello / state / select, binary JPEG frames). If your already-hosted relay behind `VITE_RELAY_URL` was written differently, host `npm run relay` instead.
