# Ops — local agent

Aligned with existing WS-BOT habits (session dir, QR pair page, restart), but outbound is **lease-only** via the cloud gateway. No SK11 / no bypass send API.

## Prerequisites

- Node.js 20+
- Dedicated experimental WhatsApp number (not production SK11 bot)
- Cloud gateway reachable (`WA_GATEWAY_BASE_URL`) with matching `WA_AGENT_TOKEN` / `AGENT_TOKEN`

## Install

```bash
cd /path/to/ws21223344
cp .env.example .env
# edit: WA_GATEWAY_BASE_URL, WA_AGENT_TOKEN, WA_SESSION_DIR
npm install
```

## First pairing

```bash
npm run start -w @wa-gateway/local-agent
```

1. Open `http://127.0.0.1:8787/pair?token=<WA_PAIR_TOKEN>` (defaults to `WA_AGENT_TOKEN`)
2. Phone: WhatsApp → Linked devices → Link a device → scan QR
3. Terminal shows `[wa] ready`; session files land in `WA_SESSION_DIR` (backup this folder)

Health: `curl -s http://127.0.0.1:8787/health`

## What runs continuously

| Loop | Behavior |
|------|----------|
| Heartbeat | `POST /v1/agent/heartbeat` with session/QR status |
| Inbound | WhatsApp `message` → `POST /v1/agent/inbound` (text + media stub/whitelist) |
| Outbound | Poll lease → `sendMessage` text → ack `sent`/`failed` |

There is **no** local `POST /api/send`. All outbound must be enqueued on the cloud gateway.

## Media (inbound)

- Max **5MB**
- MIME: JPEG/PNG, PDF, DOC, DOCX
- Oversized / disallowed media is reported in inbound `raw.media` with `accepted: false` (not uploaded as content)

## Restart / sleep

- Keep the machine awake (same as WS-BOT iMac checklist)
- Restart: stop process → `npm run start -w @wa-gateway/local-agent` (LocalAuth restores session when possible)
- Optional dry-run (no Chromium): `WA_DRY_RUN=1 npm run start -w @wa-gateway/local-agent`

## launchd sketch (macOS)

Mirror WS-BOT LaunchAgent: `WorkingDirectory` = monorepo root (or package), `ProgramArguments` = `node packages/local-agent/dist/index.js`, `KeepAlive`, logs under `logs/`. Prefer loading env from a file or `EnvironmentVariables` for `WA_*`.
