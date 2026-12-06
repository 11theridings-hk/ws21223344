# Phase 5 — Cloud admin console

Served by the same Railway `cloud-gateway` service (no extra deploy).

## URL

| Env | Path |
|-----|------|
| Railway (live) | `https://wa-bot-2424242.up.railway.app/admin/` |
| Local | `http://localhost:8080/admin/` |

## Login

1. Open `/admin/`.
2. Paste the Railway variable **`ADMIN_API_KEY`**.
3. Submit — gateway sets an **HttpOnly** cookie (`wa_admin_key`, 7 days, `SameSite=Strict`).
4. Sign out clears the cookie.

API clients can keep using:

```http
Authorization: Bearer <ADMIN_API_KEY>
```

or `X-Admin-Key: <ADMIN_API_KEY>`.

Session helpers:

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/v1/admin/session` | `{ "apiKey": "..." }` → set cookie |
| `GET` | `/v1/admin/session` | `{ authenticated: true\|false }` |
| `DELETE` | `/v1/admin/session` | clear cookie |

## Console tabs

- **Overview** — agent online/offline, DB, queue depth, pacing intervals
- **Projects** — create / edit webhook / pause / revoke / rotate token & webhook secret (shown once)
- **Routing** — phones + group JIDs per project; conflicts show as 409 with owners
- **Usage** — inbound routed + outbound sent by day/project (Postgres `usage_daily`, with sent-job backfill)
- **Settings** — env-safe config (secret values never returned); **pacing knobs are read-only here**

## Human-like pacing (where it lives)

Outbound “non-instant” behavior is **Phase 4 cloud queue**, not admin write controls:

- Enforced on lease/ack: global serial send, jitter 2–8s, min reply delay, project/global caps, DLQ.
- Tuned via Railway/env: `JITTER_MIN_MS`, `JITTER_MAX_MS`, `MIN_REPLY_DELAY_MS`, `PROJECT_RATE_PER_MINUTE`, `GLOBAL_RATE_PER_*`, `MAX_SEND_ATTEMPTS`.
- Admin UI **shows** live intervals + effective config (Settings / Overview). Plan §8.5: params must be configurable (not hard-coded in local-agent); Phase 5 list does **not** require editing them in the console.

## Plan Phase 5 checklist vs this build

| Plan item (PDF §10 Phase 5 + §8A 管理 UI) | Status |
|------------------------------------------|--------|
| 總覽 | Done |
| 專案列表（token／webhook／status） | Done |
| 專案用量（訊息條數） | Done (message counts) |
| 路由檢視 | Done (admin can also edit; plan preferred business-project sync + 唯讀) |
| 佇列／死信深度 | Done (view) |
| 本機心跳／QR 狀態 | Done |
| 告警設定（Resend 等） | **Not in this build** (UI status only; email alerts deferred) |
| 載入群組清單 | **Skipped** — PDF §8A superseded: 手動貼 JID only |
| 用量媒體位元組 | **Not yet** (no media staging bytes meter; text MVP) |

## Extra admin APIs

| Method | Path |
|--------|------|
| `GET` | `/v1/admin/projects/:id` |
| `PATCH` | `/v1/admin/projects/:id` (status, name, webhook URL, rate limit) |
| `POST` | `/v1/admin/projects/:id/rotate-token` |
| `POST` | `/v1/admin/projects/:id/rotate-webhook-secret` |
| `GET` | `/v1/admin/routing` |
| `PUT` | `/v1/admin/routing/:projectId` |
| `GET` | `/v1/admin/usage?days=14` |
| `GET` | `/v1/admin/settings` |

## Railway redeploy

Push to `main` (or redeploy the existing cloud-gateway service). Boot still runs `sql/init.sql` (idempotent) and creates `usage_daily` if missing. No new env vars required beyond existing `ADMIN_API_KEY`.

Chinese ops checklist: [ops-checklist-zh.md](./ops-checklist-zh.md).
