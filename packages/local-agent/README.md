# local-agent

On-prem WhatsApp agent scaffold. Phase 0 is structure only.

## Later (Phase 2)

- Mirror existing WS-BOT layout/ops: `whatsapp-web.js`, LocalAuth session dir, QR/status, service scripts
- Cloud only: heartbeat, inbound upload, outbound lease/ack
- No SK11 (or any) business commands in this package

## Env

See repo root `.env.example` (`WA_GATEWAY_BASE_URL`, `WA_AGENT_TOKEN`, `WA_SESSION_DIR`).
