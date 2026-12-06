# Architecture

Stub — expand as Phase 1+ lands.

## Topology

```
Business projects  --HTTPS + project token-->  Cloud Gateway  <-->  Local Agent (wwebjs)
                                                   |
                                              Postgres queue
```

## Components

- **Cloud Gateway:** project registry, routing snapshots, outbound queue, inbound fan-out
- **Local Agent:** single WhatsApp session; heartbeat / inbound / lease-ack only
- **Contracts:** shared Zod + TypeScript types (`packages/contracts`)

## Routing exclusivity

One phone (or group JID) may belong to **only one active project** whitelist. Overlap on `PUT /v1/routing` (project token or admin) returns **409** `routing_conflict`; the existing project keeps the number/JID and continues to receive inbound. Paused/revoked projects do not block the claim.

## Phase 0 decisions

- Queue backend: **Postgres** MVP (Redis optional later)
- No SK11 code in this repository
