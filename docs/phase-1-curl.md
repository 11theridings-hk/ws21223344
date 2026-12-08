# Phase 1 — curl smoke flow

Register two projects, push routing, enqueue outbound, exercise agent lease/ack.

Assumes gateway + Postgres are up (`docker compose up --build` or local `npm run dev:cloud` with `DATABASE_URL`).

```bash
export GW=http://localhost:8080
export ADMIN=change-me-admin
export AGENT=change-me-agent
```

## 1. Health

```bash
curl -s "$GW/v1/health" | jq
```

## 2. Create two projects (admin)

```bash
DEMO_A=$(curl -s -X POST "$GW/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN" \
  -H "content-type: application/json" \
  -d '{
    "id": "demo-a",
    "name": "Demo A",
    "inboundWebhookUrl": "http://127.0.0.1:3091/inbound"
  }')
echo "$DEMO_A" | jq
TOKEN_A=$(echo "$DEMO_A" | jq -r .token)

DEMO_B=$(curl -s -X POST "$GW/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN" \
  -H "content-type: application/json" \
  -d '{
    "id": "demo-b",
    "name": "Demo B",
    "inboundWebhookUrl": "http://127.0.0.1:3092/inbound"
  }')
echo "$DEMO_B" | jq
TOKEN_B=$(echo "$DEMO_B" | jq -r .token)
```

Or seed both via CLI:

```bash
GATEWAY_URL=$GW ADMIN_API_KEY=$ADMIN npm run seed -w @wa-gateway/cloud-gateway
```

## 3. Push routing (conflict-safe)

```bash
curl -s -X PUT "$GW/v1/routing" \
  -H "authorization: Bearer $TOKEN_A" \
  -H "content-type: application/json" \
  -d '{
    "allowedPhones": ["85291110001"],
    "groups": [{"jid": "120363000000001@g.us", "label": "A group"}]
  }' | jq

curl -s -X PUT "$GW/v1/routing" \
  -H "authorization: Bearer $TOKEN_B" \
  -H "content-type: application/json" \
  -d '{
    "allowedPhones": ["85292220002"],
    "groups": [{"jid": "120363000000002@g.us", "label": "B group"}]
  }' | jq
```

Phone overlap is **allowed** (multi-eligible + sticky `轉#`). Group conflict example (should **409** `routing_conflict`; project A keeps the group JID):

```bash
curl -s -X PUT "$GW/v1/routing" \
  -H "authorization: Bearer $TOKEN_B" \
  -H "content-type: application/json" \
  -d '{"allowedPhones":["85292220002"],"groups":[{"jid":"120363000000001@g.us","label":"stolen"}]}' | jq
```

Optional: list the same phone on both projects, then DM `轉#demo-a` / `轉#demo-b` / `轉#列表` (see [project-switch.md](./project-switch.md)).

## 4. Enqueue outbound

```bash
MSG=$(curl -s -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN_A" \
  -H "content-type: application/json" \
  -d '{
    "to": "85291110001",
    "text": "hello from demo-a",
    "idempotencyKey": "demo-a-hello-1"
  }')
echo "$MSG" | jq
MSG_ID=$(echo "$MSG" | jq -r .message.id)

curl -s "$GW/v1/messages/$MSG_ID" \
  -H "authorization: Bearer $TOKEN_A" | jq
```

## 5. Agent heartbeat + merged routing + lease/ack

```bash
curl -s -X POST "$GW/v1/agent/heartbeat" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"sessionStatus":"connected","groups":[{"jid":"120363000000001@g.us","name":"A group"}]}' | jq

# Admin: list groups last reported by agent (also on GET /v1/admin/settings → agent.knownGroups)
curl -s "$GW/v1/admin/agent/groups" \
  -H "authorization: Bearer $ADMIN" | jq

curl -s "$GW/v1/agent/routing" \
  -H "authorization: Bearer $AGENT" | jq

LEASE=$(curl -s "$GW/v1/agent/outbound/lease?limit=5" \
  -H "authorization: Bearer $AGENT")
echo "$LEASE" | jq
JOB_ID=$(echo "$LEASE" | jq -r '.jobs[0].id')

curl -s -X POST "$GW/v1/agent/outbound/$JOB_ID/ack" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"result":"sent"}' | jq
```

## 6. Inbound route probe

```bash
curl -s -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{
    "eventId": "evt-1",
    "chatType": "dm",
    "chatId": "85291110001",
    "senderPhone": "85291110001",
    "text": "ping"
  }' | jq
```

Auth reminder: project APIs use project bearer tokens; agent APIs use `AGENT_TOKEN`; admin uses `ADMIN_API_KEY`.
