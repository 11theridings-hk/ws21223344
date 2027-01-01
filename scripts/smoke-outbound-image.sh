#!/usr/bin/env bash
# Outbound image smoke: project uploads JPEG/PNG bytes → mediaId → image job lease.
# Requires OUTBOUND_IMAGE_ENABLED=1 on the gateway. Does not send WhatsApp.
set -euo pipefail

GW="${GW:-http://127.0.0.1:8080}"
ADMIN="${ADMIN_API_KEY:-change-me-admin}"
AGENT="${AGENT_TOKEN:-change-me-agent}"

need() { command -v "$1" >/dev/null || { echo "missing $1" >&2; exit 1; }; }
need curl
need node

echo "== health =="
curl -sf "$GW/v1/health" >/dev/null

PROJ_ID="out-img-$(date +%s)"
echo "== create project $PROJ_ID =="
CREATED="$(curl -sf -X POST "$GW/v1/admin/projects" \
  -H "authorization: Bearer $ADMIN" \
  -H "content-type: application/json" \
  -d "{\"id\":\"$PROJ_ID\",\"name\":\"Outbound Image Smoke\",\"inboundWebhookUrl\":\"http://127.0.0.1:3099/inbound\"}")"
TOKEN="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).token)' "$CREATED")"

# 1x1 PNG
PNG_B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
node -e 'require("fs").writeFileSync("/tmp/out-img.png", Buffer.from(process.argv[1],"base64"))' "$PNG_B64"

echo "== text send still works =="
TEXT_MSG="$(curl -sf -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -d '{"to":"85261110253","text":"text still works","idempotencyKey":"out-img-text-1"}')"
node -e 'const j=JSON.parse(process.argv[1]); if(j.message?.type!=="text"||j.message?.payload?.text!=="text still works") process.exit(1)' "$TEXT_MSG"

echo "== reject GIF / non-image =="
printf 'GIF89a' > /tmp/out-img.gif
GIF_CODE="$(curl -s -o /tmp/out-img-gif.json -w '%{http_code}' -X POST "$GW/v1/outbound-media" \
  -H "authorization: Bearer $TOKEN" \
  -H "content-type: image/png" \
  --data-binary @/tmp/out-img.gif)"
test "$GIF_CODE" = "415"

echo "== upload PNG bytes =="
UPLOAD="$(curl -sf -X POST "$GW/v1/outbound-media" \
  -H "authorization: Bearer $TOKEN" \
  -H "content-type: image/png" \
  --data-binary @/tmp/out-img.png)"
MEDIA_ID="$(node -e 'const j=JSON.parse(process.argv[1]); if(!j.mediaId||j.type!=="image/png"||!(j.sizeBytes>0)||j.contractVersion!==2) process.exit(1); process.stdout.write(j.mediaId)' "$UPLOAD")"

echo "== agent download requires token =="
NOAUTH="$(curl -s -o /tmp/out-img-noauth.json -w '%{http_code}' "$GW/v1/agent/outbound-media/${MEDIA_ID}")"
test "$NOAUTH" = "401"
curl -sf "$GW/v1/agent/outbound-media/${MEDIA_ID}" \
  -H "authorization: Bearer $AGENT" -o /tmp/out-img-dl.png
node -e 'const b=require("fs").readFileSync("/tmp/out-img-dl.png"); if(b[0]!==0x89||b[1]!==0x50) process.exit(1)'

echo "== enqueue image message =="
IMG_MSG="$(curl -sf -X POST "$GW/v1/messages" \
  -H "authorization: Bearer $TOKEN" \
  -H "content-type: application/json" \
  -d "{\"to\":\"85261110253\",\"type\":\"image\",\"mediaId\":\"${MEDIA_ID}\",\"caption\":\"ci caption\",\"idempotencyKey\":\"out-img-1\"}")"
IMG_ID="$(node -e 'const j=JSON.parse(process.argv[1]); if(j.message?.type!=="image"||j.message?.payload?.mediaId!==process.argv[2]) process.exit(1); process.stdout.write(j.message.id)' "$IMG_MSG" "$MEDIA_ID")"

echo "== lease text first, then image with longer lease =="
# Drain the earlier text job if it is still queued.
for i in $(seq 1 30); do
  LEASE="$(curl -sf "$GW/v1/agent/outbound/lease?limit=1" -H "authorization: Bearer $AGENT")"
  JOB_ID="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(j.jobs?.[0]?.id||"")' "$LEASE")"
  if [[ -z "$JOB_ID" ]]; then
    sleep 0.3
    continue
  fi
  TYPE="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(j.jobs?.[0]?.type||"")' "$LEASE")"
  if [[ "$TYPE" == "text" ]]; then
    curl -sf -X POST "$GW/v1/agent/outbound/${JOB_ID}/ack" \
      -H "authorization: Bearer $AGENT" \
      -H "content-type: application/json" \
      -d '{"result":"sent"}' >/dev/null
    sleep 1.2
    continue
  fi
  if [[ "$TYPE" == "image" ]]; then
    test "$JOB_ID" = "$IMG_ID"
    node -e '
      const j=JSON.parse(process.argv[1]);
      if(!(j.leaseSeconds>=60)) process.exit(2);
      const p=j.jobs[0].payload||{};
      if(p.mediaId!==process.argv[2]||p.mimeType!=="image/png"||p.caption!=="ci caption") process.exit(3);
    ' "$LEASE" "$MEDIA_ID"
    curl -sf -X POST "$GW/v1/agent/outbound/${JOB_ID}/ack" \
      -H "authorization: Bearer $AGENT" \
      -H "content-type: application/json" \
      -d '{"result":"sent"}' >/dev/null
    break
  fi
  echo "unexpected lease type $TYPE" >&2
  exit 1
done

STATUS="$(curl -sf "$GW/v1/messages/${IMG_ID}" -H "authorization: Bearer $TOKEN")"
echo "$STATUS" | grep -q '"status":"sent"'

echo "== usage counts image bytes =="
USAGE="$(curl -sf "$GW/v1/admin/usage?days=1" -H "authorization: Bearer $ADMIN")"
node -e '
  const j=JSON.parse(process.argv[1]);
  const rows=(j.usage?.byProject||j.byProject||[]);
  const hit=rows.find(r=>r.projectId===process.argv[2]);
  if(!hit || !(hit.outboundBytes>10)) process.exit(1);
' "$USAGE" "$PROJ_ID"

echo "SMOKE_OUTBOUND_IMAGE_OK"
