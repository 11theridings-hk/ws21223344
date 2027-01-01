# Ops — local agent & home stack (Windows / ELTON)

Aligned with existing WS-BOT habits (session dir, QR pair page, restart), but outbound is **lease-only** via the cloud gateway. No SK11 / no bypass send API.

Cloud gateway stays on **Railway**. This machine runs: `local-agent`, `demo-a`, `demo-b`, `dual-demo-proxy`, and (optional) ngrok.

## Prerequisites

- Node.js 20+
- Dedicated experimental WhatsApp number (not production SK11 bot)
- Cloud gateway reachable (`WA_GATEWAY_BASE_URL`) with matching `WA_AGENT_TOKEN` / `AGENT_TOKEN`
- Optional: `ngrok` on PATH for public inbound webhooks to demos

## Secrets (never commit)

```powershell
cd C:\Users\Janice\ws21223344
copy .env.example .env
# edit .env — WA_GATEWAY_BASE_URL, WA_AGENT_TOKEN (= Railway AGENT_TOKEN)

copy packages\demo-project\env\demo-a.env.example packages\demo-project\env\demo-a.env
copy packages\demo-project\env\demo-b.env.example packages\demo-project\env\demo-b.env
# edit demo-*.env — WA_PROJECT_TOKEN, WA_INBOUND_WEBHOOK_SECRET, WA_ALLOWED_PHONES
```

`.env` and `packages/demo-project/env/*.env` are gitignored. Only `*.env.example` is committed.

## Start / stop (Windows)

```powershell
cd C:\Users\Janice\ws21223344
.\scripts\start-local-stack.ps1              # agent + demo-a + demo-b + path proxy
.\scripts\start-local-stack.ps1 -StartNgrok  # also launch ngrok http 3090
.\scripts\health-local-stack.ps1
.\scripts\stop-local-stack.ps1
```

Or double-click / cmd: `scripts\start-local-stack.cmd` / `stop-local-stack.cmd`.

| Process | Default port | Notes |
|---------|--------------|-------|
| demo-a | `3089` | Public path `/inbound` via proxy |
| dual-demo-proxy | `3090` | ngrok targets this |
| demo-b | `3091` | Public path `/b/inbound` (proxy strips `/b`) |
| local-agent status | `8787` | `/health`, `/pair?token=…` |

PIDs: `logs/local-stack.pids.json`. Logs: `logs/*.out.log`.

### After reboot

1. Ensure `.env` + `demo-a.env` / `demo-b.env` still exist (secrets are local-only).
2. `.\scripts\start-local-stack.ps1 -StartNgrok` (or start ngrok yourself: `ngrok http 3090`).
3. `.\scripts\health-local-stack.ps1` — expect local-agent `ready=true`, cloud `agent.connected=true`.
4. If the ngrok hostname changed, update each project's `inboundWebhookUrl` on Railway (`…/inbound` and `…/b/inbound`). Admin API cannot PATCH webhook URL/secret today — recreate project or update DB if needed.
5. Session under `packages/local-agent/.wwebjs_auth` is reused — **no QR** unless wiped or auth_failure.

## First pairing

```powershell
npm run start -w @wa-gateway/local-agent
# or use start-local-stack.ps1
```

1. Open `http://127.0.0.1:8787/pair?token=<WA_PAIR_TOKEN>` (defaults to `WA_AGENT_TOKEN`)
2. Phone: WhatsApp → Linked devices → Link a device → scan QR
3. Terminal / log shows `[wa] ready`; session files land in `WA_SESSION_DIR` (**backup this folder**)

Health: `curl http://127.0.0.1:8787/health` or `.\scripts\health-local-stack.ps1`

## What runs continuously

| Loop | Behavior |
|------|----------|
| Heartbeat | `POST /v1/agent/heartbeat` every `WA_HEARTBEAT_INTERVAL_MS` (default 15s) with session/QR status; also carries known group JIDs (refreshed every `WA_GROUPS_REFRESH_MS`, default 60s) for cloud admin discovery |
| Groups | `GET /groups` (pair token) lists member `@g.us` chats locally; same list appears in Railway admin **Routing → Detected groups** |
| Inbound | WhatsApp `message` / `message_create` → `POST /v1/agent/inbound` |
| Outbound | Poll lease → send text or JPEG/PNG via official `MessageMedia` → ack `sent`/`failed` |
| Reconnect | On disconnect / init failure, exponential backoff re-init (**LocalAuth files kept**) |

There is **no** local `POST /api/send`. All outbound must be enqueued on the cloud gateway.

Cloud marks the agent connected when a heartbeat arrived within **60s** (`GET /v1/health` → `agent.connected`).

## Heartbeat / health checks

| Check | URL | Expect |
|-------|-----|--------|
| Local agent | `http://127.0.0.1:8787/health` | `ready=true`, `sessionStatus=connected` |
| Cloud | `$WA_GATEWAY_BASE_URL/v1/health` | `ok=true`, `agent.connected=true` |
| Demo A/B | `:3089/health`, `:3091/health` | `ok=true` |
| Path proxy | `:3090/health`, `:3090/b/health` | same as demos |
| Queue | `GET /v1/admin/metrics` (admin bearer) | `depth.queued` / `dead` / pacing |

### If the agent drops (`agent.connected=false`)

