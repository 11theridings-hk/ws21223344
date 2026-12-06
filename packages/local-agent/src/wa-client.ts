import path from "node:path";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import wwebjs from "whatsapp-web.js";
import type { Message } from "whatsapp-web.js";
import type { AgentConfig } from "./config.js";
import type { GatewayClient } from "./gateway-client.js";
import { evaluateInboundMedia } from "./media.js";

const { Client, LocalAuth } = wwebjs;

export type WaRuntimeState = {
  ready: boolean;
  sessionStatus: "connected" | "qr" | "disconnected" | "starting";
  qr: string | null;
  qrDataUrl: string | null;
  qrNeeded: boolean;
  me: string | null;
  lastError: string | null;
  lastInboundAt: string | null;
};

export type WhatsAppRuntime = {
  start: () => void;
  getState: () => WaRuntimeState;
  sendText: (to: string, body: string) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
};

function digitsOnly(value: string): string {
  return String(value || "").replace(/\D/g, "");
}

function phoneFromChatId(chatId: string): string {
  const raw = String(chatId || "");
  if (raw.endsWith("@lid")) {
    return "";
  }
  return digitsOnly(raw.split("@")[0] || "");
}

export function createWhatsAppRuntime(
  config: AgentConfig,
  gateway: GatewayClient,
): WhatsAppRuntime {
  const state: WaRuntimeState = {
    ready: false,
    sessionStatus: "starting",
    qr: null,
    qrDataUrl: null,
    qrNeeded: false,
    me: null,
    lastError: null,
    lastInboundAt: null,
  };

  let client: InstanceType<typeof Client> | null = null;
  const recentIds = new Set<string>();
  let lastSendAt = 0;

  function rememberMessageId(id: string): boolean {
    if (!id) {
      return false;
    }
    if (recentIds.has(id)) {
      return true;
    }
    recentIds.add(id);
    if (recentIds.size > 500) {
      const first = recentIds.values().next().value;
      if (first) {
        recentIds.delete(first);
      }
    }
    return false;
  }

  async function resolveSenderPhone(msg: Message): Promise<string> {
    const from = String(msg.from || "");
    const direct = phoneFromChatId(from);
    if (direct && direct.length >= 8) {
      return direct;
    }

    const data = (msg as Message & { _data?: Record<string, unknown> })._data || {};
    for (const key of ["senderPn", "peerRecipientPn", "recipientPn"] as const) {
      const cand = phoneFromChatId(String(data[key] || ""));
      if (cand.length >= 8) {
        return cand;
      }
      const d = digitsOnly(String(data[key] || ""));
      if (d.length >= 8) {
        return d;
      }
    }

    try {
      const contact = await msg.getContact();
      const n = digitsOnly(
        String(contact?.number || contact?.id?.user || ""),
      );
      const serialized = String(contact?.id?._serialized || "");
      if (n.length >= 8 && !serialized.endsWith("@lid")) {
        return n;
      }
    } catch (e) {
      console.warn(
        "[wa] getContact phone resolve failed",
        e instanceof Error ? e.message : e,
      );
    }

    return direct;
  }

  async function waitSendGap(): Promise<void> {
    const elapsed = Date.now() - lastSendAt;
    if (elapsed < config.sendGapMs) {
      await new Promise((r) => setTimeout(r, config.sendGapMs - elapsed));
    }
  }

  async function sendText(toDigitsOrJid: string, body: string) {
    if (!client || !state.ready) {
      return { ok: false, error: "WhatsApp client not ready" };
    }
    const text = body.length > 4000 ? `${body.slice(0, 3990)}…` : body;
    const raw = String(toDigitsOrJid || "").trim();
    const digits = digitsOnly(raw.includes("@") ? raw.split("@")[0]! : raw);

    await waitSendGap();

    const attempts: string[] = [];
    if (raw.includes("@")) {
      attempts.push(raw);
    }
    if (digits) {
      attempts.push(`${digits}@c.us`);
    }

    let lastErr = "send failed";
    for (const chatId of [...new Set(attempts)]) {
      try {
        const msg = await client.sendMessage(chatId, text);
        lastSendAt = Date.now();
        return {
          ok: true,
          messageId: msg?.id?._serialized || String(msg?.id?.id || ""),
        };
      } catch (e) {
        lastErr = e instanceof Error ? e.message : "send failed";
      }
    }

    if (digits && client.getNumberId) {
      try {
        const wid = await client.getNumberId(digits);
        const jid =
          wid?._serialized ||
          (wid?.user ? `${wid.user}@${wid.server || "c.us"}` : "");
        if (jid) {
          const msg = await client.sendMessage(jid, text);
          lastSendAt = Date.now();
          return {
            ok: true,
            messageId: msg?.id?._serialized || String(msg?.id?.id || ""),
          };
        }
      } catch (e) {
        lastErr = e instanceof Error ? e.message : lastErr;
      }
    }

    state.lastError = lastErr;
    return { ok: false, error: lastErr };
  }

  async function handleIncoming(msg: Message): Promise<void> {
    try {
      if (msg.fromMe) {
        return;
      }
      if (msg.isStatus) {
        return;
      }

      const messageId = msg.id?._serialized || String(msg.id?.id || "");
      if (rememberMessageId(messageId)) {
        return;
      }

      const chatId = String(msg.from || "");
      const chatType: "dm" | "group" = chatId.endsWith("@g.us")
        ? "group"
        : "dm";
      const senderPhone = await resolveSenderPhone(msg);
      const text = (msg.body || "").trim() || null;

      let mediaRaw: unknown;
      if (msg.hasMedia) {
        try {
          const media = await msg.downloadMedia();
          const evaluated = evaluateInboundMedia({
            mimetype: media?.mimetype,
            filename: media?.filename,
            dataBase64: media?.data,
            maxBytes: config.mediaMaxBytes,
          });
          mediaRaw = { media: evaluated };
          if (!evaluated.accepted) {
            console.warn(
              "[wa] inbound media rejected",
              evaluated.reason,
              evaluated.mimetype,
              evaluated.sizeBytes,
            );
          }
        } catch (e) {
          mediaRaw = {
            media: {
              accepted: false,
              reason: e instanceof Error ? e.message : "download_failed",
            },
          };
        }
      }

      if (!text && !mediaRaw) {
        return;
      }

      state.lastInboundAt = new Date().toISOString();
      console.log(
        "[wa] inbound",
        chatType,
        senderPhone || "-",
        (text || "").slice(0, 80),
        "chat=",
        chatId,
      );

      await gateway.postInbound({
        eventId: messageId || `evt-${Date.now()}`,
        chatType,
        chatId,
        senderPhone: senderPhone || null,
        text,
        timestamp: state.lastInboundAt,
        raw: {
          messageId,
          hasMedia: Boolean(msg.hasMedia),
          ...(mediaRaw && typeof mediaRaw === "object" ? mediaRaw : {}),
        },
      });
    } catch (e) {
      console.error("[wa] handleIncoming error", e);
      state.lastError = e instanceof Error ? e.message : String(e);
    }
  }

  function start(): void {
    if (config.dryRun) {
      state.sessionStatus = "disconnected";
      state.lastError = "dry_run_mode";
      console.log("[wa] dry-run: skipping wwebjs/Chromium init");
      return;
    }

    client = new Client({
      authStrategy: new LocalAuth({
        dataPath: path.resolve(process.cwd(), config.sessionDir),
        clientId: config.clientId,
      }),
      puppeteer: {
        headless: config.headless,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
        ],
      },
    });

    client.on("qr", (qr: string) => {
      void (async () => {
        state.ready = false;
        state.sessionStatus = "qr";
        state.qrNeeded = true;
        state.qr = qr;
        try {
          state.qrDataUrl = await QRCode.toDataURL(qr, {
            margin: 1,
            width: 280,
          });
        } catch {
          state.qrDataUrl = null;
        }
        console.log("[wa] Scan QR with WhatsApp → Linked devices");
        qrcodeTerminal.generate(qr, { small: true });
      })();
    });

    client.on("authenticated", () => {
      console.log("[wa] authenticated");
      state.qr = null;
      state.qrDataUrl = null;
      state.qrNeeded = false;
    });

    client.on("ready", () => {
      state.ready = true;
      state.sessionStatus = "connected";
      state.qr = null;
      state.qrDataUrl = null;
      state.qrNeeded = false;
      state.lastError = null;
      try {
        const wid = client?.info?.wid?.user;
        state.me = wid ? String(wid) : null;
      } catch {
        state.me = null;
      }
      console.log("[wa] ready", state.me || "");
    });

    client.on("auth_failure", (msg: string) => {
      state.ready = false;
      state.sessionStatus = "disconnected";
      state.lastError = `auth_failure: ${msg}`;
      console.error("[wa] auth_failure", msg);
    });

    client.on("disconnected", (reason: string) => {
      state.ready = false;
      state.sessionStatus = "disconnected";
      state.lastError = `disconnected: ${reason}`;
      console.warn("[wa] disconnected", reason);
    });

    client.on("message", (msg: Message) => {
      void handleIncoming(msg);
    });

    client.initialize().catch((e: unknown) => {
      state.lastError = e instanceof Error ? e.message : String(e);
      state.sessionStatus = "disconnected";
      console.error("[wa] initialize failed", e);
    });
  }

  return {
    start,
    getState: () => ({ ...state }),
    sendText,
  };
}
