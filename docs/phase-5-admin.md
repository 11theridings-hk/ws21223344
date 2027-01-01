# Phase 5 — Cloud admin console

Served by the same Railway `cloud-gateway` service (no extra deploy).

## URL

| Env | Path |
|-----|------|
| Railway (live) | `https://wa-bot-2424242.up.railway.app/admin/` |
| Local | `http://localhost:8080/admin/` |

## Language

UI is bilingual (**zh-HK** default + **English**). Toggle **中文 / English** on the login panel and top bar. Preference is stored in `localStorage` key `wa_admin_locale`. API paths, JSON fields, and status values in requests stay English.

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
- **Projects** — create / edit webhook / pause / revoke / delete (revoked only) / rotate token & webhook secret (shown once)
- **Routing** — phones + group JIDs per project; **groups** stay exclusive (**409** `routing_conflict` on overlap). **Phones** may be multi-listed; multi-eligible sticky switch via WhatsApp `轉#CODE` / `轉#列表` (see [project-switch.md](./project-switch.md)); UI shows sticky bindings + multi markers
- **Usage** — inbound/outbound counts + **bytes** (`usage_daily`; inbound media `sizeBytes`, outbound UTF-8 text length or outbound image `sizeBytes` + caption). **Billing** subsection: per-project monthly fee / quotas / overage rates, current Asia/Hong_Kong month cost preview, download statement PDF (project or all).
- **Settings** — editable **pacing** (Postgres persist + immediate apply), **Resend alerts**, env-safe readout

## Human-like pacing (where it lives)

Outbound “non-instant” behavior is still **Phase 4 cloud queue** (lease/ack gate). Tuning:

- **Defaults:** Railway/env (`JITTER_*`, `MIN_REPLY_DELAY_MS`, rate caps, …)
- **Overrides:** Admin Settings → Save pacing → `PATCH /v1/admin/pacing` → stored in `gateway_settings` key `pacing`, applied in-process immediately (no restart)
- Live intervals still shown on Overview / Settings

## Alerts (Resend)

Configure in Settings (or `PATCH /v1/admin/alerts`):

- Enable flag, from/to emails, Resend API key (stored in DB, never returned in full)
- Events: agent offline / QR needed / dead-letter (cooldown)
- Background watcher every ~30s + hooks on heartbeat/ack
- `POST /v1/admin/alerts/test` runs one evaluation pass

Optional Railway note: no `RESEND_API_KEY` env required — key lives in admin DB settings.

## Plan Phase 5 checklist vs this build

| Plan item (PDF §10 Phase 5 + §8A 管理 UI) | Status |
|------------------------------------------|--------|
| 總覽 | Done |
| 專案列表（token／webhook／status） | Done |
| 專案用量（訊息條數 + 媒體／流量位元組） | Done |
| 路由檢視 | Done (admin can also edit) |
| 佇列／死信深度 | Done (view) |
| 本機心跳／QR 狀態 | Done |
| 告警設定（Resend） | Done |
| 仿人節奏參數可調 | Done (admin persist + apply) |
| 載入群組清單 | **Done** — local-agent reports member `@g.us` chats on heartbeat; Admin **Routing → 偵測到的群組** contrasts agent groups vs routing (unbound first, 「未綁定」 highlight, Copy / Add to project…). Invite link ≠ JID; bot must be a member |

## Extra admin APIs

| Method | Path |
|--------|------|
| `GET` | `/v1/admin/projects/:id` |
| `PATCH` | `/v1/admin/projects/:id` (status, name, webhook URL, rate limit) |
| `DELETE` | `/v1/admin/projects/:id` (hard-delete; **409** unless `status=revoked`) |
| `POST` | `/v1/admin/projects/:id/rotate-token` |
| `POST` | `/v1/admin/projects/:id/rotate-webhook-secret` |
| `GET` | `/v1/admin/routing` |
| `PUT` | `/v1/admin/routing/:projectId` |
| `GET` | `/v1/admin/usage?days=14` |
| `GET` | `/v1/admin/billing?yearMonth=YYYY-MM` |
| `GET` / `PUT` | `/v1/admin/projects/:id/billing` |
| `GET` | `/v1/admin/projects/:id/billing/statement.pdf` |
| `GET` | `/v1/admin/billing/statement.pdf` |
| `GET` | `/v1/admin/settings` (includes `agent.knownGroups`) |
| `GET` | `/v1/admin/agent/groups` |

### Billing meter (no payment gateway)

- Period = **Asia/Hong_Kong** calendar month (`usage_daily` day keys also use HK dates).
- Defaults: billing **disabled**, quotas/prices `0` until configured.
- Estimated total when enabled: `monthlyFee + messageOverage + trafficOverage` (traffic overage in MiB = bytes ÷ 1 048 576).
- Admin UI: **Usage** tab → Billing cards, or Projects → **計費 / Billing**. PDF buttons use the selected month + current UI locale.

## Railway redeploy

Push to `main` (or redeploy the existing cloud-gateway service). Static admin assets under `packages/cloud-gateway/public/admin/` (including `i18n.js`) ship with the image — no new env vars. Boot still runs `sql/init.sql` (idempotent). Hard-refresh `/admin/` after deploy if the browser cached old JS/CSS.

Chinese ops checklist: [ops-checklist-zh.md](./ops-checklist-zh.md).
