import { loadDotEnv } from "./load-dotenv.js";
import { loadConfig } from "./config.js";
import { GatewayClient } from "./gateway-client.js";
import { createWhatsAppRuntime } from "./wa-client.js";
import { startHeartbeatLoop, startOutboundLoop } from "./outbound-loop.js";
import { createStatusServer } from "./status-server.js";

loadDotEnv();

async function main() {
  const config = loadConfig();
  const gateway = new GatewayClient(config);
  const wa = createWhatsAppRuntime(config, gateway);
  const app = createStatusServer(config, wa);

  const server = app.listen(config.statusPort, config.statusHost, () => {
    console.log(
      `[local-agent] status http://${config.statusHost}:${config.statusPort}`,
    );
    console.log(
      `[local-agent] pair page: /pair?token=***  health: /health`,
    );
    console.log(
      `[local-agent] gateway=${config.gatewayBaseUrl} sessionDir=${config.sessionDir} dryRun=${config.dryRun}`,
    );
  });

  const heartbeat = startHeartbeatLoop(config, gateway, wa);
  const outbound = startOutboundLoop(config, gateway, wa);
  wa.start();

  const shutdown = (signal: string) => {
    console.log(`[local-agent] shutting down (${signal})`);
    heartbeat.stop();
    outbound.stop();
    server.close();
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((e) => {
  console.error("[local-agent] fatal", e);
  process.exit(1);
});
