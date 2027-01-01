import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "./errors.js";

export const asyncHandler =
  (fn: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({
      ok: false,
      error: err.code,
      message: err.message,
      details: err.details,
    });
    return;
  }

  const tooLarge =
    typeof err === "object" &&
    err !== null &&
    "type" in err &&
    (err as { type?: string }).type === "entity.too.large";
  if (tooLarge) {
    res.status(413).json({
      ok: false,
      error: "media_too_large",
      message: "Image exceeds 5MB limit",
    });
    return;
  }

  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json({ ok: false, error: "internal_error" });
};
