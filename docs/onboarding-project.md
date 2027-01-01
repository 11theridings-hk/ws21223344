# Onboard a business project (~10 minutes)

Connect a new business app to the WhatsApp multi-project gateway using env only. **Not SK11** — demos live in `packages/demo-project`.

## Prerequisites

- Cloud gateway + Postgres running (`docker compose up --build` or local `npm run start:cloud`)
- Admin API key (`ADMIN_API_KEY`)
- A public (or tunnel) HTTPS URL for your inbound webhook when the gateway is remote (Railway) — use **ngrok** (or similar) aimed at `DEMO_PORT`. Pure local compose may use `http://127.0.0.1:PORT/inbound`.

## 1. Register the project (admin)

```bash
export GW=http://localhost:8080
export ADMIN=change-me-admin

curl -s -X POST "$GW/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN" \
  -H "content-type: application/json" \
  -d '{
    "id": "demo-a",
    "name": "Demo A",
    "inboundWebhookUrl": "http://127.0.0.1:3091/inbound"
  }' | tee /tmp/project.json
```

Save once:

- `token` → `WA_PROJECT_TOKEN`
- `inboundWebhookSecret` → `WA_INBOUND_WEBHOOK_SECRET`

## 2. Configure env

```bash
WA_GATEWAY_BASE_URL=http://localhost:8080
WA_PROJECT_ID=demo-a
WA_PROJECT_TOKEN=...          # from step 1
WA_INBOUND_WEBHOOK_SECRET=... # from step 1
WA_ALLOWED_PHONES=85291110001
WA_GROUPS=120363xxxxxx@g.us|Finance
DEMO_PORT=3091
```

**Finding a real group JID:** add the bot WhatsApp number to the group first, wait for the connected local-agent heartbeat (~1 min), then open Railway admin **Routing → 偵測到的群組** — unbound groups are listed first as 「未綁定」; copy the `@g.us` JID or use **Add to project…**. Invite links alone do not yield a JID. Local Mac fallback: `GET http://127.0.0.1:8787/groups?token=…`.

Second tenant: copy `packages/demo-project/env/demo-b.env.example` with a different id, phones, groups, and port (`3092`).

## 3. Run the demo (or your app)

```bash
npm run build -w @wa-gateway/demo-project
# with env exported / sourced:
npm run start -w @wa-gateway/demo-project
```

### Routing sync (do not wipe the whitelist)

Boot sync runs only when `WA_ALLOWED_PHONES` and/or `WA_GROUPS` are **non-empty**. An empty PUT used to clear cloud routing — that is refused now.

**Exclusivity:** group JIDs stay exclusive across **active** projects (overlap → **409** `routing_conflict`). Phones may be multi-listed for sticky `轉#CODE` switching ([project-switch.md](./project-switch.md)); leave a phone on one project unless you intend multi-eligibility.

```bash
# after start, if phones were set in env:
curl -s -X POST http://127.0.0.1:3091/sync-routing

# or set routing directly on the gateway:
curl -s -X PUT "$GW/v1/routing" \
  -H "authorization: Bearer $WA_PROJECT_TOKEN" \
  -H "content-type: application/json" \
  -d '{"allowedPhones":["85291110001"],"groups":[]}'
```

### Remote gateway → local inbound (ngrok)

If cloud-gateway runs on Railway, register an **ngrok** URL, not localhost:

```bash
ngrok http 3091   # same as DEMO_PORT
# inboundWebhookUrl = https://<subdomain>.ngrok-free.app/inbound  (step 1)
```

**Two local demos / one free ngrok hostname:** free accounts often cannot open a second endpoint on the reserved domain. Run demo-a on `3089`, demo-b on `3091`, ngrok → `3090`, and `node scripts/dual-demo-proxy.mjs` so `/inbound` hits A and `/b/inbound` hits B. Register project B’s `inboundWebhookUrl` with the `/b` prefix. Details: `packages/demo-project/README.md`.

## 4. Verify

```bash
curl -s http://127.0.0.1:3091/health
curl -s http://127.0.0.1:3091/routing
```

Agent-side inbound (after local-agent is up) for a whitelisted phone should hit **only** this project’s webhook. Dual-tenant smoke:

```bash
# gateway must be up; script creates demo-a/demo-b and checks no cross-route
bash scripts/smoke-dual-tenant.sh
```

## 5. Send a message from the business app

```bash
curl -s -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $WA_PROJECT_TOKEN" \
  -H "content-type: application/json" \
  -d '{
    "to": "85291110001",
    "text": "hello",
    "idempotencyKey": "onboard-1"
  }'
```

Outbound is queued on the cloud; the local agent leases and sends. No direct WhatsApp API from the business project.

### Send an image (phase 1)

Cloud must have `OUTBOUND_IMAGE_ENABLED=1` **after** local-agent is upgraded.

```bash
# 1. Upload JPEG/PNG bytes (≤5MB)
UPLOAD=$(curl -s -X POST "$GW/v1/outbound-media" \
  -H "authorization: Bearer $WA_PROJECT_TOKEN" \
  -H "content-type: image/jpeg" \
  --data-binary @photo.jpg)
MEDIA_ID=$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).mediaId)' "$UPLOAD")

# 2. Enqueue image send
curl -s -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $WA_PROJECT_TOKEN" \
  -H "content-type: application/json" \
  -d "{\"to\":\"85291110001\",\"type\":\"image\",\"mediaId\":\"$MEDIA_ID\",\"caption\":\"optional\",\"idempotencyKey\":\"onboard-img-1\"}"
```

Text `POST /v1/messages` with `to` + `text` is unchanged.

## Checklist

- [ ] Project created; token + webhook secret stored  
- [ ] Inbound URL reachable by the gateway  
- [ ] HMAC verified (`x-wa-timestamp` + `x-wa-signature`)  
- [ ] Routing synced (group JIDs unique; phones unique unless intentionally multi-eligible + `轉#`)  
- [ ] Test DM/group inbound routes to the correct project only  
- [ ] Test outbound via `/v1/messages`
