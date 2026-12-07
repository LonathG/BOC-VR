# BOC VR Training Platform: dashboard, assessment and VR link

The trainer dashboard creates a training session, the Quest headset picks it up and the trainee talks to the AI customer. When the trainee finishes, the backend scores the conversation and the dashboard updates live, with no refresh.

```
Trainer (browser)                 Node backend (BOC_Backend, one process)            Unity / Quest
Next.js dashboard :3100  ──REST──▶  Express  /api/...   (auth, sessions, analytics)
        ▲                           │                                                 polls GET /api/vr/next
        └──── WebSocket /api/live ◀─┤  training/  (lifecycle, assessor, audit) ◀───── POST /api/vr/sessions/:id/complete
                                    │  realtime/relay.js  /realtime  ◀──────────────▶ voice (OpenAI Realtime)
                                    └─ Prisma ─▶ PostgreSQL 17  localhost:5432/boc_training
```

The existing voice relay and the dashboard API share one Node server and one port. The OpenAI key stays only on that server.

## First-time setup

Run each command from the folder named.

0. Database: start PostgreSQL (see [Database](#database)). It must be running before the backend starts.
   ```powershell
   C:\Users\LONATH\PostgreSQL\start-postgres.cmd
   ```
1. Backend (`BOC_Backend`)
   ```powershell
   npm install
   copy .env.example .env      # skip if .env already exists; then add OPENAI_API_KEY
   npm run db:migrate          # creates the tables (already done on this PC)
   npm start                   # http://127.0.0.1:3000
   ```
2. Dashboard (`BOC_Dashboard`)
   ```powershell
   npm install
   npm run build
   npm start                   # http://localhost:3100
   ```
   During development `npm run dev` also serves port 3100.
3. Open http://localhost:3100 on the backend PC. The first visit asks you to create the administrator account. For safety, this only works from the backend PC and only while no users exist. Administrators can then add trainers under Settings → Users.

## Running a training session

1. Dashboard → **New training session**. Enter the trainee, scenario and language, then click **Start training**. The session shows *Waiting for VR connection*.
2. In Unity (Editor or Quest) the scene waits for the dashboard. Within about 2 seconds it claims the session, and the AI customer starts the conversation. The dashboard moves to *VR connected*, then *Training in progress*, and the transcript streams in.
3. Finish in either of two ways:
   - The trainee presses the **left controller menu button** (or **F10** in the Editor).
   - The trainer clicks **End & evaluate** on the dashboard.
4. The status changes to *Evaluating performance*, then *Assessment completed*. That takes 25 to 40 seconds. The score, the breakdown, per-turn feedback and the coaching appear on their own.

If the headset drops, the session becomes *Connection lost*. The trainer can then either:
- reconnect the headset, so the conversation continues as a new segment, or
- evaluate the partial conversation, which is flagged for human review.

If the AI evaluation fails, the conversation is kept and an administrator can click **Retry evaluation**.

## Unity configuration

The Unity changes are kept small. None of them touches the realtime audio path.

| File | Change |
|---|---|
| `Assets/Scripts/Training/TrainingSessionLink.cs` (new) | Polls the backend for the next dashboard session, sends the completion event plus a backup copy of the transcript, and binds the finish input. |
| `Assets/Scripts/ConversationManager.cs` | Waits for a dashboard session instead of auto-starting, then applies its scenario, language and personality. Adds `CompleteTraining()`. Returns to waiting when a session ends. |
| `Assets/Scripts/Voice/RealtimeConversationController.cs` | Sends `trainingSessionId` in the start message and `completed` in the end message. Handles the server's `training_completed` event. |
| `Assets/Scripts/Voice/Editor/VoiceTestRunner.cs` | Editor-only test commands `backend <url>` and `finish`. |

`TrainingSessionLink` is added to the ConversationManager object automatically. To change its settings, add it to that object yourself in the Inspector:

- **backendUrl**: `http://127.0.0.1:3000` in the Editor. On a Quest, use the PC's LAN address, such as `http://192.168.1.20:3000`. Also set the relay URL on `RealtimeConversationController` to `ws://192.168.1.20:3000/realtime`.
- **vrDeviceToken**: must match `VR_DEVICE_TOKEN` in the backend `.env`. It is required for a Quest, because only the backend PC itself may act as a headset without a token.
- **deviceId**: the name shown on the dashboard, for example `quest-1`.
- **waitForDashboardSession**: turn this off to run free practice conversations that are not assessed. That is the old behaviour.
- **finishBindings**: the input that ends the training.

For a Quest on Wi-Fi, also set `HOST=0.0.0.0` in the backend `.env` and allow port 3000 through Windows Firewall.

The dashboard has no in-headset UI yet. To show "Waiting for trainer…" or "Submitted" in VR, hook a UI to `onWaitingForSession`, `onSessionAssigned` and `onTrainingSubmitted`.

## Environment variables

Backend (`BOC_Backend/.env`, see `.env.example`):

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | (required) | Voice and assessment. Server-side only. |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | Use `HOST=0.0.0.0` for a Quest on the LAN. |
| `VR_DEVICE_TOKEN` | unset | Headset secret. Unset means only this PC is accepted as a headset. |
| `DATABASE_URL` | (required) | `postgresql://boc_app:<password>@localhost:5432/boc_training` |
| `DASHBOARD_ORIGINS` | `http://localhost:3100,http://127.0.0.1:3100` | Allowed origins for the live WebSocket. |
| `COOKIE_SECURE` | `0` | Set to `1` behind HTTPS. |
| `AUTH_SESSION_HOURS` | `12` | Sign-in lifetime. |
| `MAX_ACTIVE_TRAINING_SESSIONS` | `1` | Sessions allowed to run at once. Use one per headset. |
| `ASSESSMENT_MODEL` / `ASSESSMENT_REASONING` | `gpt-5.5` / `medium` | Model used for scoring. |
| `ASSESSMENT_CONCURRENCY` / `ASSESSMENT_TIMEOUT_MS` | `2` / `180000` | Assessment queue settings. |

Dashboard (`BOC_Dashboard/.env.local`, optional): `BACKEND_URL`, `NEXT_PUBLIC_BACKEND_PORT`, `NEXT_PUBLIC_LIVE_URL`.

## Database

PostgreSQL 17.12 (official EnterpriseDB build) is installed for the current Windows user. It needed no administrator rights and is not a Windows service.

| Item | Location / value |
|---|---|
| Programs | `C:\Users\LONATH\PostgreSQL\17` |
| Data | `C:\Users\LONATH\PostgreSQL\17-data` |
| Log | `C:\Users\LONATH\PostgreSQL\postgres.log` |
| Address | `localhost:5432` only (not reachable from the network) |
| Databases | `boc_training` (live), `boc_training_test`, `boc_training_test2` (automated tests) |
| App login | user `boc_app`, password in `C:\Users\LONATH\PostgreSQL\app-password.txt` (already in `BOC_Backend\.env`) |
| Superuser | user `postgres`, password in `C:\Users\LONATH\PostgreSQL\superuser-password.txt` |

Keep the two password files private. Move them into a password manager if you prefer, then delete them.

**Start and stop.** Run `start-postgres.cmd` or `stop-postgres.cmd` in that folder. PostgreSQL does not start on its own after a reboot. To start it at every sign-in, run this once in PowerShell:

```powershell
Register-ScheduledTask -TaskName "BOC PostgreSQL" -Trigger (New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME") -Action (New-ScheduledTaskAction -Execute "C:\Users\LONATH\PostgreSQL\start-postgres.cmd")
```

To run it as a Windows service instead, run `pg_ctl register -N BOC-PostgreSQL -D C:\Users\LONATH\PostgreSQL\17-data` from an administrator prompt.

**Schema changes.** Edit `prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>`. That command needs a shadow database, so give `boc_app` the `CREATEDB` right first. Apply changes elsewhere with `npm run db:migrate`. The earlier SQLite migrations are archived in `prisma/migrations-sqlite` and are no longer used.

**Backup.**

```powershell
$env:PGPASSWORD = Get-Content C:\Users\LONATH\PostgreSQL\superuser-password.txt
C:\Users\LONATH\PostgreSQL\17\bin\pg_dump.exe -h localhost -U postgres -Fc boc_training -f boc_training.dump
```

Restore with `pg_restore`.

**Admin tools.** `psql` is in `17\bin`. Running `npx prisma studio` in `BOC_Backend` gives a browser view of the tables.

## Assessment

- The rubric, weights, classification thresholds, transcript-quality limits and retention period are configurable under Settings, with weights summing to 100. The default rubric is marked **provisional**. BOC should replace it with its approved criteria before scores are used for any decision.
- Per-scenario rules live in `scenarios/<id>.json` → `assessment`. These cover excluded criteria (the remaining weights are renormalised), weight overrides, guidance and critical rules.
- The model returns structured JSON. Every quote is checked against the cited transcript turn, and unsupported evidence is discarded and noted. The overall score is computed in code from the criterion scores.
- Critical violations are listed separately from the score. Sessions that are short, low-quality, partial or contain critical violations are flagged for human review. A trainer can record the review on the assessment.

## Security notes

- Trainer and administrator roles. Settings, users, the audit log and retry are restricted to administrators.
- Sign-in is an HttpOnly, SameSite=Strict session cookie, and only its hash is stored. A CSRF header is required on every change. Sign-in attempts are rate-limited.
- The live WebSocket uses single-use tickets, valid for 60 seconds, plus an origin check.
- All input is validated with zod. CSV exports are protected against formula injection.
- Audit log covers sign-ins, users, sessions, completions, retries, reviews and settings.
- Raw audio is never stored. Transcripts are deleted after the retention period, which defaults to 365 days.
- Use fictional trainee data during development.

## Testing tools (`BOC_Backend/tools`)

- `npm run test:training`: end-to-end API test. Start a backend on port 3055 with a **fresh test database** first, for example `DATABASE_URL=postgresql://boc_app:<password>@localhost:5432/boc_training_test2`. The harness creates its own administrator, so each full run needs an empty database: create a new one with `psql`. Never point it at `boc_training`. Add `VOICE=1` for real voice conversations, which cost a few cents.
- `npm run bench:voice`: realtime latency benchmark.
- Unity Editor: drop `Temp/BOC_VoiceCmd/<id>.cmd` files containing `play <wav;wav>`, `backend <url>`, `status`, `finish` or `stop`.

## Ports

| Port | Service |
|---|---|
| 3000 | Backend: API, voice relay `/realtime`, live updates `/api/live` |
| 3100 | Dashboard |
