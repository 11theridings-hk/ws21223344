# demo-project

Minimal business-project mock for multi-tenant verification (Phase 3). **Not SK11.**

## Features

- `POST /inbound` — verifies cloud HMAC (`x-wa-timestamp` / `x-wa-signature`)
- `POST /sync-routing` — `PUT /v1/routing` with `WA_ALLOWED_PHONES` / `WA_GROUPS` (**refuses empty** — will not wipe the cloud whitelist)
- Auto-reply via `POST /v1/messages` for text **and** inbound media (`raw.media` with `sizeBytes`/`type`/`url` or `dataBase64`; disable with `DEMO_AUTO_REPLY=0`)
- Optional image echo: `DEMO_IMAGE_REPLY=1` re-uploads an accepted inbound JPEG/PNG to `POST /v1/outbound-media` and sends `type:"image"` (gateway must have `OUTBOUND_IMAGE_ENABLED=1`)

## Two configs (A/B)

See `env/demo-a.env.example` and `env/demo-b.env.example`.

```bash
npm run build -w @wa-gateway/demo-project
set -a && source packages/demo-project/env/demo-a.env && set +a
npm run start -w @wa-gateway/demo-project
```

### Routing after start

Boot only syncs routing when `WA_ALLOWED_PHONES` and/or `WA_GROUPS` are non-empty (`DEMO_SYNC_ON_BOOT=0` disables boot sync entirely). If you started without phones set:

```bash
# option A — export phones then POST
export WA_ALLOWED_PHONES=85291110001
# restart, or call sync after restart with env set

# option B — push routing yourself (does not go through demo env)
curl -s -X PUT "$WA_GATEWAY_BASE_URL/v1/routing" \
  -H "authorization: Bearer $WA_PROJECT_TOKEN" \
  -H "content-type: application/json" \
  -d '{"allowedPhones":["85291110001"],"groups":[]}'
```

### Railway (or any remote gateway) → local demo: ngrok

Cloud gateway cannot call `http://127.0.0.1`. Tunnel the demo port and register that URL as the project webhook.

```bash
# demo listens on DEMO_PORT (e.g. 3091)
ngrok http $DEMO_PORT
# copy https://xxxx.ngrok-free.app

# create/update project inboundWebhookUrl to https://xxxx.ngrok-free.app/inbound
curl -s -X POST "$WA_GATEWAY_BASE_URL/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN_API_KEY" \
  -H "content-type: application/json" \
  -d "{\"id\":\"demo-a\",\"name\":\"Demo A\",\"inboundWebhookUrl\":\"https://xxxx.ngrok-free.app/inbound\"}"
```

Then set routing (phones/groups) as above. Inbound from Railway will hit ngrok → local `POST /inbound`.

### Two demos, one free ngrok domain

Free ngrok often allows **one** reserved HTTPS hostname. Run both demos locally and put `scripts/dual-demo-proxy.mjs` in front of ngrok:

| Process | Port | Public path |
|---------|------|-------------|
| demo-a | `3089` (`DEMO_PORT` / `PORT`) | `https://<ngrok>/inbound` |
| demo-b | `3091` | `https://<ngrok>/b/inbound` |
| dual-demo-proxy | `3090` ← ngrok targets this | `/` → a, `/b/*` → b (prefix stripped) |

```bash
# terminals (keep local-agent + existing ngrok on 3090)
DEMO_PORT=3089 PORT=3089 … node packages/demo-project/dist/index.js   # project A
DEMO_PORT=3091 PORT=3091 … node packages/demo-project/dist/index.js   # project B
node scripts/dual-demo-proxy.mjs   # PROXY_PORT=3090 DEMO_A_PORT=3089 DEMO_B_PORT=3091

# project B webhook must include the /b prefix:
# inboundWebhookUrl = https://xxxx.ngrok-free.app/b/inbound
```

On Windows, prefer one command that starts demos + proxy + local-agent:

```powershell
.\scripts\start-local-stack.ps1 -StartNgrok
```

Group JIDs stay exclusive across active projects (**409** `routing_conflict` on overlap). Phones may be multi-listed for sticky `轉#CODE` switching — see [docs/project-switch.md](../../docs/project-switch.md).

Onboarding: [docs/onboarding-project.md](../../docs/onboarding-project.md).  
Dual-tenant smoke: [scripts/smoke-dual-tenant.sh](../../scripts/smoke-dual-tenant.sh).
