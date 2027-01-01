import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { requireAgent } from "../auth.js";
import { recordHeartbeat } from "../agent-state.js";
import { signWebhookBody } from "../crypto.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import { requirePool } from "../require-db.js";
import { getProjectById } from "../repos/projects.js";
import { ackJob, deadLetterJob, leaseJobs } from "../repos/jobs.js";
import { outboundMediaAvailable } from "../outbound-media-store.js";
import {
  listActiveRouting,
  mergeRoutingForAgent,
  resolveProjectForInbound,
} from "../repos/routing.js";
import {
  listStickyBindings,
  stickyMapFromList,
} from "../repos/sticky.js";
import { bumpUsage } from "../repos/usage.js";
import { prepareInboundMediaForWebhook } from "../media-store.js";
import { getEffectivePacing } from "../runtime-settings.js";
import { notifyAlertEvent } from "../alerts.js";
import { normalizePhone } from "../phone.js";
import {
  enqueueNeedsSwitchPrompt,
  handleProjectSwitchCommand,
  parseProjectSwitchCommand,
} from "../project-switch.js";

const KnownGroupSchema = z.object({
  jid: z
    .string()
    .min(1)
    .max(128)
    .refine((v) => v.endsWith("@g.us"), {
      message: "group jid must end with @g.us",
    }),
  name: z.string().max(256).optional(),
});

const HeartbeatSchema = z.object({
  sessionStatus: z
    .enum(["connected", "qr", "disconnected", "starting"])
    .default("connected"),
  qrNeeded: z.boolean().optional(),
  detail: z.string().optional(),
  /** Optional snapshot of groups the linked WhatsApp account is a member of. */
  groups: z.array(KnownGroupSchema).max(200).optional(),
  groupsUpdatedAt: z.string().datetime().optional(),
});

const InboundSchema = z.object({
  eventId: z.string().min(1),
  chatType: z.enum(["dm", "group"]),
  chatId: z.string().min(1),
  senderPhone: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  timestamp: z.string().datetime().optional(),
  raw: z.unknown().optional(),
});

const AckSchema = z.object({
  result: z.enum(["sent", "failed"]),
  error: z.string().optional(),
});

