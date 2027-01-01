import express, { Router } from "express";
import type { AppConfig } from "../config.js";
import { requireAgent, requireProject, type AuthedRequest } from "../auth.js";
import { HttpError } from "../errors.js";
import { asyncHandler } from "../middleware.js";
import {
  readOutboundMedia,
  storeOutboundImage,
} from "../outbound-media-store.js";

function requireOutboundImages(config: AppConfig): void {
  if (!config.outboundImageEnabled) {
    throw new HttpError(
      403,
      "outbound_images_disabled",
      "Outbound image send is disabled until the local-agent is upgraded (set OUTBOUND_IMAGE_ENABLED=1)",
    );
  }
}

/** Project upload of JPEG/PNG bytes; agent download with agent token. */
export function createOutboundMediaRouter(config: AppConfig): Router {
  const router = Router();
  const projectAuth = requireProject(config);
  const agentAuth = requireAgent(config);
  const rawImage = express.raw({
    type: [
      "image/jpeg",
      "image/jpg",
      "image/png",
      "application/octet-stream",
    ],
    limit: config.outboundMediaMaxBytes,
  });

  router.post(
    "/v1/outbound-media",
    projectAuth,
    rawImage,
    asyncHandler(async (req, res) => {
      requireOutboundImages(config);
      const project = (req as AuthedRequest).project!;
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length <= 0) {
        throw new HttpError(
          400,
          "invalid_body",
          "Upload JPEG or PNG bytes with Content-Type image/jpeg or image/png",
        );
      }
      try {
        const stored = storeOutboundImage({
          projectId: project.id,
          buffer,
          declaredMime: req.header("content-type") || undefined,
          tmpDir: config.outboundMediaTmpDir,
          ttlMs: config.outboundMediaTtlMs,
          maxBytes: config.outboundMediaMaxBytes,
        });
        res.status(201).json({
          ok: true,
          contractVersion: 2,
          mediaId: stored.id,
          type: stored.type,
          sizeBytes: stored.sizeBytes,
          expiresAt: new Date(stored.expiresAtMs).toISOString(),
        });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "upload_failed";
        if (reason === "media_too_large") {
          throw new HttpError(413, "media_too_large", "Image exceeds 5MB limit");
        }
        if (reason === "mime_not_allowed" || reason === "mime_mismatch") {
          throw new HttpError(
            415,
            reason,
            "Only JPEG and PNG images are accepted",
          );
        }
        if (reason === "empty_media") {
          throw new HttpError(400, "empty_media", "Empty image upload");
        }
        throw err;
      }
    }),
  );

  router.get(
    "/v1/agent/outbound-media/:id",
    agentAuth,
    asyncHandler(async (req, res) => {
      const id = String(req.params.id || "");
      const stored = readOutboundMedia(id, config.outboundMediaTmpDir);
      if (!stored) {
        throw new HttpError(
          404,
          "media_unavailable",
          "Outbound image is missing or expired",
        );
      }
      res.setHeader("content-type", stored.meta.type);
      res.setHeader("cache-control", "no-store");
      res.setHeader("content-length", String(stored.buffer.length));
      res.status(200).send(stored.buffer);
    }),
  );

  return router;
}
