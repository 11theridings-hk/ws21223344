# Ops — cloud gateway

## Local / compose

```bash
cp .env.example .env
docker compose up --build
curl -s http://localhost:8080/v1/health
```

Postgres initializes schema from `packages/cloud-gateway/sql/init.sql`.

## Env

| Variable | Purpose |
|----------|---------|
| `PORT` | Listen port (default `8080`) |
| `DATABASE_URL` | Postgres connection string |
| `QUEUE_BACKEND` | `postgres` (MVP) |
| `ADMIN_API_KEY` | Admin API (Phase 1+) |
| `AGENT_TOKEN` | Local agent auth (Phase 1+) |
