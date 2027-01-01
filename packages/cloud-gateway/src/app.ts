import express from "express";
import type { AppConfig } from "./config.js";
import { errorHandler } from "./middleware.js";
import { createAdminRouter } from "./routes/admin.js";
import { createAdminUiRouter } from "./routes/admin-ui.js";
import { createAgentRouter } from "./routes/agent.js";
import { createHealthRouter } from "./routes/health.js";
import { createMediaRouter } from "./routes/media.js";
import { createMessagesRouter } from "./routes/messages.js";
import { createOutboundMediaRouter } from "./routes/outbound-media.js";
import { createRoutingRouter } from "./routes/routing.js";

export function createApp(config: AppConfig) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  // Dynamic JSON must not 304 via weak ETags — browsers then get an empty body.
  app.set("etag", false);
  // 8mb default: inbound media ≤5MB travels as base64 on POST /v1/agent/inbound.
  app.use(express.json({ limit: config.jsonBodyLimit }));

  app.use(createAdminUiRouter());
  app.use(createHealthRouter(config));
  app.use(createMediaRouter());
  app.use(createOutboundMediaRouter(config));
  app.use((req, res, next) => {
    if (req.path.startsWith("/v1/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });
  app.use(createAdminRouter(config));
  app.use(createRoutingRouter(config));
  app.use(createMessagesRouter(config));
  app.use(createAgentRouter(config));

  app.use((req, res) => {
    if (req.path.startsWith("/admin")) {
      res.status(404).type("text").send("not found");
      return;
    }
    res.status(404).json({ ok: false, error: "not_found" });
  });

  app.use(errorHandler);

  return app;
}
