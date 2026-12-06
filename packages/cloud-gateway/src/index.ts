import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { closePool } from "./db.js";

const config = loadConfig();
const app = createApp(config);

const server = app.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(
    `cloud-gateway listening on :${config.port} (queue=${config.queueBackend})`,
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
