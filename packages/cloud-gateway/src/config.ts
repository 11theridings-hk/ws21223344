import { loadPacingConfig, type PacingConfig } from "./pacing.js";

export type AppConfig = {
  port: number;
  databaseUrl: string | undefined;
  queueBackend: "postgres" | "redis";
  adminApiKey: string;
  agentToken: string;
  version: string;
  pacing: PacingConfig;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const queueBackend = env.QUEUE_BACKEND === "redis" ? "redis" : "postgres";

  return {
    port: Number(env.PORT ?? "8080"),
    databaseUrl: env.DATABASE_URL,
    queueBackend,
    adminApiKey: env.ADMIN_API_KEY ?? "change-me-admin",
    agentToken: env.AGENT_TOKEN ?? "change-me-agent",
    version: env.npm_package_version ?? "0.0.0",
    pacing: loadPacingConfig(env),
  };
}
