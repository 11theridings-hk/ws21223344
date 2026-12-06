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
| `POST` | `/v1/admin/projects/:id/rotate-token` | New project token (once) |
| `POST` | `/v1/admin/projects/:id/rotate-webhook-secret` | New webhook secret (once) |
| `GET` | `/v1/admin/routing` | All project routing + merged map + `stickyBindings` / `phoneEligibility` |
| `PUT` | `/v1/admin/routing/:projectId` | Admin write routing (group exclusivity: **409** `routing_conflict`; phones may overlap) |
| `GET` | `/v1/admin/usage?days=14` | Inbound/outbound counts + bytes by day/project |
| `GET` | `/v1/admin/metrics` | Queue depth, inter-send intervals, effective pacing |
| `POST` | `/v1/admin/pacing/reset-gate` | Set global `nextEligibleAt` to now (unblock lease after WA recovery) |
| `POST` | `/v1/admin/queue/requeue-dead` | `{ destination?, limit? }` — dead → queued, attempts=0; also clears pacing gate |
| `PATCH` | `/v1/admin/pacing` | Persist + apply jitter/delay/rate knobs (DB overrides env) |
| `GET` | `/v1/admin/alerts` | Resend alert settings (API key masked) |
| `PATCH` | `/v1/admin/alerts` | Update alert settings / Resend key |
| `POST` | `/v1/admin/alerts/test` | Run alert evaluator once |
| `GET` | `/v1/admin/settings` | Agent/health + effective pacing + alerts + env-safe config |

Seed CLI: `npm run seed -w @wa-gateway/cloud-gateway` (HTTP via `GATEWAY_URL` or direct DB).

## Project → cloud

| Method | Path | Notes |
|--------|------|-------|
| `PUT` | `/v1/routing` | Full snapshot; **group** overlap across active projects → **409** `routing_conflict`; phones may be multi-listed |
| `GET` | `/v1/routing` | Read own snapshot |
| `POST` | `/v1/messages` | Enqueue text outbound; optional `priority` (`conversation`\|`system`\|`broadcast`); idempotent on `(projectId, idempotencyKey)` |
| `GET` | `/v1/messages/:id` | Status |

## Cloud ↔ local agent

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/v1/agent/heartbeat` | Session status; refreshes health “connected” |
| `POST` | `/v1/agent/inbound` | Route by phone whitelist or group JID; DM `轉#CODE` handled here (no webhook forward); else forward webhook + HMAC |
| `GET` | `/v1/agent/outbound/lease` | Global serial ≤1 job; may be empty with `skippedReason` (jitter/in_flight/caps) |
| `POST` | `/v1/agent/outbound/{id}/ack` | `{ "result": "sent" \| "failed" }` — `sent` opens next jitter window |
| `GET` | `/v1/agent/routing` | Merged phones/groups map (+ sticky / eligibility) for all active projects |

Sticky switch: [project-switch.md](./project-switch.md). Curl walkthrough: [phase-1-curl.md](./phase-1-curl.md). Pacing: [phase-4-pacing.md](./phase-4-pacing.md).
