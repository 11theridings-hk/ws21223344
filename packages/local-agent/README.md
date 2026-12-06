# local-agent

On-prem WhatsApp agent (Phase 2). Structure and ops habits mirror existing WS-BOT (`wwebjs` + `LocalAuth`, QR/status page, session dir) but talk **only** to the cloud gateway.

## Responsibilities

1. WhatsApp session / QR / status heartbeat  
2. Inbound text (+ MIME-whitelisted media ≤5MB as `raw.media` with `type`/`sizeBytes`/`dataBase64`) → `POST /v1/agent/inbound` (cloud prefers temp `url` on the project webhook)  

3. Poll `GET /v1/agent/outbound/lease` → send text → ack  
4. **No** business commands, **no** SK11, **no** bypass `/api/send`

## Env

See repo `.env.example`:

| Variable | Purpose |
|----------|---------|
| `WA_GATEWAY_BASE_URL` | Cloud gateway base URL |
| `WA_AGENT_TOKEN` | Agent bearer token |
| `WA_SESSION_DIR` | LocalAuth data path (default `./.wwebjs_auth`) |
| `WA_STATUS_PORT` | Local ops HTTP (default `8787`) |
| `WA_PAIR_TOKEN` | Token for `/pair` and `/status` (defaults to agent token) |
| `WA_DRY_RUN` | `1` skips Chromium; useful for gateway wiring tests |
| `SEND_GAP_MS` | Local min gap between sends (default `1500`) |

## Run

```bash
cp ../../.env.example .env   # or use repo root .env (also loaded when cwd is this package)
npm install
npm run start -w @wa-gateway/local-agent
```

Windows full stack (agent + dual demos + path proxy):

```powershell
.\scripts\start-local-stack.ps1
.\scripts\health-local-stack.ps1
```

Open `http://127.0.0.1:8787/pair?token=<WA_PAIR_TOKEN>` to scan QR.

- **Reconnect:** auto re-init on disconnect; LocalAuth session kept.
- **EBUSY:** `.\scripts\recover-wa-session.ps1` (see ops guide).
- **Heartbeat:** cloud `agent.connected` requires heartbeat within 60s.

Ops guide: [docs/ops-local.md](../../docs/ops-local.md) · 中文：[docs/ops-checklist-zh.md](../../docs/ops-checklist-zh.md).
