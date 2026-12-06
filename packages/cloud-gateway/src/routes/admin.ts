import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { readAdminCredential, requireAdmin } from "../auth.js";
import { getAgentState } from "../agent-state.js";
import {
  ADMIN_COOKIE,
  clearCookie,
  setCookie,
} from "../cookies.js";
import { generateToken, hashToken, safeEqual } from "../crypto.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import { requirePool } from "../require-db.js";
import {
  getProjectById,
  insertProject,
  listProjects,
  rotateProjectToken,
  rotateWebhookSecret,
  updateProject,
} from "../repos/projects.js";
import { getQueueMetrics } from "../repos/jobs.js";
import {
  getRouting,
  listActiveRouting,
  mergeRoutingForAgent,
  upsertRouting,
} from "../repos/routing.js";
import { getUsageSummary } from "../repos/usage.js";
import { checkDatabase } from "../db.js";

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

const PatchProjectSchema = z
  .object({
    status: z.enum(["active", "paused", "revoked"]).optional(),
    name: z.string().min(1).optional(),
    inboundWebhookUrl: z.string().url().optional(),
    rateLimitPerMinute: z.number().int().positive().nullable().optional(),
  })
  .refine(
    (v) =>
      v.status !== undefined ||
      v.name !== undefined ||
      v.inboundWebhookUrl !== undefined ||
      v.rateLimitPerMinute !== undefined,
    { message: "at least one field required" },
  );

