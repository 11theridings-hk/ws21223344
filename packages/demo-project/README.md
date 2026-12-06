# demo-project

Minimal business-project mock for multi-tenant verification (Phase 3). **Not SK11.**

## Features

- `POST /inbound` — verifies cloud HMAC (`x-wa-timestamp` / `x-wa-signature`)
- `POST /sync-routing` — `PUT /v1/routing` with `WA_ALLOWED_PHONES` / `WA_GROUPS` (**refuses empty** — will not wipe the cloud whitelist)
- Auto-reply via `POST /v1/messages` (disable with `DEMO_AUTO_REPLY=0`)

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

Onboarding: [docs/onboarding-project.md](../../docs/onboarding-project.md).  
Dual-tenant smoke: [scripts/smoke-dual-tenant.sh](../../scripts/smoke-dual-tenant.sh).
