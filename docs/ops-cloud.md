# Ops — cloud gateway

## Local / compose

```bash
cp .env.example .env
docker compose up --build
curl -s http://localhost:8080/v1/health
```

Postgres initializes schema from `packages/cloud-gateway/sql/init.sql` (also applied on process boot).

## Env

| Variable | Purpose |
|----------|---------|
| `PORT` | Listen port (Railway sets this; default `8080`) |
| `HOST` | Bind address (default `0.0.0.0`) |
| `DATABASE_URL` | Postgres URL (Railway Postgres plugin provides this) |
| `QUEUE_BACKEND` | `postgres` (MVP) |
| `ADMIN_API_KEY` | Admin API |
| `AGENT_TOKEN` | Local agent auth (home PC) |
| `PUBLIC_BASE_URL` | Public HTTPS origin for inbound media temp URLs (`/v1/media/:id`). Falls back to `RAILWAY_PUBLIC_DOMAIN`. Without either, webhooks get `dataBase64` instead of `url`. |
| `MEDIA_TTL_SECONDS` | Temp media TTL (default `3600`) |
| `JSON_BODY_LIMIT` | Agent inbound JSON limit (default `8mb` for ≤5MB media) |
| `OUTBOUND_IMAGE_ENABLED` | `1`/`true` to accept outbound JPEG/PNG upload + image jobs. Default **off** so an old local-agent is not leased image jobs. Enable only after the Mac local-agent is upgraded. |
| `OUTBOUND_MEDIA_TTL_SECONDS` | Outbound image temp TTL (default `86400`, separate from inbound `MEDIA_TTL_SECONDS`) |
| `OUTBOUND_MEDIA_TMP_DIR` | Outbound image temp dir (default OS tmp `wa-gateway-outbound-media`) |
| `OUTBOUND_MEDIA_MAX_BYTES` | Max outbound image size (default 5MB) |
| `MEDIA_LEASE_SECONDS` | Lease duration for image jobs (default `180`, max `300`) |
| `JITTER_*` / rate caps | See [phase-4-pacing.md](./phase-4-pacing.md) |

Local agent and demo-project stay **off** Railway (home PC / elsewhere). `contracts` is a library, not a service.

---

## Railway (recommended first deploy)

Repo already pins a **single** service via root [`railway.toml`](../railway.toml) → Dockerfile at `packages/cloud-gateway/Dockerfile`. Schema migrates on boot; TLS to Postgres is enabled automatically for non-localhost URLs.

### A. Clean up auto-created monorepo services

Railway often creates one service per workspace package. In project **heartfelt-dedication** (or your project):

1. Open the Railway project dashboard.
2. **Delete** these services if present (Settings → Delete service):
   - `@wa-gateway/contracts` (library — must not deploy)
   - `@wa-gateway/local-agent` (runs on home PC)
   - `@wa-gateway/demo-project` (optional local/demo only)
   - any empty/failed services from monorepo detection
3. Keep **one** app service for the gateway (rename to `cloud-gateway` if you like).
4. Keep / add **Postgres** (see below).

### B. One cloud-gateway service (repo root)

1. **New service** → **GitHub Repo** → `11theridings-hk/ws21223344` (or reconnect existing).
2. Service settings:
   - **Root Directory:** leave **empty** / repository root (do **not** set `packages/contracts` or other package folders).
   - **Builder:** Dockerfile (from `railway.toml`; path `packages/cloud-gateway/Dockerfile`).
3. Confirm deploy start uses image `CMD` → `node dist/index.js` inside `packages/cloud-gateway`.

If you already have a broken service rooted at `packages/contracts`, delete it and create a new one from the **repo root** as above.

### C. Add Postgres + wire `DATABASE_URL` (required)

If migrate/logs show `127.0.0.1:5432` or `localhost`, the app service does **not** have the plugin URL — fix Variables before redeploying.

1. Same project: **New** → **Database** → **PostgreSQL** (if you do not already have one).
2. Click the **cloud-gateway** (app) service — not the Postgres service.
3. Open the **Variables** tab.
4. Delete any hardcoded `DATABASE_URL` that contains `localhost` / `127.0.0.1` / `wa:wa@localhost`.
5. Click **+ New Variable** → **Add Reference** (sometimes labeled **Variable Reference** / **Shared Variable**).
6. Choose the **PostgreSQL** service → select **`DATABASE_URL`** (private URL) → add it so the app variable is also named **`DATABASE_URL`**.
7. Add/set these raw variables on the same app service:

```text
QUEUE_BACKEND=postgres
ADMIN_API_KEY=<long-random>
AGENT_TOKEN=<long-random-same-as-home-agent>
```

8. **Deploy** / redeploy cloud-gateway. Boot logs should show `database: host=...railway...` (or the plugin host), then `schema migrate: ok` — never `127.0.0.1`.

Optional pacing overrides: `JITTER_MIN_MS`, `JITTER_MAX_MS`, etc.

If `QUEUE_BACKEND=postgres` and `DATABASE_URL` is missing (or localhost on Railway), the process now **exits immediately** with a clear error instead of trying loopback.

### D. Verify

```bash
curl -s https://<your-railway-domain>/v1/health
```

Expect `"ok":true` and `"database":{"ok":true}`.

Admin console (Phase 5): open `https://<your-railway-domain>/admin/` and sign in with **`ADMIN_API_KEY`**. Details: [phase-5-admin.md](./phase-5-admin.md).

**Group JIDs without Mac access:** once local-agent is connected, open **Routing → 偵測到的群組** (or `GET /v1/admin/agent/groups`). The table contrasts agent groups vs routing — unbound rows sort first with 「未綁定」. The agent must already be a WhatsApp group member — invite links are not JIDs.

Create a project (API or console):

```bash
curl -s -X POST https://<your-railway-domain>/v1/admin/projects \
  -H "authorization: Bearer $ADMIN_API_KEY" \
  -H "content-type: application/json" \
  -d '{"id":"demo-a","name":"Demo A","inboundWebhookUrl":"https://example.com/inbound"}'
```

### Redeploy after Phase 5

1. Merge/push `main` (Railway watches `packages/cloud-gateway/**`).
2. Confirm deploy healthy: `/v1/health` + open `/admin/`.
3. Boot migrate creates/updates `usage_daily` bytes columns, `gateway_settings`, `alert_log`, `project_billing` — no manual SQL.
4. Keep existing `ADMIN_API_KEY` / `AGENT_TOKEN` / `DATABASE_URL`.
5. Optional: in `/admin/` → Settings, set pacing overrides + Resend alert emails/API key (stored in DB; not required as Railway env).
6. Chinese checklist: [ops-checklist-zh.md](./ops-checklist-zh.md).

### E. Point home local-agent at Railway

On the home PC `.env`:

```text
WA_GATEWAY_BASE_URL=https://<your-railway-domain>
WA_AGENT_TOKEN=<same as AGENT_TOKEN on Railway>
```

Do **not** deploy local-agent to Railway.

### F. If contracts Build failed again

You still have a service whose root is `packages/contracts`. Delete that service. Only the repo-root Dockerfile service should exist for the app.