const PutRoutingSchema = z.object({
  allowedPhones: z.array(z.string().min(1)).default([]),
  groups: z
    .array(
      z.object({
        jid: z.string().min(1),
        label: z.string().optional(),
        enabled: z.boolean().optional(),
      }),
    )
    .default([]),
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

function isSecureRequest(req: { protocol?: string; header: (n: string) => string | undefined }) {
  if (req.protocol === "https") {
    return true;
  }
  const forwarded = req.header("x-forwarded-proto");
  return forwarded?.split(",")[0]?.trim() === "https";
}

export function createAdminRouter(config: AppConfig): Router {
  const router = Router();
  const admin = requireAdmin(config);

  router.post(
    "/v1/admin/session",
    asyncHandler(async (req, res) => {
      const key =
        (typeof req.body?.apiKey === "string" && req.body.apiKey) ||
        (typeof req.body?.adminApiKey === "string" && req.body.adminApiKey) ||
        "";
      if (!key || !safeEqual(key, config.adminApiKey)) {
        throw new HttpError(401, "unauthorized", "Invalid admin credentials");
      }
      setCookie(res, ADMIN_COOKIE, key, {
        httpOnly: true,
        secure: isSecureRequest(req),
        sameSite: "Strict",
        maxAgeSec: 60 * 60 * 24 * 7,
        path: "/",
      });
      res.json({
        ok: true,
        authenticated: true,
        expiresInSec: 60 * 60 * 24 * 7,
      });
    }),
  );

  router.delete(
    "/v1/admin/session",
    asyncHandler(async (req, res) => {
      clearCookie(res, ADMIN_COOKIE, {
        secure: isSecureRequest(req),
        path: "/",
      });
      res.json({ ok: true, authenticated: false });
    }),
  );

  router.get(
    "/v1/admin/session",
    asyncHandler(async (req, res) => {
      const token = readAdminCredential(req);
      const authenticated = Boolean(
        token && safeEqual(token, config.adminApiKey),
      );
      res.json({ ok: true, authenticated });
    }),
  );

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

  router.get(
    "/v1/admin/projects/:id",
    admin,
    asyncHandler(async (req, res) => {
      const pool = requirePool(config.databaseUrl);
      const row = await getProjectById(pool, String(req.params.id));
      if (!row) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      const routing = await getRouting(pool, row.id);
      res.json({
        ok: true,
        project: publicProject(row),
        routing: routing ?? {
          projectId: row.id,
          version: 0,
          updatedAt: row.created_at.toISOString(),
          allowedPhones: [],
          groups: [],
        },
      });
    }),
  );

  router.patch(
    "/v1/admin/projects/:id",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = PatchProjectSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid project patch", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const row = await updateProject(pool, String(req.params.id), parsed.data);
      if (!row) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      res.json({ ok: true, project: publicProject(row) });
    }),
  );

  router.post(
    "/v1/admin/projects/:id/rotate-token",
    admin,
    asyncHandler(async (req, res) => {
      const pool = requirePool(config.databaseUrl);
      const token = generateToken();
      const row = await rotateProjectToken(
        pool,
        String(req.params.id),
        hashToken(token),
      );
      if (!row) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      res.json({
        ok: true,
        project: publicProject(row),
        token,
        warning: "Store the new project token now; it is shown once.",
      });
    }),
  );

  router.post(
    "/v1/admin/projects/:id/rotate-webhook-secret",
    admin,
    asyncHandler(async (req, res) => {
      const pool = requirePool(config.databaseUrl);
      const inboundWebhookSecret = generateToken(18);
      const row = await rotateWebhookSecret(
        pool,
        String(req.params.id),
        inboundWebhookSecret,
      );
      if (!row) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      res.json({
        ok: true,
        project: publicProject(row),
        inboundWebhookSecret,
        warning: "Store the new webhook secret now; it is shown once.",
      });
    }),
  );

  router.get(
    "/v1/admin/routing",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const projects = await listProjects(pool);
      const snapshots = [];
      for (const p of projects) {
        const snap = await getRouting(pool, p.id);
        snapshots.push({
          project: publicProject(p),
          routing: snap ?? {
            projectId: p.id,
            version: 0,
            updatedAt: p.created_at.toISOString(),
            allowedPhones: [],
            groups: [],
          },
        });
      }
      const active = await listActiveRouting(pool);
      const merged = mergeRoutingForAgent(active);
      res.json({
        ok: true,
        snapshots,
        merged,
        note: "Conflicts are rejected on write (409). Merged map only includes active projects.",
      });
    }),
  );

  router.put(
    "/v1/admin/routing/:projectId",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = PutRoutingSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid routing payload", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const projectId = String(req.params.projectId);
      const project = await getProjectById(pool, projectId);
      if (!project) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      const routing = await upsertRouting(pool, projectId, parsed.data);
      res.json({ ok: true, routing });
    }),
  );

  router.get(
    "/v1/admin/usage",
    admin,
    asyncHandler(async (req, res) => {
      const days = Number(req.query.days ?? "14") || 14;
      const pool = requirePool(config.databaseUrl);
      const usage = await getUsageSummary(pool, days);
      res.json({ ok: true, usage });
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

  router.get(
    "/v1/admin/settings",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const metrics = await getQueueMetrics(pool, config.pacing);
      const dbOk = await checkDatabase(config.databaseUrl);
      const agent = getAgentState();
      const connected =
        agent.lastHeartbeatAt !== null &&
        Date.now() - Date.parse(agent.lastHeartbeatAt) < 60_000;

      res.json({
        ok: true,
        settings: {
          service: "cloud-gateway",
          version: config.version,
          queueBackend: config.queueBackend,
          onRailway: config.onRailway,
          database: { ok: dbOk },
          agent: {
            connected,
            lastHeartbeatAt: agent.lastHeartbeatAt,
            sessionStatus: agent.sessionStatus,
            qrNeeded: agent.qrNeeded,
          },
          pacing: metrics.pacing,
          pacingConfig: metrics.config,
          queueDepth: metrics.depth,
          env: {
            PORT: config.port,
            QUEUE_BACKEND: config.queueBackend,
            JITTER_MIN_MS: config.pacing.jitterMinMs,
            JITTER_MAX_MS: config.pacing.jitterMaxMs,
            MIN_REPLY_DELAY_MS: config.pacing.minReplyDelayMs,
            PROJECT_RATE_PER_MINUTE: config.pacing.projectRatePerMinute,
            GLOBAL_RATE_PER_HOUR: config.pacing.globalRatePerHour,
            GLOBAL_RATE_PER_DAY: config.pacing.globalRatePerDay,
            MAX_SEND_ATTEMPTS: config.pacing.maxAttempts,
            ADMIN_API_KEY: "(set)",
            AGENT_TOKEN: "(set)",
            DATABASE_URL: "(set, value hidden)",
          },
        },
      });
    }),
  );

  return router;
}
