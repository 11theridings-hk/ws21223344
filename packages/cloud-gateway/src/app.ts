import express from "express";
import type { AppConfig } from "./config.js";
import { createHealthRouter } from "./routes/health.js";

export function createApp(config: AppConfig) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.use(createHealthRouter(config));

  app.use((_req, res) => {
    res.status(404).json({ ok: false, error: "not_found" });
  });

  return app;
}
