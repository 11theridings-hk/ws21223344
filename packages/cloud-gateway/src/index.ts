import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { closePool, getPool } from "./db.js";
import { migrateSchema } from "./migrate.js";

async function main() {
  const config = loadConfig();
  const pool = getPool(config.databaseUrl);

  if (pool) {
    try {
      await migrateSchema(pool);
      // eslint-disable-next-line no-console
      console.log("schema migrate: ok");
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("schema migrate failed", err);
      process.exit(1);
    }
  } else {
    // eslint-disable-next-line no-console
    console.warn("DATABASE_URL not set — starting without migrate");
  }

  const app = createApp(config);
  const host = process.env.HOST?.trim() || "0.0.0.0";

  const server = app.listen(config.port, host, () => {
    // eslint-disable-next-line no-console
    console.log(
      `cloud-gateway listening on ${host}:${config.port} (queue=${config.queueBackend})`,
    );
  });

  async function shutdown(signal: string) {
    // eslint-disable-next-line no-console
    console.log(`shutting down (${signal})`);
    server.close();
    await closePool();
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("fatal", err);
  process.exit(1);
});
