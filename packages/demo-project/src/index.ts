/**
 * Demo business project (Phase 3) — not SK11.
 * Verifies inbound HMAC, syncs routing to the cloud gateway, replies via POST /v1/messages.
 */
import express from "express";
import { hasRoutingToSync, loadConfig } from "./config.js";
import { ProjectGatewayClient } from "./gateway.js";
import { verifyWebhookSignature } from "./hmac.js";

type InboundMedia = {
  accepted?: boolean;
  type?: string;
  mimetype?: string;
  filename?: string;
  sizeBytes?: number;
  url?: string;
  dataBase64?: string;
  reason?: string;
};

type InboundEvent = {
  eventId?: string;
  projectId?: string;
  chatType?: "dm" | "group";
  chatId?: string;
  senderPhone?: string | null;
  text?: string | null;
  timestamp?: string;
  raw?: {
    hasMedia?: boolean;
    media?: InboundMedia;
    [key: string]: unknown;
  };
};

function describeMedia(media: InboundMedia | undefined): string | null {
  if (!media) {
    return null;
  }
  const type = media.type || media.mimetype || "unknown";
  const size =
    typeof media.sizeBytes === "number" ? `${media.sizeBytes}B` : "?B";
  if (media.accepted) {
    const where = media.url
      ? `url=${media.url}`
      : media.dataBase64
        ? `base64=${media.dataBase64.length}chars`
        : "no-payload";
    return `media ok type=${type} size=${size} ${where}`;
  }
  return `media rejected type=${type} size=${size} reason=${media.reason || "unknown"}`;
}

const config = loadConfig();
const gateway = new ProjectGatewayClient(config);

const app = express();
app.disable("x-powered-by");

type RawBodyRequest = express.Request & { rawBody?: string };

app.use(
  express.json({
    // Cloud prefers media URL; base64 fallback can still approach ≤5MB binary.
    limit: process.env.DEMO_JSON_BODY_LIMIT?.trim() || "8mb",
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = buf.toString("utf8");
    },
  }),
);

const recentEvents = new Set<string>();
function rememberEvent(id: string): boolean {
  if (!id) {
    return false;
  }
  if (recentEvents.has(id)) {
    return true;
  }
  recentEvents.add(id);
  if (recentEvents.size > 200) {
    const first = recentEvents.values().next().value;
    if (first) {
      recentEvents.delete(first);
    }
  }
  return false;
}

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "demo-project",
    phase: 3,
    projectId: config.projectId,
    gatewayBaseUrl: config.gatewayBaseUrl,
    allowedPhones: config.allowedPhones,
    groups: config.groups,
    autoReply: config.autoReply,
  });
});

app.post("/sync-routing", async (_req, res) => {
  if (!hasRoutingToSync(config)) {
    res.status(400).json({
      ok: false,
      error:
        "routing_sync_refused_empty: set WA_ALLOWED_PHONES and/or WA_GROUPS before PUT /v1/routing (empty would wipe the whitelist)",
    });
    return;
  }
  try {
    const result = await gateway.putRouting();
    res.json({ ok: true, result });
  } catch (e) {
    res.status(502).json({
      ok: false,
      error: e instanceof Error ? e.message : "sync_failed",
    });
  }
});

app.get("/routing", async (_req, res) => {
  try {
    const result = await gateway.getRouting();
    res.json({ ok: true, result });
  } catch (e) {
    res.status(502).json({
      ok: false,
      error: e instanceof Error ? e.message : "routing_get_failed",
    });
  }
});

