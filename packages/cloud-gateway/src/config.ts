import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPacingConfig, type PacingConfig } from "./pacing.js";

export type AppConfig = {
  port: number;
  databaseUrl: string;
  queueBackend: "postgres" | "redis";
  adminApiKey: string;
  agentToken: string;
  version: string;
  pacing: PacingConfig;
  onRailway: boolean;
  /** Absolute public origin for temp media URLs (no trailing slash). */
  publicBaseUrl: string | null;
  mediaTmpDir: string;
  mediaTtlMs: number;
  /** JSON body limit for agent inbound (must fit ≤5MB media as base64). */
  jsonBodyLimit: string;
  /**
   * When false, reject outbound image upload/send and skip leasing image jobs.
   * Keep off until the local-agent that can send MessageMedia is upgraded.
   */
  outboundImageEnabled: boolean;
  outboundMediaTmpDir: string;
  outboundMediaTtlMs: number;
  outboundMediaMaxBytes: number;
  mediaLeaseSeconds: number;
};

function resolvePublicBaseUrl(env: NodeJS.ProcessEnv): string | null {
  const explicit = (env.PUBLIC_BASE_URL || env.GATEWAY_PUBLIC_URL || "").trim();
  if (explicit) {
    return explicit.replace(/\/$/, "");
  }
  const railway =
    (env.RAILWAY_PUBLIC_DOMAIN || env.RAILWAY_STATIC_URL || "").trim();
  if (railway) {
    if (/^https?:\/\//i.test(railway)) {
      return railway.replace(/\/$/, "");
    }
    return `https://${railway.replace(/\/$/, "")}`;
  }
  return null;
}

function isLoopbackDatabaseUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return /localhost|127\.0\.0\.1/.test(url);
  }
}

function isRailwayRuntime(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.RAILWAY_ENVIRONMENT ||
      env.RAILWAY_SERVICE_NAME ||
      env.RAILWAY_PROJECT_ID,
  );
}

/**
 * Resolve Postgres URL. Prefers DATABASE_URL (Railway plugin / compose).
 * Fails fast when QUEUE_BACKEND=postgres and URL is missing or clearly wrong on Railway.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): {
  databaseUrl: string;
  onRailway: boolean;
} {
  const queueBackend = env.QUEUE_BACKEND === "redis" ? "redis" : "postgres";
  const onRailway = isRailwayRuntime(env);
  const raw = (env.DATABASE_URL || "").trim();

  if (queueBackend !== "postgres") {
    return { databaseUrl: raw, onRailway };
  }

  if (!raw) {
    throw new Error(
      [
        "DATABASE_URL is required when QUEUE_BACKEND=postgres.",
        onRailway
          ? "On Railway: open the cloud-gateway service → Variables → Add Variable Reference → select the Postgres service → DATABASE_URL. Also set QUEUE_BACKEND=postgres. Do not paste a localhost URL."
          : "Set DATABASE_URL to your Postgres connection string (see .env.example).",
      ].join(" "),
    );
  }

  if (onRailway && isLoopbackDatabaseUrl(raw)) {
    throw new Error(
      "DATABASE_URL points at localhost/127.0.0.1 but this process is on Railway. " +
        "Remove any hardcoded local DATABASE_URL. On cloud-gateway → Variables → " +
        "Add Variable Reference → Postgres → DATABASE_URL (private URL from the plugin).",
    );
  }

  return { databaseUrl: raw, onRailway };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const queueBackend = env.QUEUE_BACKEND === "redis" ? "redis" : "postgres";
  const { databaseUrl, onRailway } = resolveDatabaseUrl(env);

  const mediaTtlSeconds = Math.max(
    60,
    Number(env.MEDIA_TTL_SECONDS || String(60 * 60)),
  );

  return {
    port: Number(env.PORT ?? "8080"),
    databaseUrl,
    queueBackend,
    adminApiKey: env.ADMIN_API_KEY ?? "change-me-admin",
    agentToken: env.AGENT_TOKEN ?? "change-me-agent",
    version: env.npm_package_version ?? "0.0.0",
    pacing: loadPacingConfig(env),
    onRailway,
    publicBaseUrl: resolvePublicBaseUrl(env),
    mediaTmpDir:
      env.MEDIA_TMP_DIR?.trim() ||
      pathJoinDefaultMediaTmp(),
    mediaTtlMs: mediaTtlSeconds * 1000,
    // 5MB binary ≈ 6.7MB base64 + JSON envelope; keep headroom.
    jsonBodyLimit: env.JSON_BODY_LIMIT?.trim() || "8mb",
    outboundImageEnabled:
      env.OUTBOUND_IMAGE_ENABLED === "1" ||
      env.OUTBOUND_IMAGE_ENABLED === "true",
    outboundMediaTmpDir:
      env.OUTBOUND_MEDIA_TMP_DIR?.trim() ||
      join(tmpdir(), "wa-gateway-outbound-media"),
    outboundMediaTtlMs:
      Math.max(
        60,
        Number(env.OUTBOUND_MEDIA_TTL_SECONDS || String(24 * 60 * 60)),
      ) * 1000,
    outboundMediaMaxBytes: Math.max(
      64_000,
      Number(env.OUTBOUND_MEDIA_MAX_BYTES || String(5 * 1024 * 1024)),
    ),
    mediaLeaseSeconds: Math.min(
      300,
      Math.max(60, Number(env.MEDIA_LEASE_SECONDS || "180") || 180),
    ),
  };
}

function pathJoinDefaultMediaTmp(): string {
  return join(tmpdir(), "wa-gateway-media");
}
