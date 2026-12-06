# WhatsApp multi-project gateway

Independent cloud gateway + local agent so one WhatsApp number can serve many business projects over a standard HTTPS API.

**Routing:** group JIDs stay exclusive across **active** projects (**409** `routing_conflict` on overlap). Phones may be listed on multiple projects (multi-eligible); single-project phones behave as before. Multi-eligible DMs sticky-switch with WhatsApp `轉#CODE` / `轉#列表` — see [docs/project-switch.md](docs/project-switch.md).

**Boundary:** zero SK11 business code in this repo. Existing WS-BOT / SK11 stay untouched until Phase 6 cutover.

## Monorepo

| Path | Role |
|------|------|
| `packages/contracts` | Shared Zod schemas / TypeScript types |
| `packages/cloud-gateway` | Cloud service (routing, queue, APIs) |
| `packages/local-agent` | On-prem wwebjs agent (scaffold; WS-BOT affinity later) |
| `packages/demo-project` | Demo business project mock (not SK11) |
| `docs/` | Architecture, API, ops, onboarding |

## Decisions

- **Queue:** Postgres MVP (`FOR UPDATE SKIP LOCKED` lease); Redis optional later.
- **Health:** `GET /v1/health` on cloud-gateway.
- **Phase 1:** project admin CRUD, routing + conflicts, messages queue, agent heartbeat/inbound/lease/ack. See [docs/phase-1-curl.md](docs/phase-1-curl.md).
- **Phase 2:** local-agent (wwebjs + LocalAuth, QR/status, inbound + lease/ack). See [docs/ops-local.md](docs/ops-local.md).
- **Phase 3:** demo-project A/B + onboarding. See [docs/onboarding-project.md](docs/onboarding-project.md).
- **Phase 4:** cloud pacing (serial + jitter + caps + DLQ + metrics). See [docs/phase-4-pacing.md](docs/phase-4-pacing.md).
- **Phase 5:** cloud admin console at `/admin/` (projects, routing, usage, settings). See [docs/phase-5-admin.md](docs/phase-5-admin.md).
- **Railway:** deploy **only** cloud-gateway (+ Postgres). See [docs/ops-cloud.md](docs/ops-cloud.md). Do not deploy `contracts` / `local-agent` / `demo-project` as services.

## Quick start

```bash
cp .env.example .env
npm install
docker compose up -d postgres
npm run dev:cloud
curl -s http://localhost:8080/v1/health
```

Or run gateway + Postgres together:

```bash
docker compose up --build
curl -s http://localhost:8080/v1/health
```

### Home PC stack (ELTON / Windows, Railway gateway already live)

```powershell
copy .env.example .env   # set WA_GATEWAY_BASE_URL + WA_AGENT_TOKEN
copy packages\demo-project\env\demo-a.env.example packages\demo-project\env\demo-a.env
copy packages\demo-project\env\demo-b.env.example packages\demo-project\env\demo-b.env
npm install
.\scripts\start-local-stack.ps1 -StartNgrok
.\scripts\health-local-stack.ps1
.\scripts\stop-local-stack.ps1
```

Starts **local-agent + demo-a + demo-b + dual-demo path proxy** (ngrok optional). Session files stay in `packages/local-agent/.wwebjs_auth` across restart. Chinese ops checklist: [docs/ops-checklist-zh.md](docs/ops-checklist-zh.md). Full English ops: [docs/ops-local.md](docs/ops-local.md).

## Docs

See [docs/plan.md](docs/plan.md) for the development plan (source of truth in-repo).
