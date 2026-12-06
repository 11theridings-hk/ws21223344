import { Router } from "express";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { requireProject, type AuthedRequest } from "../auth.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import { requirePool } from "../require-db.js";
import { getRouting, upsertRouting } from "../repos/routing.js";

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

export function createRoutingRouter(config: AppConfig): Router {
  const router = Router();
  const auth = requireProject(config);

  router.get(
    "/v1/routing",
    auth,
    asyncHandler(async (req, res) => {
      const project = (req as AuthedRequest).project!;
      const pool = requirePool(config.databaseUrl);
      const snapshot = await getRouting(pool, project.id);
      res.json({
        ok: true,
        routing: snapshot ?? {
          projectId: project.id,
          version: 0,
          updatedAt: project.created_at.toISOString(),
          allowedPhones: [],
          groups: [],
        },
      });
    }),
  );

  router.put(
    "/v1/routing",
    auth,
    asyncHandler(async (req, res) => {
      const project = (req as AuthedRequest).project!;
      const parsed = PutRoutingSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(400, "invalid_body", "Invalid routing payload", {
          issues: parsed.error.issues,
        });
      }
      const pool = requirePool(config.databaseUrl);
      const routing = await upsertRouting(pool, project.id, parsed.data);
      res.json({ ok: true, routing });
    }),
  );

  return router;
}
