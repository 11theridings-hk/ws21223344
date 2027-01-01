# API

Cloud Gateway APIs (Phase 1–5). Base URL example: `http://localhost:8080`.

Auth:

| Audience | Header |
|----------|--------|
| Project APIs | `Authorization: Bearer <project_token>` |
| Agent APIs | `Authorization: Bearer <AGENT_TOKEN>` |
| Admin APIs | `Authorization: Bearer <ADMIN_API_KEY>` (or `X-Admin-Key`), or admin session cookie from `POST /v1/admin/session` |

## Health

| Method | Path | Auth |
|--------|------|------|
| `GET` | `/v1/health` | none |

## Admin console (UI)

| Method | Path | Auth |
|--------|------|------|
| `GET` | `/admin/` | Browser UI (login with `ADMIN_API_KEY`) |

See [phase-5-admin.md](./phase-5-admin.md).

## Admin (session + projects + routing + usage)

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/v1/admin/session` | Login; sets HttpOnly cookie |
| `GET` | `/v1/admin/session` | Session check |
| `DELETE` | `/v1/admin/session` | Logout |
| `POST` | `/v1/admin/projects` | Create project; returns plaintext `token` once |
| `GET` | `/v1/admin/projects` | List projects |
| `GET` | `/v1/admin/projects/:id` | Project + routing snapshot |
| `PATCH` | `/v1/admin/projects/:id` | `status` / `name` / `inboundWebhookUrl` / `rateLimitPerMinute` |
| `DELETE` | `/v1/admin/projects/:id` | Hard-delete; only when `status=revoked` (**409** otherwise). Cascades routing / sticky / jobs / usage |
| `POST` | `/v1/admin/projects/:id/rotate-token` | New project token (once) |
| `POST` | `/v1/admin/projects/:id/rotate-webhook-secret` | New webhook secret (once) |
| `GET` | `/v1/admin/routing` | All project routing + merged map + `stickyBindings` / `phoneEligibility` |
| `PUT` | `/v1/admin/routing/:projectId` | Admin write routing (group exclusivity: **409** `routing_conflict`; phones may overlap) |
| `GET` | `/v1/admin/usage?days=14` | Inbound/outbound counts + bytes by day/project |
| `GET` | `/v1/admin/billing?yearMonth=YYYY-MM` | Per-project billing config + current-period usage/cost preview (Asia/Hong_Kong calendar month) |
| `GET` | `/v1/admin/projects/:id/billing?yearMonth=YYYY-MM` | One project billing statement preview |
| `PUT` | `/v1/admin/projects/:id/billing` | Upsert per-project pricing/quotas/meters (`enabled`, `monthlyFee`, `includedMessages`, `includedBytes`, `overagePerMessage`, `overagePerMb`, `meterMessages`, `meterBytes`, `currency`) |
| `GET` | `/v1/admin/projects/:id/billing/statement.pdf?yearMonth=YYYY-MM&locale=zh-HK\|en` | Downloadable A4 monthly statement PDF |
| `GET` | `/v1/admin/billing/statement.pdf?yearMonth=YYYY-MM&locale=zh-HK\|en` | All-projects summary PDF (+ per-project detail pages) |
| `GET` | `/v1/admin/metrics` | Queue depth, inter-send intervals, effective pacing |
| `POST` | `/v1/admin/pacing/reset-gate` | Set global `nextEligibleAt` to now (unblock lease after WA recovery) |
| `POST` | `/v1/admin/queue/requeue-dead` | `{ destination?, limit? }` — dead → queued, attempts=0; also clears pacing gate |
| `PATCH` | `/v1/admin/pacing` | Persist + apply jitter/delay/rate knobs (DB overrides env) |
| `GET` | `/v1/admin/alerts` | Resend alert settings (API key masked) |
| `PATCH` | `/v1/admin/alerts` | Update alert settings / Resend key |
| `POST` | `/v1/admin/alerts/test` | Run alert evaluator once |
| `GET` | `/v1/admin/settings` | Agent/health (+ `knownGroups` / `groupsUpdatedAt`) + effective pacing + alerts + env-safe config |
| `GET` | `/v1/admin/agent/groups` | Last groups reported by local-agent heartbeat (`@g.us` membership; invite link ≠ JID) |

Seed CLI: `npm run seed -w @wa-gateway/cloud-gateway` (HTTP via `GATEWAY_URL` or direct DB).

## Project → cloud

| Method | Path | Notes |
|--------|------|-------|
| `PUT` | `/v1/routing` | Full snapshot; **group** overlap across active projects → **409** `routing_conflict`; phones may be multi-listed |
| `GET` | `/v1/routing` | Read own snapshot |
| `POST` | `/v1/outbound-media` | Upload JPEG/PNG bytes (`Content-Type: image/jpeg` or `image/png`, ≤5MB). Returns `mediaId`. Requires `OUTBOUND_IMAGE_ENABLED=1`. |
| `POST` | `/v1/messages` | Enqueue outbound. Default/`type` omitted: text `{ to, text, idempotencyKey }`. Image: `{ to, type:"image", mediaId, caption?, idempotencyKey }`. Optional `priority`. Idempotent on `(projectId, idempotencyKey)`. |
| `GET` | `/v1/messages/:id` | Status |

## Cloud ↔ local agent

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/v1/agent/heartbeat` | Session status; refreshes health “connected”. Optional `groups: [{ jid, name? }]` (max 200, `@g.us` only) + `groupsUpdatedAt` — local-agent reports WhatsApp membership for admin discovery |
| `POST` | `/v1/agent/inbound` | Route by phone whitelist or group JID; DM `轉#CODE` handled here (no webhook forward); else forward webhook + HMAC. Body limit ~8mb for ≤5MB media base64. Accepted media is temp-stored; webhook `raw.media` carries `sizeBytes`/`type`/`url` (or `dataBase64` fallback). |
| `GET` | `/v1/agent/outbound/lease` | Global serial ≤1 job; may be empty with `skippedReason` (jitter/in_flight/caps) |
| `POST` | `/v1/agent/outbound/{id}/ack` | `{ "result": "sent" \| "failed" }` — `sent` opens next jitter window |
| `GET` | `/v1/agent/routing` | Merged phones/groups map (+ sticky / eligibility) for all active projects |
| `GET` | `/v1/media/:id` | Temp inbound media bytes (opaque id, TTL; no auth). Needs `PUBLIC_BASE_URL` (or Railway public domain) for webhook URLs. |
| `GET` | `/v1/agent/outbound-media/:id` | Agent download of a previously uploaded outbound image (agent token). Separate store/TTL from inbound `/v1/media`. |

### Inbound media shape (`raw.media`)

| Field | Notes |
|-------|--------|
| `accepted` | `true` only when MIME whitelist + ≤5MB |
| `type` | MIME (`image/jpeg`, `image/png`, `application/pdf`, …); `mimetype` alias kept |
| `sizeBytes` | Decoded byte length |
| `url` | Preferred: `GET {PUBLIC_BASE_URL}/v1/media/{id}` |
| `dataBase64` | Fallback when public base URL unset / store failed |
| `filename` / `reason` | Optional |

Sticky switch: [project-switch.md](./project-switch.md). Curl walkthrough: [phase-1-curl.md](./phase-1-curl.md). Pacing: [phase-4-pacing.md](./phase-4-pacing.md).
