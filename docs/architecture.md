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

## Phase 0 decisions

- Queue backend: **Postgres** MVP (Redis optional later)
- No SK11 code in this repository
