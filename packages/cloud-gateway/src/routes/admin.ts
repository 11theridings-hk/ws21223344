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
  deleteRevokedProject,
  getProjectById,
  insertProject,
  listProjects,
  rotateProjectToken,
  rotateWebhookSecret,
  updateProject,
} from "../repos/projects.js";
import {
  getQueueMetrics,
  requeueDeadJobs,
  resetPacingGate,
} from "../repos/jobs.js";
import {
  getRouting,
  listActiveRouting,
  mergeRoutingForAgent,
  upsertRouting,
} from "../repos/routing.js";
import {
  listStickyBindings,
  stickyMapFromList,
} from "../repos/sticky.js";
import { getUsageSummary } from "../repos/usage.js";
import {
  buildAllStatements,
  buildProjectStatement,
  upsertBillingConfig,
} from "../repos/billing.js";
import {
  renderAllProjectsStatementPdf,
  renderProjectStatementPdf,
  statementFilename,
  type StatementLocale,
} from "../statement-pdf.js";
import { checkDatabase } from "../db.js";
import {
  applyAlertPatch,
  applyPacingPatch,
  getEffectivePacing,
  getPublicAlerts,
  pacingSourceNote,
} from "../runtime-settings.js";
import { evaluateAlerts } from "../alerts.js";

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

  router.delete(
    "/v1/admin/projects/:id",
    admin,
    asyncHandler(async (req, res) => {
      const pool = requirePool(config.databaseUrl);
      const id = String(req.params.id);
      const existing = await getProjectById(pool, id);
      if (!existing) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      if (existing.status !== "revoked") {
        throw new HttpError(
          409,
          "project_not_revoked",
          "Revoke the project before deleting it",
          { status: existing.status },
        );
      }
      const row = await deleteRevokedProject(pool, id);
      if (!row) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      res.json({
        ok: true,
        deleted: publicProject(row),
        note: "Project hard-deleted; routing, sticky bindings, jobs, and usage cascaded.",
      });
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
      const stickyBindings = await listStickyBindings(pool);
      const merged = mergeRoutingForAgent(
        active,
        stickyMapFromList(stickyBindings),
      );
      res.json({
        ok: true,
        snapshots,
        merged,
        stickyBindings,
        note:
          "Group JIDs stay exclusive (409 routing_conflict). Phones may appear on multiple active whitelists; multi-eligible DMs use sticky 轉#CODE until the next switch.",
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

  const BillingPatchSchema = z
    .object({
      enabled: z.boolean().optional(),
      currency: z
        .string()
        .trim()
        .min(1)
        .max(8)
        .regex(/^[A-Za-z]{3,8}$/)
        .optional(),
      monthlyFee: z.number().min(0).max(1_000_000).optional(),
      includedMessages: z.number().int().min(0).max(1_000_000_000).optional(),
      includedBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
      overagePerMessage: z.number().min(0).max(1_000_000).optional(),
      overagePerMb: z.number().min(0).max(1_000_000).optional(),
      meterMessages: z.boolean().optional(),
      meterBytes: z.boolean().optional(),
    })
    .refine((v) => Object.keys(v).length > 0, {
      message: "at least one billing field required",
    });

  function parseYearMonth(raw: unknown): string | undefined {
    if (typeof raw !== "string" || !raw) return undefined;
    if (!/^\d{4}-\d{2}$/.test(raw)) {
      throw new HttpError(
        400,
        "invalid_query",
        "yearMonth must be YYYY-MM",
      );
    }
    return raw;
  }

  function parseStatementLocale(raw: unknown): StatementLocale {
    if (raw === "en") return "en";
    return "zh-HK";
  }

  router.get(
    "/v1/admin/billing",
    admin,
    asyncHandler(async (req, res) => {
      const yearMonth = parseYearMonth(req.query.yearMonth);
      const pool = requirePool(config.databaseUrl);
      const projects = await listProjects(pool);
      const statements = await buildAllStatements(pool, projects, yearMonth);
      res.json({
        ok: true,
        timezone: statements[0]?.period.timezone ?? "Asia/Hong_Kong",
        period: statements[0]?.period ?? null,
        statements,
        note:
          "Estimated cost only (no payment gateway). Period = calendar month Asia/Hong_Kong. Usage from usage_daily.",
      });
    }),
  );

  router.get(
    "/v1/admin/projects/:id/billing",
    admin,
    asyncHandler(async (req, res) => {
      const yearMonth = parseYearMonth(req.query.yearMonth);
      const pool = requirePool(config.databaseUrl);
      const project = await getProjectById(pool, String(req.params.id));
      if (!project) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      const statement = await buildProjectStatement(
        pool,
        { id: project.id, name: project.name },
        yearMonth,
      );
      res.json({
        ok: true,
        statement,
        note:
          "Estimated cost = monthlyFee + message overage + traffic overage when enabled.",
      });
    }),
  );

  router.put(
    "/v1/admin/projects/:id/billing",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = BillingPatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid billing config", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const projectId = String(req.params.id);
      const project = await getProjectById(pool, projectId);
      if (!project) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      const configRow = await upsertBillingConfig(pool, projectId, parsed.data);
      const statement = await buildProjectStatement(pool, {
        id: project.id,
        name: project.name,
      });
      res.json({
        ok: true,
        config: configRow,
        statement,
      });
    }),
  );

  router.get(
    "/v1/admin/projects/:id/billing/statement.pdf",
    admin,
    asyncHandler(async (req, res) => {
      const yearMonth = parseYearMonth(req.query.yearMonth);
      const locale = parseStatementLocale(req.query.locale);
      const pool = requirePool(config.databaseUrl);
      const project = await getProjectById(pool, String(req.params.id));
      if (!project) {
        throw new HttpError(404, "not_found", "Project not found");
      }
      const statement = await buildProjectStatement(
        pool,
        { id: project.id, name: project.name },
        yearMonth,
      );
      const pdf = await renderProjectStatementPdf(statement, locale);
      const filename = statementFilename(
        project.id,
        statement.period.yearMonth,
        locale,
      );
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
      res.send(pdf);
    }),
  );

  router.get(
    "/v1/admin/billing/statement.pdf",
    admin,
    asyncHandler(async (req, res) => {
      const yearMonth = parseYearMonth(req.query.yearMonth);
      const locale = parseStatementLocale(req.query.locale);
      const pool = requirePool(config.databaseUrl);
      const projects = await listProjects(pool);
      const statements = await buildAllStatements(pool, projects, yearMonth);
      const pdf = await renderAllProjectsStatementPdf(statements, locale);
      const ym =
        statements[0]?.period.yearMonth ??
        yearMonth ??
        new Date().toISOString().slice(0, 7);
      const filename = statementFilename("all", ym, locale);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
      res.send(pdf);
    }),
  );

  router.get(
    "/v1/admin/metrics",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const pacing = getEffectivePacing();
      const metrics = await getQueueMetrics(pool, pacing);
      res.json({
        ok: true,
        metrics,
        note: "Outbound pacing is cloud-enforced; local agent only lease→send→ack.",
      });
    }),
  );

  router.post(
    "/v1/admin/pacing/reset-gate",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const gate = await resetPacingGate(pool);
      res.json({
        ok: true,
        gate,
        note: "Global nextEligibleAt set to now; next lease can proceed immediately.",
      });
    }),
  );

  const RequeueDeadSchema = z.object({
    destination: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  });

  router.post(
    "/v1/admin/queue/requeue-dead",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = RequeueDeadSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid requeue payload", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const result = await requeueDeadJobs(pool, parsed.data);
      await resetPacingGate(pool);
      res.json({
        ok: true,
        ...result,
        note: "Dead jobs moved back to queued (attempts=0); pacing gate cleared.",
      });
    }),
  );

  const PacingPatchSchema = z
    .object({
      jitterMinMs: z.number().int().min(0).max(120_000).optional(),
      jitterMaxMs: z.number().int().min(0).max(120_000).optional(),
      minReplyDelayMs: z.number().int().min(0).max(120_000).optional(),
      projectRatePerMinute: z.number().int().min(1).max(1000).optional(),
      globalRatePerHour: z.number().int().min(1).max(100_000).optional(),
      globalRatePerDay: z.number().int().min(1).max(1_000_000).optional(),
      maxAttempts: z.number().int().min(1).max(50).optional(),
      depthSlowdownEvery: z.number().int().min(1).max(10_000).optional(),
      depthSlowdownMs: z.number().int().min(0).max(60_000).optional(),
      depthSlowdownCapMs: z.number().int().min(0).max(120_000).optional(),
    })
    .refine((v) => Object.keys(v).length > 0, {
      message: "at least one pacing field required",
    });

  router.patch(
    "/v1/admin/pacing",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = PacingPatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid pacing patch", {
          issues: parsed.error.issues,
        });
      }
      if (
        parsed.data.jitterMinMs !== undefined &&
        parsed.data.jitterMaxMs !== undefined &&
        parsed.data.jitterMaxMs < parsed.data.jitterMinMs
      ) {
        throw new HttpError(
          400,
          "invalid_body",
          "jitterMaxMs must be >= jitterMinMs",
        );
      }
      const pool = requirePool(config.databaseUrl);
      const pacing = await applyPacingPatch(pool, parsed.data);
      res.json({
        ok: true,
        pacing,
        note: pacingSourceNote(),
      });
    }),
  );

  const AlertPatchSchema = z.object({
    enabled: z.boolean().optional(),
    resendApiKey: z.string().min(1).nullable().optional(),
    fromEmail: z.union([z.string().email(), z.literal("")]).optional(),
    toEmails: z.array(z.string().email()).optional(),
    notifyAgentOffline: z.boolean().optional(),
    notifyQrNeeded: z.boolean().optional(),
    notifyDeadLetter: z.boolean().optional(),
    cooldownMinutes: z.number().int().min(1).max(24 * 60).optional(),
  });

  router.get(
    "/v1/admin/alerts",
    admin,
    asyncHandler(async (_req, res) => {
      res.json({ ok: true, alerts: getPublicAlerts() });
    }),
  );

  router.patch(
    "/v1/admin/alerts",
    admin,
    asyncHandler(async (req, res) => {
      const parsed = AlertPatchSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid alert settings", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const alerts = await applyAlertPatch(pool, parsed.data);
      res.json({
        ok: true,
        alerts,
        note: "Resend API key is stored server-side and never returned in full.",
      });
    }),
  );

  router.post(
    "/v1/admin/alerts/test",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      await evaluateAlerts(pool);
      res.json({
        ok: true,
        message:
          "Alert evaluator ran once (cooldown + config still apply). Check Resend dashboard / inbox.",
      });
    }),
  );

  router.get(
    "/v1/admin/agent/groups",
    admin,
    asyncHandler(async (_req, res) => {
      const agent = getAgentState();
      const connected =
        agent.lastHeartbeatAt !== null &&
        Date.now() - Date.parse(agent.lastHeartbeatAt) < 60_000;
      res.json({
        ok: true,
        connected,
        lastHeartbeatAt: agent.lastHeartbeatAt,
        sessionStatus: agent.sessionStatus,
        groupsUpdatedAt: agent.groupsUpdatedAt,
        groups: agent.knownGroups,
        note:
          "Groups reported by local-agent from WhatsApp membership (@g.us). Invite links are not JIDs; the bot must already be in the group.",
      });
    }),
  );

  router.get(
    "/v1/admin/settings",
    admin,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const pacing = getEffectivePacing();
      const metrics = await getQueueMetrics(pool, pacing);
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
            knownGroups: agent.knownGroups,
            groupsUpdatedAt: agent.groupsUpdatedAt,
          },
          pacing: metrics.pacing,
          pacingConfig: pacing,
          pacingEnvDefaults: config.pacing,
          pacingNote: pacingSourceNote(),
          alerts: getPublicAlerts(),
          queueDepth: metrics.depth,
          env: {
            PORT: config.port,
            QUEUE_BACKEND: config.queueBackend,
            JITTER_MIN_MS: `${pacing.jitterMinMs} (effective)`,
            JITTER_MAX_MS: `${pacing.jitterMaxMs} (effective)`,
            MIN_REPLY_DELAY_MS: `${pacing.minReplyDelayMs} (effective)`,
            PROJECT_RATE_PER_MINUTE: `${pacing.projectRatePerMinute} (effective)`,
            GLOBAL_RATE_PER_HOUR: `${pacing.globalRatePerHour} (effective)`,
            GLOBAL_RATE_PER_DAY: `${pacing.globalRatePerDay} (effective)`,
            MAX_SEND_ATTEMPTS: `${pacing.maxAttempts} (effective)`,
            ADMIN_API_KEY: "(set)",
            AGENT_TOKEN: "(set)",
            DATABASE_URL: "(set, value hidden)",
            OUTBOUND_IMAGE_ENABLED: config.outboundImageEnabled ? "1" : "0",
            OUTBOUND_MEDIA_TTL_SECONDS: String(
              Math.round(config.outboundMediaTtlMs / 1000),
            ),
            MEDIA_LEASE_SECONDS: String(config.mediaLeaseSeconds),
            RESEND_API_KEY: getPublicAlerts().resendApiKeySet
              ? "(set in DB)"
              : "(not set)",
          },
        },
      });
    }),
  );

  return router;
}
