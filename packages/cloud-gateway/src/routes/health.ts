import { Router } from "express";
import type { HealthResponse } from "@wa-gateway/contracts";
import { HealthResponseSchema } from "@wa-gateway/contracts";
import type { AppConfig } from "../config.js";
import { checkDatabase } from "../db.js";
import { getAgentState } from "../agent-state.js";

const HEARTBEAT_STALE_MS = 60_000;

export function createHealthRouter(config: AppConfig): Router {
  const router = Router();

  router.get("/v1/health", async (_req, res) => {
    const dbOk = await checkDatabase(config.databaseUrl);
    const agent = getAgentState();
    const connected =
      agent.lastHeartbeatAt !== null &&
      Date.now() - Date.parse(agent.lastHeartbeatAt) < HEARTBEAT_STALE_MS;

    const body: HealthResponse = {
      ok: true,
      service: "cloud-gateway",
      version: config.version,
      queueBackend: config.queueBackend,
      gateway: {
        status: dbOk ? "up" : "degraded",
      },
      agent: {
        connected,
        lastHeartbeatAt: agent.lastHeartbeatAt,
      },
      database: {
        ok: dbOk,
      },
      time: new Date().toISOString(),
    };

    const parsed = HealthResponseSchema.safeParse(body);
    if (!parsed.success) {
      res.status(500).json({ ok: false, error: "health_schema_mismatch" });
      return;
    }

    res.status(200).json(parsed.data);
  });

  return router;
}
