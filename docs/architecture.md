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

## Routing exclusivity + sticky phones

- **Groups:** one enabled group JID per active project whitelist. Overlap on `PUT /v1/routing` (project token or admin) → **409** `routing_conflict`; incumbent keeps the JID.
- **Phones:** may appear on multiple active whitelists. One listing → exclusive default (always that project). Multiple listings → sticky binding via DM `轉#CODE` (see [project-switch.md](./project-switch.md)). Paused/revoked projects do not count as eligible.

## Phase 0 decisions

- Queue backend: **Postgres** MVP (Redis optional later)
- No SK11 code in this repository
