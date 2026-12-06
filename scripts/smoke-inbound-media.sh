#!/usr/bin/env bash
# Inbound media smoke: agent → cloud temp URL (or base64) → demo webhook ack.
set -euo pipefail

GW="${GW:-http://127.0.0.1:8080}"
ADMIN="${ADMIN_API_KEY:-change-me-admin}"
AGENT="${AGENT_TOKEN:-change-me-agent}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PUBLIC_BASE_URL="${PUBLIC_BASE_URL:-$GW}"

need() { command -v "$1" >/dev/null || { echo "missing $1" >&2; exit 1; }; }
need curl
need node

cleanup() {
  [[ -n "${DEMO_PID:-}" ]] && kill "$DEMO_PID" 2>/dev/null || true
}
trap cleanup EXIT

echo "== health =="
curl -sf "$GW/v1/health" >/dev/null

PROJ_ID="media-smoke-$(date +%s)"
echo "== create project $PROJ_ID =="
CREATED="$(curl -sf -X POST "$GW/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN" \
  -H "content-type: application/json" \
  -d "{\"id\":\"$PROJ_ID\",\"name\":\"Media Smoke\",\"inboundWebhookUrl\":\"http://127.0.0.1:3095/inbound\"}")"
TOKEN="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).token)' "$CREATED")"
SECRET="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).inboundWebhookSecret)' "$CREATED")"

echo "== start demo =="
(
  export WA_GATEWAY_BASE_URL="$GW"
  export WA_PROJECT_ID="$PROJ_ID"
  export WA_PROJECT_TOKEN="$TOKEN"
  export WA_INBOUND_WEBHOOK_SECRET="$SECRET"
  export WA_ALLOWED_PHONES=85261110253
  export WA_GROUPS=""
  export DEMO_PORT=3095
  export DEMO_AUTO_REPLY=1
  export DEMO_SYNC_ON_BOOT=1
  node "$ROOT/packages/demo-project/dist/index.js"
) > /tmp/demo-media-smoke.log 2>&1 &
DEMO_PID=$!

for i in $(seq 1 40); do
  curl -sf http://127.0.0.1:3095/health >/dev/null && break
  sleep 0.2
done
curl -sf http://127.0.0.1:3095/health | grep -q "$PROJ_ID"

# 1x1 PNG
PNG_B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

echo "== post inbound image (accepted) =="
IN="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d "$(node -e '
    const b64=process.argv[1];
    const body={
      eventId:"media-smoke-img-1",
      chatType:"dm",
      chatId:"85261110253",
      senderPhone:"85261110253",
      text:null,
      raw:{
        hasMedia:true,
        media:{
          accepted:true,
          type:"image/png",
          mimetype:"image/png",
          filename:"dot.png",
          sizeBytes:Buffer.byteLength(b64,"base64"),
          dataBase64:b64
        }
      }
    };
    process.stdout.write(JSON.stringify(body));
  ' "$PNG_B64")")"

node -e '
  const j=JSON.parse(process.argv[1]);
  if(!j.routed || !j.delivered) process.exit(1);
  const m=j.event?.raw?.media;
  if(!m || m.accepted!==true || m.type!=="image/png" || !(m.sizeBytes>0)) process.exit(2);
  if(!m.url && !m.dataBase64) process.exit(3);
  if(m.url && m.dataBase64) process.exit(4);
  if(m.url) process.stdout.write(m.url);
' "$IN" > /tmp/media-smoke-url.txt

URL="$(cat /tmp/media-smoke-url.txt || true)"
if [[ -n "$URL" ]]; then
  echo "== fetch temp media url =="
  curl -sf "$URL" -o /tmp/media-smoke.png
  file /tmp/media-smoke.png | grep -qi 'PNG\|image' || {
    # file(1) may be missing; check magic bytes via node
    node -e 'const b=require("fs").readFileSync("/tmp/media-smoke.png"); if(b[0]!==0x89||b[1]!==0x50) process.exit(1)'
  }
fi

echo "== wait for demo auto-reply enqueue =="
JOB_ID=""
for i in $(seq 1 40); do
  LEASE="$(curl -sf "$GW/v1/agent/outbound/lease?limit=1" \
    -H "authorization: Bearer $AGENT")"
  JOB_ID="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(j.jobs?.[0]?.id||"")' "$LEASE")"
  if [[ -n "$JOB_ID" ]]; then
    TEXT="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(j.jobs?.[0]?.payload?.text||"")' "$LEASE")"
    echo "$TEXT" | grep -q 'media ok'
    echo "$TEXT" | grep -q 'image/png'
    curl -sf -X POST "$GW/v1/agent/outbound/${JOB_ID}/ack" \
      -H "authorization: Bearer $AGENT" \
      -H "content-type: application/json" \
      -d '{"result":"sent"}' >/dev/null
    break
  fi
  sleep 0.25
done
test -n "$JOB_ID"

echo "== rejected MIME still delivered with accepted:false =="
REJ="$(curl -sf -X POST "$GW/v1/agent/inbound" \
  -H "authorization: Bearer $AGENT" \
  -H "content-type: application/json" \
  -d '{"eventId":"media-smoke-rej-1","chatType":"dm","chatId":"85261110253","senderPhone":"85261110253","text":null,"raw":{"hasMedia":true,"media":{"accepted":false,"type":"image/gif","mimetype":"image/gif","reason":"mime_not_allowed"}}}' )"
node -e 'const j=JSON.parse(process.argv[1]); if(!j.delivered||j.event.raw.media.accepted!==false) process.exit(1)' "$REJ"

echo "SMOKE_INBOUND_MEDIA_OK"
