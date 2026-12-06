import { createHmac, timingSafeEqual } from "node:crypto";

export function signWebhookBody(
  secret: string,
  timestamp: string,
  body: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`, "utf8")
    .digest("hex");
}

export function verifyWebhookSignature(input: {
  secret: string;
  timestamp: string;
  body: string;
  signature: string;
  maxSkewSeconds?: number;
}): { ok: true } | { ok: false; reason: string } {
  const maxSkew = input.maxSkewSeconds ?? 300;
  const ts = Number(input.timestamp);
  if (!Number.isFinite(ts)) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const skew = Math.abs(Math.floor(Date.now() / 1000) - ts);
  if (skew > maxSkew) {
    return { ok: false, reason: "timestamp_skew" };
  }

  const expected = signWebhookBody(input.secret, input.timestamp, input.body);
  const left = Buffer.from(expected);
  const right = Buffer.from(input.signature || "");
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return { ok: false, reason: "bad_signature" };
  }
  return { ok: true };
}
