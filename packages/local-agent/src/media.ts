/** Inbound media MIME whitelist (plan §8B). */
export const ALLOWED_INBOUND_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export type MediaStub = {
  accepted: boolean;
  /** MIME type (plan: sizeBytes/type/url|base64). */
  type?: string;
  /** Alias of type for older consumers. */
  mimetype?: string;
  filename?: string;
  sizeBytes?: number;
  dataBase64?: string;
  reason?: string;
};

export function evaluateInboundMedia(input: {
  mimetype?: string | null;
  filename?: string | null;
  dataBase64?: string | null;
  maxBytes: number;
}): MediaStub {
  const mimetype = (input.mimetype || "").toLowerCase().trim();
  if (!mimetype) {
    return { accepted: false, reason: "missing_mimetype" };
  }
  if (!ALLOWED_INBOUND_MIME.has(mimetype)) {
    return {
      accepted: false,
      type: mimetype,
      mimetype,
      filename: input.filename ?? undefined,
      reason: "mime_not_allowed",
    };
  }

  const dataBase64 = input.dataBase64 || "";
  const sizeBytes = Buffer.byteLength(dataBase64, "base64");
  if (sizeBytes <= 0) {
    return {
      accepted: false,
      type: mimetype === "image/jpg" ? "image/jpeg" : mimetype,
      mimetype: mimetype === "image/jpg" ? "image/jpeg" : mimetype,
      filename: input.filename ?? undefined,
      sizeBytes,
      reason: "empty_media",
    };
  }
  if (sizeBytes > input.maxBytes) {
    return {
      accepted: false,
      type: mimetype === "image/jpg" ? "image/jpeg" : mimetype,
      mimetype: mimetype === "image/jpg" ? "image/jpeg" : mimetype,
      filename: input.filename ?? undefined,
      sizeBytes,
      reason: "media_too_large",
    };
  }

  const type = mimetype === "image/jpg" ? "image/jpeg" : mimetype;
  return {
    accepted: true,
    type,
    mimetype: type,
    filename: input.filename ?? undefined,
    sizeBytes,
    dataBase64,
  };
}
