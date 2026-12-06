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

### C. Add Postgres

1. In the same project: **New** → **Database** → **PostgreSQL**.
2. Open the **cloud-gateway** service → **Variables**.
3. Add reference / shared variable so `DATABASE_URL` comes from Postgres  
   (Railway UI: “Variable” → “Add reference” → Postgres `DATABASE_URL`, **or** connect plugin which injects `DATABASE_URL` automatically).
4. Set manually:

```text
QUEUE_BACKEND=postgres
ADMIN_API_KEY=<long-random>
AGENT_TOKEN=<long-random-same-as-home-agent>
```

Optional pacing overrides (defaults are fine): `JITTER_MIN_MS`, `JITTER_MAX_MS`, etc.

5. Redeploy cloud-gateway after variables are set.

### D. Verify

```bash
curl -s https://<your-railway-domain>/v1/health
```

Expect `"ok":true` and `"database":{"ok":true}`.

Create a project:

```bash
curl -s -X POST https://<your-railway-domain>/v1/admin/projects \
  -H "authorization: Bearer $ADMIN_API_KEY" \
  -H "content-type: application/json" \
  -d '{"id":"demo-a","name":"Demo A","inboundWebhookUrl":"https://example.com/inbound"}'
```

### E. Point home local-agent at Railway

On the home PC `.env`:

```text
WA_GATEWAY_BASE_URL=https://<your-railway-domain>
WA_AGENT_TOKEN=<same as AGENT_TOKEN on Railway>
```

Do **not** deploy local-agent to Railway.

### F. If contracts Build failed again

You still have a service whose root is `packages/contracts`. Delete that service. Only the repo-root Dockerfile service should exist for the app.
