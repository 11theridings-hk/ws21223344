import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { requireAdmin } from "../auth.js";
import { generateToken, hashToken } from "../crypto.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import { requirePool } from "../require-db.js";
import {
  getProjectById,
  insertProject,
  listProjects,
  updateProjectStatus,
} from "../repos/projects.js";
import { getQueueMetrics } from "../repos/jobs.js";

const CreateProjectSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i, "invalid project id"),
  name: z.string().min(1),
  inboundWebhookUrl: z.string().url(),
  inboundWebhookSecret: z.string().min(8).optional(),
  token: z.string().min(16).optional(),
  rateLimitPerMinute: z.number().int().positive().optional(),
});

function publicProject(row: {
  id: string;
  name: string;
  inbound_webhook_url: string;
  status: string;
  rate_limit_per_minute: number | null;
  created_at: Date;
  updated_at: Date;
}) {
  return {
    id: row.id,
    name: row.name,
    inboundWebhookUrl: row.inbound_webhook_url,
    status: row.status,
    rateLimitPerMinute: row.rate_limit_per_minute ?? undefined,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function createAdminRouter(config: AppConfig): Router {
  const router = Router();
  const admin = requireAdmin(config);

  router.post(
    "/v1/admin/projects",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = CreateProjectSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid project payload", {
          issues: parsed.error.issues,
        });
      }

      const pool = requirePool(config.databaseUrl);
      const existing = await getProjectById(pool, parsed.data.id);
      if (existing) {
        throw new HttpError(409, "project_exists", "Project id already exists");
      }

      const token = parsed.data.token ?? generateToken();
      const webhookSecret =
        parsed.data.inboundWebhookSecret ?? generateToken(18);

      const row = await insertProject(pool, {
        id: parsed.data.id,
        name: parsed.data.name,
        tokenHash: hashToken(token),
        inboundWebhookUrl: parsed.data.inboundWebhookUrl,
        inboundWebhookSecret: webhookSecret,
        rateLimitPerMinute: parsed.data.rateLimitPerMinute ?? null,
      });

      res.status(201).json({
        ok: true,
        project: publicProject(row),
        token,
        inboundWebhookSecret: webhookSecret,
        warning: "Store token and webhook secret now; token is shown once.",
      });
    }),
  );

  router.get(
    "/v1/admin/projects",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const rows = await listProjects(pool);
      res.json({ ok: true, projects: rows.map(publicProject) });
    }),
  );

  router.patch(
    "/v1/admin/projects/:id",
    admin,
    asyncHandler(async (req, res) => {
      const status = z
        .enum(["active", "paused", "revoked"])
        .safeParse(req.body?.status);
      if (!status.success) {
        throw new HttpError(400, "invalid_body", "status is required");
      }
      const pool = requirePool(config.databaseUrl);
      const row = await updateProjectStatus(
        pool,
        String(req.params.id),
        status.data,
      );
      if (!row) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      res.json({ ok: true, project: publicProject(row) });
    }),
  );

  router.get(
    "/v1/admin/metrics",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const metrics = await getQueueMetrics(pool, config.pacing);
      res.json({
        ok: true,
        metrics,
        note: "Outbound pacing is cloud-enforced; local agent only lease→send→ack.",
      });
    }),
  );

  return router;
}
