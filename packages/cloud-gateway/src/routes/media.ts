import { Router } from "express";
import { readStoredMedia } from "../media-store.js";

/** Public temp media GET (opaque id; TTL-bounded). */
export function createMediaRouter(): Router {
  const router = Router();

  router.get("/v1/media/:id", (req, res) => {
    const id = String(req.params.id || "");
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      res.status(400).json({ ok: false, error: "invalid_media_id" });
      return;
    }
    const stored = readStoredMedia(id);
    if (!stored) {
      res.status(404).json({ ok: false, error: "media_not_found" });
      return;
    }
    res.setHeader("content-type", stored.meta.type || "application/octet-stream");
    res.setHeader("cache-control", "private, max-age=60");
    if (stored.meta.filename) {
      res.setHeader(
        "content-disposition",
        `inline; filename="${stored.meta.filename.replace(/"/g, "")}"`,
      );
    }
    res.setHeader("content-length", String(stored.buffer.length));
    res.status(200).send(stored.buffer);
  });

  return router;
}
