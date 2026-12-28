# Training server on a VPS (alternative to Render)

Runs the backend and its PostgreSQL in two containers. They publish only `127.0.0.1:3310`, so the other sites on
the VPS are untouched; its existing web server adds HTTPS for `vrapi.themindsstudio.com` and forwards to that port.

1. DNS: `A vrapi -> <VPS address>`.
2. On the VPS, clone the repository, then in `deploy/vps`: `cp .env.example .env && chmod 600 .env`, fill it in.
3. `docker compose up -d --build`, then `curl http://127.0.0.1:3310/healthz`.
4. Add the site to the existing web server. WebSockets must pass through and long calls must not time out:
   ```nginx
   location / {
       proxy_pass http://127.0.0.1:3310;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_read_timeout 1h;
   }
   ```
   (Caddy: `vrapi.themindsstudio.com { reverse_proxy 127.0.0.1:3310 }`.)
5. First administrator (asks for the password):
   `docker compose exec backend node tools/create-admin.js --name "Training Admin" --email you@example.com`
6. Vercel project `boc-vr-dashboard`: set `BACKEND_URL=https://vrapi.themindsstudio.com` and
   `NEXT_PUBLIC_LIVE_URL=wss://vrapi.themindsstudio.com/api/live`, then redeploy (both are read at build time).
7. Headset: put `"backendUrl": "https://vrapi.themindsstudio.com"` in `boc_config.json` (see DEPLOYMENT.md).

Backup: `docker compose exec -T db pg_dump -U boc_app boc_training | gzip > boc-$(date +%F).sql.gz`
Update: `git pull && docker compose up -d --build` (not during a session: a restart ends the conversation).
