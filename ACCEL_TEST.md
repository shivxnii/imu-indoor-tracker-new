# Accelerometer streaming test (Step 1)

Goal: prove the chain **phone accelerometer -> Firebase Realtime Database -> live dashboard**. Raw X/Y/Z only, no positioning.
The tracker app and its camera features are untouched; this is a separate page inside the same app.

The plain address now opens this test (phones get the sender, laptops the dashboard). The camera tracker is at `/#tracker`.

| Page | URL | Open it on |
|---|---|---|
| Phone sender | `https://<your-site>/#accel-send` | the Android phone (HTTPS is required for motion sensors) |
| Dashboard | `https://<your-site>/#accel` | laptop (or any browser) |

Both pages use the same **Session code** (default `test1`). Links to both are also on the tracker's start screen.

## One-time Firebase setup (about 15 minutes)
1. console.firebase.google.com > Add project (Analytics not needed).
2. Build > **Realtime Database** > Create database > pick a region > start in **test mode**.
3. Project settings > Your apps > **Web** (`</>`) > register app > copy the `firebaseConfig` values.
4. Put them in `.env` next to `.env.example` (local) and in Vercel > Settings > Environment Variables (deployed):
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_DATABASE_URL`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`.
   `VITE_FIREBASE_DATABASE_URL` is the URL shown at the top of the Realtime Database page. Redeploy after adding variables.
5. Optional but recommended: paste `database.rules.json` into the Realtime Database **Rules** tab. It opens only `/accel/<code>` (no login), which is fine for a short test but not for anything sensitive.

## Run the test
`cd frontend && npm install && npm run dev`, or just use the Vercel link.

1. **Stationary:** phone flat, screen up. Phone page > *Start streaming (phone sensor)*. Dashboard shows X/Y/Z, the 15 s chart, samples per second and delay. Check 1 turns **STABLE** (std < 0.15 m/s² on all axes); with gravity included Z is about +9.8 on Android.
2. **Directional:** set send rate to 30 Hz, then one straight stroke each: left, right, forward, back. Check 2 shows which axis responded most, and *Detected strokes* names the direction (left = X first goes negative, forward = Y first goes positive).
3. **Streaming:** the Data pill stays *live*; the table shows received samples per second, delay in ms and missed samples.
4. The **Milestone checklist** on the dashboard ticks the five things the test must establish (sensor live, cloud receives, real-time updates, four directions detected, stationary stable). Ticks stay until you press Clear. Simulated data never ticks item 1, and the Local demo never ticks item 2, so a full 5/5 means the real phone and Firebase were used.
5. *Download CSV* saves what the dashboard saw, for the report.

No phone handy? Use **Start simulated data** on the sender page (it generates rest + left/right/forward/back strokes) or the **Local demo** backend (two tabs, no Firebase).

## Notes
- Browsers cap `devicemotion` at roughly 60 Hz; 100-1000 Hz needs a native app later. 10 Hz is the target for this milestone.
- iOS Safari asks for motion permission on the button tap and reports the *gravity-included* signs inverted compared to Android. The *Without gravity* option and the stroke detector are not affected.
- The tracker's own phone-to-laptop link (`/ws`) only exists in the local dev server (`run.ps1`); it cannot work on Vercel. This test does not use it.
- Samples are written to one node per session (`/accel/<code>/live`, overwritten), so storage does not grow.
