# Phase 4 — outbound pacing & resilience

Cloud owns the send gate. Local agent still only **lease → send text → ack** (no `/api/send`).

## Rules (configurable)

| Rule | Default env | Behavior |
|------|-------------|----------|
| Global serial | `maxInFlight=1` | At most one `leased` job |
| Jitter | `JITTER_MIN_MS=2000` … `JITTER_MAX_MS=8000` | After each `sent`, next lease waits random delay |
| Min reply delay | `MIN_REPLY_DELAY_MS` (default = jitter min; `0` ok for CI) | New jobs get `available_at = now + delay` |
| Project / min | `PROJECT_RATE_PER_MINUTE=15` (or project `rate_limit_per_minute`) | Extra jobs stay queued |
| Global hour/day | `GLOBAL_RATE_PER_HOUR=200`, `GLOBAL_RATE_PER_DAY=1000` | Lease returns empty when capped |
| Priority | body `priority` | `conversation` < `system` < `broadcast` (lower rank first) |
| Retries | `MAX_SEND_ATTEMPTS=5` | Exponential backoff; then `dead` |
| Depth slowdown | `QUEUE_DEPTH_SLOWDOWN_*` | Deeper queue → slightly longer gate |

## Demo pacing locally

```bash
# Short jitter for a visible demo (still serial)
export JITTER_MIN_MS=2000 JITTER_MAX_MS=3000 MIN_REPLY_DELAY_MS=2000
export DATABASE_URL=postgres://wa:wa@localhost:5432/wa_gateway
npm run start:cloud

# Admin metrics
curl -s http://localhost:8080/v1/admin/metrics \
  -H "authorization: Bearer $ADMIN_API_KEY" | jq

# Enqueue several messages (mixed priority), then dry-run agent:
WA_DRY_RUN=1 WA_LEASE_POLL_MS=500 npm run start -w @wa-gateway/local-agent
```

Or run the scripted smoke (uses short jitter in CI):

```bash
bash scripts/smoke-pacing.sh
```

Watch `metrics.pacing.recentIntervalsMs` — intervals should stay ≥ jitter min when sends complete back-to-back. Lease while one job is in flight returns `skippedReason: "in_flight"` or `"jitter_gate"`.

## Prove no local bypass

- `packages/local-agent` has no send HTTP API; outbound loop only calls lease/ack.
- Cloud `GET /v1/agent/outbound/lease` ignores client batch size and returns ≤1 job.