1. `.\scripts\health-local-stack.ps1` — is local-agent process up?
2. Read `logs/local-agent.err.log` / `.out.log`.
3. If `EBUSY` / profile lock → [EBUSY recovery](#ebusy--chrome-profile-lock) below.
4. If `sessionStatus=qr` → open `/pair` and re-scan (session lost or logged out on phone).
5. If local `ready=true` but cloud `connected=false` → check `WA_GATEWAY_BASE_URL` / `WA_AGENT_TOKEN` match Railway; watch `[heartbeat] failed` in logs.
6. Outbound jobs stay in Postgres (`queued` / lease expiry) — **no need to re-send from demos** after agent returns; lease loop resumes.

## Session keep across restart

- Auth strategy: `LocalAuth` → files under `WA_SESSION_DIR` (stack default: `packages/local-agent/.wwebjs_auth`).
- Graceful stop (`stop-local-stack.ps1` / Ctrl+C) calls `client.destroy()` and **keeps** session files.
- Auto-reconnect after WhatsApp `disconnected` re-uses the same folder (no QR when session still valid).
- **Do not** delete `.wwebjs_auth` unless you intend to re-pair.

## EBUSY / Chrome profile lock

Symptom: init fails with `EBUSY`, `SingletonLock`, or “profile appears to be in use” — usually a leftover Chromium after Task Manager kill / crash.

```powershell
.\scripts\stop-local-stack.ps1
.\scripts\recover-wa-session.ps1            # removes lock files only
# if still stuck:
.\scripts\recover-wa-session.ps1 -KillChrome
.\scripts\start-local-stack.ps1
```

Only use `-WipeSession` when you accept scanning QR again.

## Media (inbound)

- Max **5MB**
- MIME: JPEG/PNG, PDF, DOC, DOCX
- Local agent uploads accepted bytes as `raw.media.dataBase64` (+ `type` / `sizeBytes`)
- Cloud stores temp file and forwards webhook `raw.media` as **`sizeBytes` + `type` + `url`** (preferred). If `PUBLIC_BASE_URL` is unset, webhook keeps **`dataBase64`** instead of `url`.
- Temp media: `GET /v1/media/:id` on the gateway (TTL, default 1h). Set `PUBLIC_BASE_URL` (or Railway public domain) so demos/projects can fetch.
- Oversized / disallowed media is reported in inbound `raw.media` with `accepted: false` (+ `reason`)
- Demo auto-reply acks media-only messages (mentions type/size/url|base64)

## Media (outbound images, phase 1)

Upgrade **local-agent before** setting Railway `OUTBOUND_IMAGE_ENABLED=1`. Old agents treat image jobs as `empty_text`.

1. On the Mac: pull, rebuild `contracts` + `local-agent`, restart. Keep `.wwebjs_auth` — do not scan QR unless the session is already invalid.
2. Confirm local `/health` `ready=true` and cloud `agent.connected=true`.
3. Then set `OUTBOUND_IMAGE_ENABLED=1` on the cloud gateway.

Projects upload bytes to `POST /v1/outbound-media`, then `POST /v1/messages` with `type:"image"` and `mediaId`. Agent downloads via `GET /v1/agent/outbound-media/:id` with the agent token.

## Outbound queue retry / dead-letter (cloud)

Owned by cloud-gateway (not local). On ack `failed`:

1. `attempts` already incremented at lease time.
2. If `attempts < MAX_SEND_ATTEMPTS` (default **5**) → status back to `queued` with exponential backoff (`retryBackoffSeconds`, capped 300s) + short jitter gate.
3. If `attempts >= MAX_SEND_ATTEMPTS` → status **`dead`** (dead-letter); no further lease.
4. Expired leases (`leased_until < now()`) become leasable again (crash-safe).

See [phase-4-pacing.md](./phase-4-pacing.md). Inspect: `GET /v1/admin/metrics` → `depth.dead`.

## Dry-run

```powershell
.\scripts\start-local-stack.ps1 -DryRunAgent
# or: $env:WA_DRY_RUN=1; npm run start -w @wa-gateway/local-agent
```

## Process KeepAlive (recommended)

SK11 (WS-BOT) stays up for months mainly via **OS supervision + no sleep**, not extra Puppeteer flags. Mirror that on ELTON:

### Windows Task Scheduler (sketch)

1. Prevent sleep while plugged in (Power options).
2. Create a task that runs at logon / on failure restart:
   - Action: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\Users\Janice\ws21223344\scripts\start-local-stack.ps1`
   - Restart on failure: every 1 minute, indefinite (or wrap only `local-agent` with NSSM / `sc`).
3. Prefer **one** long-lived agent process; avoid Task Manager killing `chrome.exe` mid-flight (use `stop-local-stack.ps1` so `destroy()` runs).

### launchd sketch (macOS)

Mirror WS-BOT LaunchAgent: `WorkingDirectory` = monorepo root (or package), `ProgramArguments` = `node packages/local-agent/dist/index.js`, `KeepAlive`, logs under `logs/`. Prefer loading env from a file or `EnvironmentVariables` for `WA_*`.

### Reconnect hardening (code)

On disconnect / detached frame the agent still re-inits LocalAuth, but now **waits for `SingletonLock` to clear** (`WA_RECONNECT_LOCK_WAIT_MS`, default 15s) and uses a longer EBUSY backoff. Set `WA_CATCHUP_ENABLED=0` to skip ready-time chat warm/replay if Puppeteer is fragile.

Chinese one-pager: [ops-checklist-zh.md](./ops-checklist-zh.md).
