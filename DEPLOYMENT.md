# BOC VR: production setup and Quest 3 build

```
Trainer's browser ──https──▶ Dashboard (Vercel, Next.js)
                              │  /api/* is proxied to the backend, so the sign-in cookie stays on the dashboard's domain
                              ▼
Quest 3 app ──https/wss──▶ Backend (Render, Singapore, always on: Node/Express)
   polls /api/vr/next          ├─ /realtime voice relay ──wss──▶ OpenAI Realtime   (OpenAI key lives only here)
   voice over /realtime        ├─ /api/live dashboard updates (WebSocket, one-time tickets)
                               └─ Prisma ──TLS──▶ Neon PostgreSQL (Singapore)
```

Why the backend is not on Vercel: the voice relay keeps one WebSocket open for the whole conversation (10+ minutes)
and holds session state in memory. Vercel Functions close WebSockets when they reach their time limit, which
would cut the AI customer off mid-sentence.

## Secrets: where each one lives

| Secret | Lives in | Never in |
|---|---|---|
| `OPENAI_API_KEY` | Render environment (and `BOC_Backend/.env` on the dev PC) | APK, repository, dashboard |
| `DATABASE_URL` (Neon) | Render environment | APK, repository, dashboard |
| `VR_DEVICE_TOKEN` | Render environment + the APK (via untracked `BOC_VR/build-config.json`) | repository |

The headset token only lets a device fetch its training sessions and talk to the voice relay. Rotate it by changing
`VR_DEVICE_TOKEN` on Render and rebuilding the APK (or pushing a new `boc_config.json`, below).

## 1. Database (Neon)

1. In Vercel: Storage → Marketplace → Neon → Create, region **Singapore (aws-ap-southeast-1)**.
2. Copy the **pooled** connection string (`postgresql://...neon.tech/...?sslmode=require`).
3. From this PC, create the tables and the first administrator:
   ```powershell
   cd BOC_Backend
   $env:DATABASE_URL = "<Neon connection string>"
   npm run db:migrate
   npm run admin:create -- --name "Training Admin" --email you@example.com
   Remove-Item Env:DATABASE_URL
   ```
   The dashboard's first-run setup page is disabled on a hosted backend on purpose.

## 2. Backend (Render)

`render.yaml` (repo root) describes the service (Singapore, Starter, health check `/healthz`, auto-deploy off).
Render → New → Blueprint → pick the repository, then enter the secret values it asks for:

| Variable | Value |
|---|---|
| `OPENAI_API_KEY` | the OpenAI key |
| `DATABASE_URL` | Neon connection string |
| `VR_DEVICE_TOKEN` | 32+ random characters (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`) |
| `DASHBOARD_ORIGINS` | the dashboard URL, e.g. `https://boc-vr-dashboard.vercel.app` |

`PUBLIC_DEPLOYMENT=1` makes the server refuse to start if any of these is missing or unsafe, stops treating any
request as "local", and requires the headset token on the voice relay and the legacy `/chat`, `/transcribe`,
`/speak` endpoints. `SAVE_TRANSCRIPTS=0` because the container disk is temporary (transcripts are in the database).
Every start runs `prisma migrate deploy`.

## 3. Dashboard (Vercel)

Import the repository, **Root Directory `BOC_Dashboard`**, framework Next.js. Environment variables (Production),
both read at build time:

```
BACKEND_URL=https://<backend>.onrender.com
NEXT_PUBLIC_LIVE_URL=wss://<backend>.onrender.com/api/live
```

Vercel's Hobby plan is for non-commercial use; a bank pilot belongs on Pro.

## 4. Quest 3 app (APK)

1. Copy `BOC_VR/build-config.example.json` to `BOC_VR/build-config.json` (untracked) and fill in
   `backendUrl` (`https://<backend>.onrender.com`), `deviceToken` (= `VR_DEVICE_TOKEN`) and `deviceId`.
2. Unity → **BOC → Build → Quest 3 APK**, or headless with Unity closed:
   ```powershell
   & "C:\Program Files\Unity\Hub\Editor\6000.3.11f1\Editor\Unity.exe" -batchmode -quit -projectPath BOC_VR -executeMethod BOC.EditorTools.BOCQuestBuild.BuildApk -logFile build.log
   ```
   Output: `BOC\Builds\BOC_VR_Quest3.apk`. The build switches to Android, sets IL2CPP/ARM64/Vulkan/ASTC, package
   `com.bocvr.training`, adds the wall colliders, keeps only Meta Quest support in OpenXR (Android XR support is
   turned off), writes the config into the build and deletes it again afterwards. With an `https` backend, plain
   http is blocked in the app.
3. Install (you do this): `adb install -r Builds\BOC_VR_Quest3.apk`, or drag it into Meta Quest Developer Hub.
   The app is under Library → Unknown Sources.

**Change the backend without rebuilding:** push a config file to the headset; it wins over the built-in one.
```powershell
adb push boc_config.json /sdcard/Android/data/com.bocvr.training/files/boc_config.json
```
(same fields as `build-config.json`.)

**In the headset:** the app opens on a "Waiting for your trainer" card. When the trainer presses Start training on
the dashboard, the headset picks the session up within about 2 seconds, the card disappears and the customer
starts talking. Left controller menu button = finish. If the server cannot be reached or rejects the token, the
card says so and keeps retrying. The microphone permission is asked once at first launch.

## Local development

`Start-BOC.cmd` / `Stop-BOC.cmd` / `Status-BOC.cmd` in the BOC folder start and stop PostgreSQL, the backend
(:3000) and the dashboard (:3100); logs go to `BOC\logs`. `Start-BOC-LAN.cmd` also makes the backend reachable by a
Quest on the same Wi-Fi (build the APK with `backendUrl` `http://<PC address>:3000`; the headset token is required,
and Windows Firewall will ask once). The Unity Editor on this PC needs no token.
