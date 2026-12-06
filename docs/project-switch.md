# Sticky project switch (`轉#CODE`)

Cloud-gateway feature for phones that are eligible for **more than one** active project.

## Eligibility model

| Kind | Rule |
|------|------|
| **Groups** | Still exclusive — same group JID on two active projects → **409** `routing_conflict` |
| **Phones (one project)** | Unchanged “exclusive default”: listed on a single whitelist → always route there |
| **Phones (multi)** | Same phone **may** appear on multiple active project whitelists. Inbound uses a **sticky** binding |

There is no separate shared-eligibility table: multi-eligibility is “phone appears in more than one `allowedPhones` snapshot”. Switch **code** = project `id` (case-insensitive), e.g. `SK11`, `demo-a`.

## User commands (DM text)

Handled in **cloud-gateway** on `POST /v1/agent/inbound` **before** forwarding to the project webhook. Not forwarded as a normal inbound event.

| Message | Effect |
|---------|--------|
| `轉#SK11` | If phone is eligible for that project id → bind sticky phone→project, enqueue confirmation |
| `轉#列表` / `轉#list` / `轉#ls` / `轉#?` | Enqueue list of eligible codes |
| Invalid / unauthorized code | Enqueue error + available codes |

Whitespace after `轉` / `#` is tolerated (`轉 # SK11`). Groups ignore switch commands (group JID routing unchanged).

## Sticky lifetime

- Binding lives in Postgres `phone_sticky_bindings` until the next successful `轉#…`.
- If sticky points at a project that is no longer eligible (removed from whitelist, paused/revoked), gateway clears it.
- Multi-eligible DM **without** a valid sticky → **no webhook forward**; gateway enqueues a “pick a project” prompt (`reason: needs_project_switch`).

## Outbound replies

Confirmations / lists / errors are enqueued on the normal outbound queue (`priority: system`, `minReplyDelayMs: 0`) so the local agent sends them like any other job.

## Admin

Routing tab (zh-HK / English) documents the rule and shows sticky bindings + multi-eligible phone markers. `GET /v1/admin/routing` includes `stickyBindings` and merged `phoneEligibility`.

## API shapes (inbound)

| `reason` | Meaning |
|----------|---------|
| `project_switch` | Handled `轉#…` (see `switch.action`: `list` \| `bound` \| `invalid`) |
| `needs_project_switch` | Multi-eligible, no sticky — prompt queued |
| `no_matching_route` | Not eligible (including ignored switch from non-eligible phone) |

## Ops note

After deploy, `sql/init.sql` creates `phone_sticky_bindings` on boot (idempotent). Hard-refresh `/admin/` for updated copy.
