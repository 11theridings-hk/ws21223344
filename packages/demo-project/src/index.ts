/**
 * Demo business project (Phase 3) — not SK11.
 * Verifies inbound HMAC, syncs routing to the cloud gateway, replies via POST /v1/messages.
 */
import express from "express";
import { hasRoutingToSync, loadConfig } from "./config.js";
import { ProjectGatewayClient } from "./gateway.js";
import { verifyWebhookSignature } from "./hmac.js";

type InboundEvent = {
  eventId?: string;
  projectId?: string;
  chatType?: "dm" | "group";
  chatId?: string;
  senderPhone?: string | null;
  text?: string | null;
  timestamp?: string;
};

const config = loadConfig();
const gateway = new ProjectGatewayClient(config);

const app = express();
app.disable("x-powered-by");

type RawBodyRequest = express.Request & { rawBody?: string };

app.use(
  express.json({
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

  console.log(
    `[demo ${config.projectId}] inbound`,
    event.chatType,
    event.senderPhone || event.chatId,
    (event.text || "").slice(0, 80),
  );

  let replyQueued: unknown = null;
  if (config.autoReply && event.text && event.chatId) {
    const replyTo =
      event.chatType === "group"
        ? event.chatId
        : event.senderPhone || event.chatId;
    try {
      replyQueued = await gateway.sendMessage({
        to: replyTo,
        text: `[${config.projectId}] got: ${event.text.slice(0, 200)}`,
        idempotencyKey: `reply-${eventId || Date.now()}`,
      });
    } catch (e) {
      console.error(
        `[demo ${config.projectId}] reply failed`,
        e instanceof Error ? e.message : e,
      );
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
