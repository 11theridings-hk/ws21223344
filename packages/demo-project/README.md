# demo-project

Minimal business-project mock for multi-tenant verification (Phase 3). **Not SK11.**

## Features

- `POST /inbound` — verifies cloud HMAC (`x-wa-timestamp` / `x-wa-signature`)
- `POST /sync-routing` — `PUT /v1/routing` with `WA_ALLOWED_PHONES` / `WA_GROUPS`
- Auto-reply via `POST /v1/messages` (disable with `DEMO_AUTO_REPLY=0`)

## Two configs (A/B)

See `env/demo-a.env.example` and `env/demo-b.env.example`.

```bash
npm run build -w @wa-gateway/demo-project
set -a && source packages/demo-project/env/demo-a.env && set +a
npm run start -w @wa-gateway/demo-project
```

Onboarding: [docs/onboarding-project.md](../../docs/onboarding-project.md).  
Dual-tenant smoke: [scripts/smoke-dual-tenant.sh](../../scripts/smoke-dual-tenant.sh).