export function createAgentRouter(config: AppConfig): Router {
  const router = Router();
  const auth = requireAgent(config);

  router.post(
    "/v1/agent/heartbeat",
    auth,
    asyncHandler(async (req, res) => {
      const parsed = HeartbeatSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid heartbeat payload", {
          issues: parsed.error.issues,
        });
      }
      recordHeartbeat({
        sessionStatus: parsed.data.sessionStatus,
        qrNeeded: parsed.data.qrNeeded,
        groups: parsed.data.groups,
        groupsUpdatedAt: parsed.data.groupsUpdatedAt,
      });
      if (
        parsed.data.qrNeeded ||
        parsed.data.sessionStatus === "qr" ||
        parsed.data.sessionStatus === "disconnected"
      ) {
        const pool = requirePool(config.databaseUrl);
        const kind =
          parsed.data.sessionStatus === "disconnected"
            ? "agent_offline"
            : "qr_needed";
        void notifyAlertEvent(
          pool,
          kind,
          `heartbeat sessionStatus=${parsed.data.sessionStatus} qrNeeded=${Boolean(parsed.data.qrNeeded)} detail=${parsed.data.detail ?? ""}`,
        ).catch(() => undefined);
      }
      res.json({
        ok: true,
        received: {
          sessionStatus: parsed.data.sessionStatus,
          qrNeeded: parsed.data.qrNeeded,
          detail: parsed.data.detail,
          groupsCount: parsed.data.groups?.length,
        },
        serverTime: new Date().toISOString(),
      });
    }),
  );

  router.get(
    "/v1/agent/routing",
    auth,
    asyncHandler(async (_req, res) => {
      const pool = requirePool(config.databaseUrl);
      const snapshots = await listActiveRouting(pool);
      const sticky = stickyMapFromList(await listStickyBindings(pool));
      res.json({
        ok: true,
        routing: mergeRoutingForAgent(snapshots, sticky),
      });
    }),
  );

  router.get(
    "/v1/agent/outbound/lease",
    auth,
    asyncHandler(async (req, res) => {
      // Global serial: cloud always leases at most 1 regardless of client hint.
      const requested = Math.min(
        50,
        Math.max(1, Number(req.query.limit ?? "1") || 1),
      );
      const leaseSeconds = Math.min(
        120,
        Math.max(10, Number(req.query.leaseSeconds ?? "45") || 45),
      );
      const pool = requirePool(config.databaseUrl);
      const pacing = getEffectivePacing();
      const { jobs, skippedReason } = await leaseJobs(
        pool,
        pacing,
        leaseSeconds,
        {
          mediaLeaseSeconds: config.mediaLeaseSeconds,
          allowImageJobs: config.outboundImageEnabled,
        },
      );
      const leased = jobs[0];
      if (leased?.type === "image") {
        const mediaId =
          "mediaId" in leased.payload ? leased.payload.mediaId : "";
        const available = outboundMediaAvailable(
          mediaId,
          leased.projectId,
          config.outboundMediaTmpDir,
        );
        if (!available) {
          await deadLetterJob(pool, leased.id, "media_unavailable");
          res.json({
            ok: true,
            jobs: [],
            leaseSeconds: config.mediaLeaseSeconds,
            serial: true,
            maxInFlight: pacing.maxInFlight,
            requestedLimit: requested,
            skippedReason: "media_unavailable",
          });
          return;
        }
      }
      const effectiveLease =
        leased?.type === "image" ? config.mediaLeaseSeconds : leaseSeconds;
      res.json({
        ok: true,
        jobs,
        leaseSeconds: jobs.length ? effectiveLease : leaseSeconds,
        serial: true,
        maxInFlight: pacing.maxInFlight,
        requestedLimit: requested,
        skippedReason: jobs.length ? undefined : skippedReason,
      });
    }),
  );

  router.post(
    "/v1/agent/outbound/:id/ack",
    auth,
    asyncHandler(async (req, res) => {
      const parsed = AckSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid ack payload", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const pacing = getEffectivePacing();
      const job = await ackJob(
        pool,
        String(req.params.id),
        parsed.data,
        pacing,
      );
      if (!job) {
        throw new HttpError(
          404,
          "not_found",
          "Leased job not found or already acked",
        );
      }
      if (parsed.data.result === "sent") {
        try {
          const bytes =
            job.type === "image" && "sizeBytes" in job.payload
              ? Math.max(0, job.payload.sizeBytes) +
                Buffer.byteLength(job.payload.caption || "", "utf8")
              : Buffer.byteLength(
                  "text" in job.payload ? job.payload.text || "" : "",
                  "utf8",
                );
          await bumpUsage(pool, job.projectId, "outbound", {
            bytes,
          });
        } catch {
          // Metering must not fail the ack path.
        }
      } else if (job.status === "dead") {
        void notifyAlertEvent(
          pool,
          "dead_letter",
          `job ${job.id} project=${job.projectId} attempts=${job.attempts} error=${job.error ?? ""}`,
        ).catch(() => undefined);
      }
      res.json({ ok: true, message: job });
    }),
  );

  router.post(
    "/v1/agent/inbound",
    auth,
    asyncHandler(async (req, res) => {
      const parsed = InboundSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid inbound payload", {
          issues: parsed.error.issues,
        });
      }

      const pool = requirePool(config.databaseUrl);

      // Sticky project switch (DM only) — handled in gateway before webhook forward.
      const switchCmd =
        parsed.data.chatType === "dm"
          ? parseProjectSwitchCommand(parsed.data.text)
          : null;
      if (switchCmd) {
        const phone = normalizePhone(
          parsed.data.senderPhone ?? parsed.data.chatId,
        );
        if (!phone) {
          res.json({
            ok: true,
            routed: false,
            reason: "no_matching_route",
          });
          return;
        }
        const switchResult = await handleProjectSwitchCommand(pool, {
          phone,
          command: switchCmd,
          eventId: parsed.data.eventId,
        });
        if (switchResult.action === "ignored") {
          res.json({
            ok: true,
            routed: false,
            reason: "no_matching_route",
          });
          return;
        }
        res.json({
          ok: true,
          routed: false,
          reason: "project_switch",
          switch: switchResult,
        });
        return;
      }

      const decision = await resolveProjectForInbound(pool, parsed.data);
      if (decision.kind === "none") {
        res.json({
          ok: true,
          routed: false,
          reason: "no_matching_route",
        });
        return;
      }
      if (decision.kind === "needs_switch") {
        const phone = normalizePhone(
          parsed.data.senderPhone ?? parsed.data.chatId,
        );
        const prompt = phone
          ? await enqueueNeedsSwitchPrompt(pool, {
              phone,
              eventId: parsed.data.eventId,
              eligible: decision.eligible,
            })
          : undefined;
        res.json({
          ok: true,
          routed: false,
          reason: "needs_project_switch",
          eligibleProjectIds: decision.eligibleProjectIds,
          switchPrompt: prompt
            ? {
                queued: prompt.queued,
                replyText: prompt.replyText,
              }
            : undefined,
        });
        return;
      }

      const projectId = decision.projectId;
      const project = await getProjectById(pool, projectId);
      if (!project || project.status !== "active") {
        res.json({
          ok: true,
          routed: false,
          reason: "project_inactive",
        });
        return;
      }

      const prepared = prepareInboundMediaForWebhook(parsed.data.raw, {
        publicBaseUrl: config.publicBaseUrl,
        tmpDir: config.mediaTmpDir,
        ttlMs: config.mediaTtlMs,
      });

      const event = {
        eventId: parsed.data.eventId,
        projectId,
        chatType: parsed.data.chatType,
        chatId: parsed.data.chatId,
        senderPhone: parsed.data.senderPhone ?? null,
        text: parsed.data.text ?? null,
        timestamp: parsed.data.timestamp ?? new Date().toISOString(),
        raw: prepared.raw,
      };

      const body = JSON.stringify(event);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = signWebhookBody(
        project.inbound_webhook_secret,
        timestamp,
        body,
      );

      let delivered = false;
      let deliveryStatus = 0;
      let deliveryError: string | undefined;
      try {
        const response = await fetch(project.inbound_webhook_url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-wa-timestamp": timestamp,
            "x-wa-signature": signature,
          },
          body,
          signal: AbortSignal.timeout(8_000),
        });
        deliveryStatus = response.status;
        delivered = response.ok;
        if (!response.ok) {
          deliveryError = `webhook_status_${response.status}`;
        }
      } catch (err) {
        deliveryError = err instanceof Error ? err.message : "webhook_failed";
      }

      try {
        await bumpUsage(pool, projectId, "inbound", {
          bytes: prepared.sizeBytes,
        });
      } catch {
        // Metering must not fail inbound routing.
      }

      res.json({
        ok: true,
        routed: true,
        projectId,
        delivered,
        deliveryStatus,
        deliveryError,
        event,
      });
    }),
  );

  return router;
}
