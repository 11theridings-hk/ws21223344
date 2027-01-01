import { Router } from "express";
import { CreateMessageRequestSchema } from "@wa-gateway/contracts";
import type { AppConfig } from "../config.js";
import { requireProject, type AuthedRequest } from "../auth.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import { requirePool } from "../require-db.js";
import { createOrGetJob, getJobById } from "../repos/jobs.js";
import { getEffectivePacing } from "../runtime-settings.js";
import { outboundMediaAvailable } from "../outbound-media-store.js";

export function createMessagesRouter(config: AppConfig): Router {
  const router = Router();
  const auth = requireProject(config);

  router.post(
    "/v1/messages",
    auth,
    asyncHandler(async (req, res) => {
      const project = (req as AuthedRequest).project!;
      const parsed = CreateMessageRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid message payload", {
          issues: parsed.error.issues,
        });
      }

      const pool = requirePool(config.databaseUrl);
      const pacing = getEffectivePacing();

      if (parsed.data.type === "image") {
        if (!config.outboundImageEnabled) {
          throw new HttpError(
            403,
            "outbound_images_disabled",
            "Outbound image send is disabled until the local-agent is upgraded (set OUTBOUND_IMAGE_ENABLED=1)",
          );
        }
        const media = outboundMediaAvailable(
          parsed.data.mediaId,
          project.id,
          config.outboundMediaTmpDir,
        );
        if (!media) {
          throw new HttpError(
            404,
            "media_unavailable",
            "mediaId is missing, expired, or belongs to another project",
          );
        }
        const { job, created } = await createOrGetJob(pool, {
          projectId: project.id,
          idempotencyKey: parsed.data.idempotencyKey,
          to: parsed.data.to,
          type: "image",
          image: {
            mediaId: media.id,
            mimeType: media.type,
            sizeBytes: media.sizeBytes,
            caption: parsed.data.caption,
            contractVersion: 2,
          },
          priority: parsed.data.priority,
          minReplyDelayMs: pacing.minReplyDelayMs,
        });
        res.status(created ? 201 : 200).json({
          ok: true,
          created,
          contractVersion: 2,
          message: job,
        });
        return;
      }

      const { job, created } = await createOrGetJob(pool, {
        projectId: project.id,
        idempotencyKey: parsed.data.idempotencyKey,
        to: parsed.data.to,
        text: parsed.data.text,
        priority: parsed.data.priority,
        minReplyDelayMs: pacing.minReplyDelayMs,
      });

      res.status(created ? 201 : 200).json({ ok: true, created, message: job });
    }),
  );

  router.get(
    "/v1/messages/:id",
    auth,
    asyncHandler(async (req, res) => {
      const project = (req as AuthedRequest).project!;
      const pool = requirePool(config.databaseUrl);
      const job = await getJobById(pool, String(req.params.id));
      if (!job || job.projectId !== project.id) {
        throw new HttpError(404, "not_found", "Message not found");
      }
      res.json({ ok: true, message: job });
    }),
  );

  return router;
}
