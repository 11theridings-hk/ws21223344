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

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[local-agent] shutting down (${signal})`);
    heartbeat.stop();
    outbound.stop();
    try {
      await wa.stop();
    } catch (e) {
      console.warn(
        "[local-agent] wa.stop warning",
        e instanceof Error ? e.message : e,
      );
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 2000);
    });
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

main().catch((e) => {
  console.error("[local-agent] fatal", e);
  process.exit(1);
});
