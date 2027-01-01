import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { startAlertWatcher } from "./alerts.js";
import { closePool, getPool } from "./db.js";
import {
  startMediaStorePurge,
  stopMediaStorePurge,
} from "./media-store.js";
import {
  startOutboundMediaStorePurge,
  stopOutboundMediaStorePurge,
} from "./outbound-media-store.js";
import { migrateSchema } from "./migrate.js";
import { initRuntimeSettings } from "./runtime-settings.js";

function redactedDatabaseHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

async function main() {
  const config = loadConfig();

  if (config.queueBackend === "postgres") {
    // eslint-disable-next-line no-console
    console.log(
      `database: host=${redactedDatabaseHost(config.databaseUrl)} railway=${config.onRailway}`,
    );
  }

  const pool = getPool(config.databaseUrl);
  if (!pool) {
    throw new Error("Failed to create Postgres pool from DATABASE_URL");
  }

  try {
    await migrateSchema(pool);
    // eslint-disable-next-line no-console
    console.log("schema migrate: ok");
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "schema migrate failed — check DATABASE_URL is the Railway Postgres reference (not localhost).",
      err,
    );
    process.exit(1);
  }

  await initRuntimeSettings(pool, config.pacing);
  const alertTimer = startAlertWatcher(pool);
  startMediaStorePurge(config.mediaTtlMs);
  startOutboundMediaStorePurge(
    config.outboundMediaTtlMs,
    config.outboundMediaTmpDir,
  );

  const app = createApp(config);
  const host = process.env.HOST?.trim() || "0.0.0.0";

  const server = app.listen(config.port, host, () => {
    // eslint-disable-next-line no-console
    console.log(
      `cloud-gateway listening on ${host}:${config.port} (queue=${config.queueBackend}` +
        `; publicBaseUrl=${config.publicBaseUrl ?? "null→base64-fallback"})`,
    );
  });

  async function shutdown(signal: string) {
    // eslint-disable-next-line no-console
    console.log(`shutting down (${signal})`);
    clearInterval(alertTimer);
    stopMediaStorePurge();
    stopOutboundMediaStorePurge();
    server.close();
    await closePool();
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("fatal", err instanceof Error ? err.message : err);
  process.exit(1);
});
