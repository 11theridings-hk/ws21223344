#!/usr/bin/env bash
# Phase 4 pacing smoke: serial lease, jitter gate, priority, metrics.
# Uses short jitter for CI speed. Requires gateway + Postgres.
set -euo pipefail

GW="${GW:-http://127.0.0.1:8080}"
ADMIN="${ADMIN_API_KEY:-change-me-admin}"
AGENT="${AGENT_TOKEN:-change-me-agent}"

need() { command -v "$1" >/dev/null || { echo "missing $1" >&2; exit 1; }; }
need curl
need node

echo "== health =="
curl -sf "$GW/v1/health" >/dev/null

echo "== ensure project =="
PROJ="$(curl -s -X POST "$GW/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN" \
  -H "content-type: application/json" \
  -d '{"id":"pace-demo","name":"Pace Demo","inboundWebhookUrl":"http://127.0.0.1:3999/inbound"}' || true)"
if echo "$PROJ" | grep -q '"token"'; then
  TOKEN="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).token)' "$PROJ")"
else
  echo "Project may already exist; create unique id or truncate DB for this smoke." >&2
  # Fallback: try creating with timestamp id
  ID="pace-$(date +%s)"
  PROJ="$(curl -sf -X POST "$GW/v1/admin/projects" \
    -H "authorization: Bearer $ADMIN" \
    -H "content-type: application/json" \
    -d "{\"id\":\"$ID\",\"name\":\"Pace\",\"inboundWebhookUrl\":\"http://127.0.0.1:3999/inbound\"}")"
  TOKEN="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).token)' "$PROJ")"
fi

echo "== enqueue broadcast then conversation =="
curl -sf -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -d '{"to":"85291110001","text":"broadcast-1","idempotencyKey":"pace-b1","priority":"broadcast"}' >/dev/null

curl -sf -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -d '{"to":"85291110001","text":"convo-1","idempotencyKey":"pace-c1","priority":"conversation"}' >/dev/null

# Wait past min reply delay if configured short in CI
sleep 1

echo "== first lease should prefer conversation =="
L1="$(curl -sf "$GW/v1/agent/outbound/lease?limit=5" -H "authorization: Bearer $AGENT")"
echo "$L1" | grep -q '"serial":true'
JOB1="$(node -e 'const j=JSON.parse(process.argv[1]); if(!j.jobs[0]) process.exit(2); process.stdout.write(j.jobs[0].id+"|"+j.jobs[0].priority+"|"+j.jobs[0].payload.text)' "$L1")"
echo "leased1=$JOB1"
echo "$JOB1" | grep -q 'conversation'
ID1="$(echo "$JOB1" | cut -d'|' -f1)"

echo "== second lease while in-flight must be empty =="
L2="$(curl -sf "$GW/v1/agent/outbound/lease?limit=5" -H "authorization: Bearer $AGENT")"
COUNT2="$(node -e 'process.stdout.write(String(JSON.parse(process.argv[1]).jobs.length))' "$L2")"
test "$COUNT2" = "0"
echo "$L2" | grep -q 'in_flight\|jitter_gate\|empty'

echo "== ack sent, then lease blocked by jitter gate briefly =="
curl -sf -X POST "$GW/v1/agent/outbound/$ID1/ack" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"result":"sent"}' >/dev/null

L3="$(curl -sf "$GW/v1/agent/outbound/lease?limit=1" -H "authorization: Bearer $AGENT")"
# With short CI jitter may already be eligible; accept empty jitter_gate OR next job
REASON3="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(j.skippedReason|| (j.jobs[0]? "leased":"none"))' "$L3")"
echo "after_ack_lease=$REASON3"

# Wait for gate
sleep 3
L4="$(curl -sf "$GW/v1/agent/outbound/lease?limit=1" -H "authorization: Bearer $AGENT")"
JOB4="$(node -e 'const j=JSON.parse(process.argv[1]); if(!j.jobs[0]) process.exit(3); process.stdout.write(j.jobs[0].priority+"|"+j.jobs[0].payload.text)' "$L4")"
echo "leased2=$JOB4"
echo "$JOB4" | grep -q broadcast
ID4="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).jobs[0].id)' "$L4")"
curl -sf -X POST "$GW/v1/agent/outbound/$ID4/ack" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"result":"sent"}' >/dev/null

echo "== metrics =="
METRICS="$(curl -sf "$GW/v1/admin/metrics" -H "authorization: Bearer $ADMIN")"
echo "$METRICS" | grep -q '"queued"'
echo "$METRICS" | grep -q 'jitterMinMs'
echo "$METRICS" | grep -q 'lease→send→ack\|lease'

echo "SMOKE_PACING_OK"
