# Yardwise accelerometer demo — quick deployment

## What this demo does
This is the first milestone only: **physical phone accelerometer → Firebase Realtime Database → live laptop dashboard**. It does not use the camera, tile detection, floor calibration, or positioning calculations. The existing camera/tracker project remains available separately at `/#tracker`.

## Deploy to Vercel (fast path)
1. Extract the ZIP and push the contents of the `imu-indoor-tracker` folder to your GitHub repository.
2. In Vercel, import that repository (or update your existing project).
3. Set **Root Directory** to `frontend`.
4. Framework preset: **Vite**; Build Command: `npm run build`; Output Directory: `dist`.
5. In Firebase Console, open your existing `yard management` project. Go to **Build → Realtime Database** and create the database if it does not exist. Copy the exact Database URL displayed at the top.
6. In Vercel → Project → Settings → Environment Variables, add:
   - Key: `VITE_FIREBASE_DATABASE_URL`
   - Value: the exact Realtime Database URL (example format only: `https://your-project-default-rtdb.firebaseio.com`)
   - Select Production (and Preview if you use preview deployments).
7. In Firebase Realtime Database → Rules, publish the temporary prototype rules below.
8. Redeploy. Vite reads `VITE_` variables at build time, so redeployment is required after changing the variable.

## Temporary Firebase rules for this demo
The project contains the same rules in `database.rules.json`. For a quick demo, paste and Publish:

```json
{
  "rules": {
    ".read": false,
    ".write": false,
    "accel": {
      "$code": {
        ".read": true,
        ".write": true,
        "live": {
          ".validate": "newData.hasChildren(['n','t','ax','ay','az'])"
        }
      }
    }
  }
}
```

These rules intentionally allow unauthenticated read/write access to `/accel/<session-code>`. This is acceptable only for a short, non-sensitive prototype demonstration. Do not use for production or personal data.

**Firebase setup simplification:** this implementation uses the Realtime Database REST + Server-Sent Events interface. It requires only the database URL; no Firebase Web App registration, API key, auth domain, project ID, service account, or extra server is needed.

## Demo URLs after deployment
Replace `YOUR-VERCEL-DOMAIN` with your deployed domain:

- **Laptop dashboard:** `https://YOUR-VERCEL-DOMAIN/#accel`
- **Phone sender:** `https://YOUR-VERCEL-DOMAIN/#accel-send`
- **Existing optional camera tracker:** `https://YOUR-VERCEL-DOMAIN/#tracker`

Use the same session code (`test1` by default) and select **Firebase (cloud)** on both devices. On the phone tap **Start streaming (phone sensor)** and allow motion permission. Leave the phone page open. The laptop should show the exact X/Y/Z sample values sent by the phone.

## Local development
The Vite config uses the project root as its env directory. In PowerShell, from the extracted `imu-indoor-tracker` folder:

```powershell
Copy-Item .env.example .env.local
notepad .env.local
```

Paste your actual URL into `.env.local`, save, then:

```powershell
cd frontend
npm install
npm run dev -- --host 0.0.0.0
```

Use the HTTPS URL printed by Vite on the phone. If the phone browser warns about the development certificate, accept it for local testing. The deployed Vercel URL is HTTPS automatically.

## Test protocol (senior's acceptance criteria)
1. **Stationary:** lay the phone flat, screen up. Start streaming at 10 Hz. Dashboard values should be stable with minor noise. Android commonly shows about +9.8 m/s² on Z when gravity is included.
2. **Directional:** keep the phone flat and top edge pointing away. Move it in one straight stroke left, right, forward, backward. Dashboard shows the actual raw values and identifies the axis with the largest response. Axis/sign mapping depends on device orientation and is an observation, not a guaranteed universal mapping.
3. **Streaming:** confirm sample count rises, incoming rate is near 10/s, and the dashboard Data indicator remains live.
4. **Evidence:** use Download CSV on the dashboard to save the exact received samples.

## Important sensor note
The browser `devicemotion` API reports acceleration in the phone's coordinate frame, not room/world coordinates. `accelerationIncludingGravity` includes gravity; `acceleration` may be null on some phones. This demo displays the raw X/Y/Z values, and can optionally show gravity-free values if the phone/browser supplies them. It does not calculate distance or position from acceleration.
