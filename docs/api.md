# API

Stub — Phase 0 exposes health only. Full surface arrives in Phase 1.

## Available now

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| `GET` | `/v1/health` | none | Gateway + DB + agent heartbeat freshness |

Example:

```bash
curl -s http://localhost:8080/v1/health
```

## Planned (Phase 1)

### Project → cloud

- `PUT /v1/routing`
- `GET /v1/routing`
- `POST /v1/messages`
- `GET /v1/messages/{id}`

### Cloud ↔ local agent

- `POST /v1/agent/heartbeat`
- `POST /v1/agent/inbound`
- `GET /v1/agent/outbound/lease`
- `POST /v1/agent/outbound/{id}/ack`
- `GET /v1/agent/routing`
