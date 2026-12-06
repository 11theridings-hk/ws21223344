import { Router } from "express";
import { CreateMessageRequestSchema } from "@wa-gateway/contracts";
import type { AppConfig } from "../config.js";
import { requireProject, type AuthedRequest } from "../auth.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import { requirePool } from "../require-db.js";
import { createOrGetJob, getJobById } from "../repos/jobs.js";
import { getEffectivePacing } from "../runtime-settings.js";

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
