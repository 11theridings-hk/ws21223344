export type AgentConfig = {
  gatewayBaseUrl: string;
  agentToken: string;
  sessionDir: string;
  clientId: string;
  headless: boolean;
  statusHost: string;
  statusPort: number;
  pairToken: string;
  heartbeatIntervalMs: number;
  /** How often to refresh WhatsApp group membership for cloud admin discovery. */
  groupsRefreshMs: number;
  leasePollIntervalMs: number;
  leaseLimit: number;
  sendGapMs: number;
  dryRun: boolean;
  mediaMaxBytes: number;
  /** After ready, warm LID map + replay recent/unread DMs (can stress Puppeteer). */
  catchUpEnabled: boolean;
  /** Max wait for Chromium SingletonLock to clear before re-init (ms). */
  reconnectLockWaitMs: number;
};

function required(name: string, fallback?: string): string {
  const v = process.env[name]?.trim() || fallback;
  if (!v) {
    throw new Error(`Missing required env: ${name}`);
  }
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AgentConfig {
  const agentToken = required("WA_AGENT_TOKEN", "change-me-agent");
  return {
    gatewayBaseUrl: required(
      "WA_GATEWAY_BASE_URL",
      "http://localhost:8080",
    ).replace(/\/$/, ""),
    agentToken,
    sessionDir: env.WA_SESSION_DIR?.trim() || "./.wwebjs_auth",
    clientId: env.WA_CLIENT_ID?.trim() || "wa-gateway-local-agent",
    headless: env.HEADLESS !== "false",
    statusHost: env.WA_STATUS_HOST?.trim() || "127.0.0.1",
    statusPort: Number(env.WA_STATUS_PORT || "8787"),
    pairToken: env.WA_PAIR_TOKEN?.trim() || agentToken,
    heartbeatIntervalMs: Math.max(
      5_000,
      Number(env.WA_HEARTBEAT_INTERVAL_MS || "15000"),
    ),
    groupsRefreshMs: Math.max(
      15_000,
      Number(env.WA_GROUPS_REFRESH_MS || "60000"),
    ),
    leasePollIntervalMs: Math.max(
      500,
      Number(env.WA_LEASE_POLL_MS || "2000"),
    ),
    // Cloud enforces global serial (max 1). Keep local poll at 1 — no batch bypass.
    leaseLimit: 1,

    sendGapMs: Math.max(0, Number(env.SEND_GAP_MS || "1500")),
    dryRun: env.WA_DRY_RUN === "1" || env.WA_DRY_RUN === "true",
    mediaMaxBytes: Math.max(
      64_000,
      Number(env.WA_MEDIA_MAX_BYTES || String(5 * 1024 * 1024)),
    ),
    catchUpEnabled: !(
      env.WA_CATCHUP_ENABLED === "0" || env.WA_CATCHUP_ENABLED === "false"
    ),
    reconnectLockWaitMs: Math.max(
      0,
      Number(env.WA_RECONNECT_LOCK_WAIT_MS || "15000"),
    ),
  };
}
