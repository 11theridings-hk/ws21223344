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
};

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

  return {
    port: Number(env.PORT ?? "8080"),
    databaseUrl,
    queueBackend,
    adminApiKey: env.ADMIN_API_KEY ?? "change-me-admin",
    agentToken: env.AGENT_TOKEN ?? "change-me-agent",
    version: env.npm_package_version ?? "0.0.0",
    pacing: loadPacingConfig(env),
    onRailway,
  };
}