app.post("/inbound", async (req, res) => {
  const rawBody = (req as RawBodyRequest).rawBody ?? "";
  const timestamp = String(req.header("x-wa-timestamp") || "");
  const signature = String(req.header("x-wa-signature") || "");

  const verified = verifyWebhookSignature({
    secret: config.inboundWebhookSecret,
    timestamp,
    body: rawBody,
    signature,
  });
  if (!verified.ok) {
    res.status(401).json({ ok: false, error: verified.reason });
    return;
  }

  const event = req.body as InboundEvent;
  if (event.projectId && event.projectId !== config.projectId) {
    // Should not happen if cloud routing is correct; surface loudly for S1.
    console.warn(
      `[demo ${config.projectId}] unexpected projectId on inbound:`,
      event.projectId,
    );
  }

  const eventId = String(event.eventId || "");
  if (rememberEvent(eventId)) {
    res.json({ ok: true, duplicate: true });
    return;
  }

  const media = event.raw?.media;
  const mediaSummary = describeMedia(media);

  console.log(
    `[demo ${config.projectId}] inbound`,
    event.chatType,
    event.senderPhone || event.chatId,
    (event.text || "").slice(0, 80) || "(no text)",
    mediaSummary || "",
  );

  let replyQueued: unknown = null;
  const shouldReply =
    config.autoReply &&
    event.chatId &&
    Boolean(event.text || media);
  if (shouldReply) {
    const replyTo =
      event.chatType === "group"
        ? event.chatId!
        : event.senderPhone || event.chatId!;
    const parts: string[] = [`[${config.projectId}]`];
    if (event.text) {
      parts.push(`got: ${event.text.slice(0, 200)}`);
    }
    if (mediaSummary) {
      parts.push(mediaSummary);
    }
    try {
      replyQueued = await gateway.sendMessage({
        to: replyTo,
        text: parts.join(" ").slice(0, 900),
        idempotencyKey: `reply-${eventId || Date.now()}`,
      });
    } catch (e) {
      console.error(
        `[demo ${config.projectId}] reply failed`,
        e instanceof Error ? e.message : e,
      );
    }

    if (config.imageReply && media?.accepted) {
      const mime = (media.type || media.mimetype || "").toLowerCase();
      const imageMime =
        mime === "image/png"
          ? "image/png"
          : mime === "image/jpeg" || mime === "image/jpg"
            ? "image/jpeg"
            : null;
      if (imageMime) {
        try {
          let bytes: Buffer | null = null;
          if (media.dataBase64) {
            bytes = Buffer.from(media.dataBase64, "base64");
          } else if (media.url) {
            const fetched = await fetch(media.url, {
              signal: AbortSignal.timeout(15_000),
            });
            if (fetched.ok) {
              bytes = Buffer.from(await fetched.arrayBuffer());
            }
          }
          if (bytes && bytes.length > 0) {
            const uploaded = await gateway.uploadOutboundImage({
              bytes,
              mimeType: imageMime,
            });
            const imageQueued = await gateway.sendImage({
              to: replyTo,
              mediaId: uploaded.mediaId,
              caption: `[${config.projectId}] image echo`,
              idempotencyKey: `reply-image-${eventId || Date.now()}`,
            });
            replyQueued = { text: replyQueued, image: imageQueued };
          }
        } catch (e) {
          console.error(
            `[demo ${config.projectId}] image reply failed`,
            e instanceof Error ? e.message : e,
          );
        }
      }
    }
  }

  res.json({
    ok: true,
    projectId: config.projectId,
    received: {
      eventId: event.eventId,
      chatType: event.chatType,
      chatId: event.chatId,
      senderPhone: event.senderPhone,
      text: event.text,
      media: media
        ? {
            accepted: media.accepted,
            type: media.type || media.mimetype,
            sizeBytes: media.sizeBytes,
            url: media.url,
            hasBase64: Boolean(media.dataBase64),
            reason: media.reason,
          }
        : undefined,
    },
    replyQueued,
  });
});

async function main() {
  const syncOnBoot = process.env.DEMO_SYNC_ON_BOOT !== "0";
  if (syncOnBoot && config.projectToken !== "change-me-project") {
    if (!hasRoutingToSync(config)) {
      // Never PUT empty allowedPhones/groups — that wiped cloud whitelist.
      console.log(
        `[demo ${config.projectId}] boot routing sync skipped (WA_ALLOWED_PHONES / WA_GROUPS empty). ` +
          `Set them then POST /sync-routing, or PUT ${config.gatewayBaseUrl}/v1/routing with Bearer project token.`,
      );
    } else {
      try {
        const result = await gateway.putRouting();
        console.log(`[demo ${config.projectId}] routing synced`, result);
      } catch (e) {
        console.warn(
          `[demo ${config.projectId}] routing sync skipped/failed:`,
          e instanceof Error ? e.message : e,
        );
      }
    }
  }

  app.listen(config.port, () => {
    console.log(
      `[demo ${config.projectId}] listening on :${config.port} → ${config.gatewayBaseUrl}`,
    );
  });
}

main().catch((e) => {
  console.error("[demo] fatal", e);
  process.exit(1);
});
