/**
 * Local Agent scaffold (Phase 0).
 *
 * Later phases will mirror WS-BOT ops habits (wwebjs + LocalAuth session,
 * QR/status, service scripts) while talking only to the cloud gateway:
 * heartbeat, inbound upload, outbound lease/ack — no business logic, no SK11.
 */

const gatewayBaseUrl =
  process.env.WA_GATEWAY_BASE_URL ?? "http://localhost:8080";
const agentToken = process.env.WA_AGENT_TOKEN ?? "change-me-agent";
const sessionDir = process.env.WA_SESSION_DIR ?? "./.wwebjs_auth";

function main() {
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify(
      {
        service: "local-agent",
        phase: 0,
        status: "scaffold",
        gatewayBaseUrl,
        sessionDir,
        tokenConfigured: Boolean(agentToken),
        next: [
          "Phase 2: wwebjs + LocalAuth (WS-BOT affinity)",
          "POST /v1/agent/heartbeat",
          "POST /v1/agent/inbound",
          "GET /v1/agent/outbound/lease + ack",
        ],
      },
      null,
      2,
    ),
  );
}

main();
