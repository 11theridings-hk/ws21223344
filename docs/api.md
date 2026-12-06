# API

Phase 1 Cloud Gateway MVP. Base URL example: `http://localhost:8080`.

Auth:

| Audience | Header |
|----------|--------|
| Project APIs | `Authorization: Bearer <project_token>` |
| Agent APIs | `Authorization: Bearer <AGENT_TOKEN>` |
| Admin APIs | `Authorization: Bearer <ADMIN_API_KEY>` (or `X-Admin-Key`) |

## Health

| Method | Path | Auth |
|--------|------|------|
| `GET` | `/v1/health` | none |

## Admin (project CRUD)

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/v1/admin/projects` | Create project; returns plaintext `token` once |
| `GET` | `/v1/admin/projects` | List projects |
| `PATCH` | `/v1/admin/projects/:id` | Set `status`: active / paused / revoked |

Seed CLI: `npm run seed -w @wa-gateway/cloud-gateway` (HTTP via `GATEWAY_URL` or direct DB).

## Project → cloud

| Method | Path | Notes |
|--------|------|-------|
| `PUT` | `/v1/routing` | Full snapshot; rejects phone/group conflicts with other **active** projects (`409`) |
| `GET` | `/v1/routing` | Read own snapshot |
| `POST` | `/v1/messages` | Enqueue text outbound; idempotent on `(projectId, idempotencyKey)` |
| `GET` | `/v1/messages/:id` | Status |

## Cloud ↔ local agent

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/v1/agent/heartbeat` | Session status; refreshes health “connected” |
| `POST` | `/v1/agent/inbound` | Route by phone whitelist or group JID; forward webhook + HMAC |
| `GET` | `/v1/agent/outbound/lease` | `FOR UPDATE SKIP LOCKED` lease batch |
| `POST` | `/v1/agent/outbound/:id/ack` | `{ "result": "sent" \| "failed" }` |
| `GET` | `/v1/agent/routing` | Merged phones/groups map for all active projects |

Curl walkthrough: [phase-1-curl.md](./phase-1-curl.md).
