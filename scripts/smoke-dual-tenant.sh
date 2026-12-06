#!/usr/bin/env bash
# Dual-tenant smoke: two projects, no cross-routing (S1-ish cloud path).
# Requires gateway + Postgres.
set -euo pipefail

GW="${GW:-http://127.0.0.1:8080}"
ADMIN="${ADMIN_API_KEY:-change-me-admin}"
AGENT="${AGENT_TOKEN:-change-me-agent}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

need() { command -v "$1" >/dev/null || { echo "missing $1" >&2; exit 1; }; }
need curl
need node

cleanup() {
  [[ -n "${A_PID:-}" ]] && kill "$A_PID" 2>/dev/null || true
  [[ -n "${B_PID:-}" ]] && kill "$B_PID" 2>/dev/null || true
}
trap cleanup EXIT

echo "== health =="
curl -sf "$GW/v1/health" >/dev/null

create_project() {
  local id="$1" url="$2"
  local body
  body="$(curl -sf -X POST "$GW/v1/admin/projects" \
    -H "authorization: Bearer $ADMIN" \
    -H "content-type: application/json" \
    -d "{\"id\":\"$id\",\"name\":\"$id\",\"inboundWebhookUrl\":\"$url\"}")" || {
      echo "create $id failed (exists?). Truncate projects or use fresh DB." >&2
      echo "$body" >&2
      exit 1
    }
  echo "$body"
}

echo "== create demo-a / demo-b =="
A_JSON="$(create_project demo-a http://127.0.0.1:3091/inbound)"
B_JSON="$(create_project demo-b http://127.0.0.1:3092/inbound)"
TOKEN_A="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).token)' "$A_JSON")"
TOKEN_B="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).token)' "$B_JSON")"
SECRET_A="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).inboundWebhookSecret)' "$A_JSON")"
SECRET_B="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).inboundWebhookSecret)' "$B_JSON")"

echo "== start demo processes =="
(
  export WA_GATEWAY_BASE_URL="$GW"
  export WA_PROJECT_ID=demo-a
  export WA_PROJECT_TOKEN="$TOKEN_A"
  export WA_INBOUND_WEBHOOK_SECRET="$SECRET_A"
  export WA_ALLOWED_PHONES=85291110001
  export WA_GROUPS='120363000000001@g.us|A'
  export DEMO_PORT=3091
  export DEMO_AUTO_REPLY=0
  export DEMO_SYNC_ON_BOOT=1
  node "$ROOT/packages/demo-project/dist/index.js"
) > /tmp/demo-a.log 2>&1 &
A_PID=$!

(
  export WA_GATEWAY_BASE_URL="$GW"
  export WA_PROJECT_ID=demo-b
  export WA_PROJECT_TOKEN="$TOKEN_B"
  export WA_INBOUND_WEBHOOK_SECRET="$SECRET_B"
  export WA_ALLOWED_PHONES=85292220002
  export WA_GROUPS='120363000000002@g.us|B'
  export DEMO_PORT=3092
  export DEMO_AUTO_REPLY=0
  export DEMO_SYNC_ON_BOOT=1
  node "$ROOT/packages/demo-project/dist/index.js"
) > /tmp/demo-b.log 2>&1 &
B_PID=$!

for i in $(seq 1 30); do
  curl -sf http://127.0.0.1:3091/health >/dev/null && curl -sf http://127.0.0.1:3092/health >/dev/null && break
  sleep 0.2
done
curl -sf http://127.0.0.1:3091/health | grep -q demo-a
curl -sf http://127.0.0.1:3092/health | grep -q demo-b

echo "== group conflict check (B claiming A's group) =="
code="$(curl -s -o /tmp/conflict.json -w '%{http_code}' -X PUT "$GW/v1/routing" \
  -H "authorization: Bearer $TOKEN_B" \
  -H "content-type: application/json" \
  -d '{"allowedPhones":["85292220002"],"groups":[{"jid":"120363000000001@g.us","label":"stolen"}]}')"
test "$code" = "409"
# Phone overlap is allowed (multi-eligible); keep exclusive phones for the inbound checks below.

echo "== agent inbound routing =="
IN_A="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-a-1","chatType":"dm","chatId":"85291110001","senderPhone":"85291110001","text":"hello-a"}')"
echo "$IN_A" | grep -q '"projectId":"demo-a"'
echo "$IN_A" | grep -q '"routed":true'

IN_B="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-b-1","chatType":"dm","chatId":"85292220002","senderPhone":"85292220002","text":"hello-b"}')"
echo "$IN_B" | grep -q '"projectId":"demo-b"'
echo "$IN_B" | grep -q '"routed":true'

IN_X="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-x-1","chatType":"dm","chatId":"85293330003","senderPhone":"85293330003","text":"nope"}')"
echo "$IN_X" | grep -q '"routed":false'

IN_GA="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-ga-1","chatType":"group","chatId":"120363000000001@g.us","senderPhone":"85291110001","text":"group-a"}')"
echo "$IN_GA" | grep -q '"projectId":"demo-a"'

# Cross-check: A traffic must never name demo-b as routed project (and vice versa)
echo "$IN_A" | grep -q '"projectId":"demo-a"'
echo "$IN_B" | grep -q '"projectId":"demo-b"'
! echo "$IN_A" | grep -q '"projectId":"demo-b"'
! echo "$IN_B" | grep -q '"projectId":"demo-a"'

echo "== enqueue from each project =="
curl -sf -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN_A" \
  -H "content-type: application/json" \
  -d '{"to":"85291110001","text":"from-a","idempotencyKey":"smoke-msg-a"}' \
  | grep -q '"projectId":"demo-a"'

curl -sf -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN_B" \
  -H "content-type: application/json" \
  -d '{"to":"85292220002","text":"from-b","idempotencyKey":"smoke-msg-b"}' \
  | grep -q '"projectId":"demo-b"'

echo "== sticky multi-eligible switch =="
curl -sf -X PUT "$GW/v1/routing" \
  -H "authorization: Bearer $TOKEN_B" \
  -H "content-type: application/json" \
  -d '{"allowedPhones":["85292220002","85291110001"],"groups":[{"jid":"120363000000002@g.us","label":"B"}]}' \
  >/dev/null

NEED="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-need-1","chatType":"dm","chatId":"85291110001","senderPhone":"85291110001","text":"hello-multi"}')"
echo "$NEED" | grep -q '"reason":"needs_project_switch"'
echo "$NEED" | grep -q '"routed":false'

SWITCH="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-sw-1","chatType":"dm","chatId":"85291110001","senderPhone":"85291110001","text":"轉#demo-b"}')"
echo "$SWITCH" | grep -q '"reason":"project_switch"'
echo "$SWITCH" | grep -q '"action":"bound"'
echo "$SWITCH" | grep -q '"projectId":"demo-b"'

IN_STICKY="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"smoke-sticky-1","chatType":"dm","chatId":"85291110001","senderPhone":"85291110001","text":"after-switch"}')"
echo "$IN_STICKY" | grep -q '"projectId":"demo-b"'
echo "$IN_STICKY" | grep -q '"routed":true'

echo "SMOKE_DUAL_TENANT_OK"
