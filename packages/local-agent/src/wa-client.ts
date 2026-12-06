import fs from "node:fs";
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
  reconnectAttempt: number;
};

export type WhatsAppRuntime = {
  start: () => void;
  stop: () => Promise<void>;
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

function errorText(e: unknown): string {
  if (e instanceof Error) {
    return `${e.message}${e.cause ? ` cause=${String(e.cause)}` : ""}`;
  }
  return String(e);
}

function isBusyLockError(e: unknown): boolean {
  const text = errorText(e).toLowerCase();
  return (
    text.includes("ebusy") ||
    text.includes("resource busy") ||
    text.includes("profile appears to be in use") ||
    text.includes("singletonlock") ||
    text.includes("user data directory is already in use") ||
    text.includes("the browser is already running")
  );
}

/** Puppeteer/wwebjs often keeps heartbeat "connected" while the page frame is dead. */
function isDetachedFrameError(e: unknown): boolean {
  const text = errorText(e).toLowerCase();
  return (
    text.includes("detached frame") ||
    text.includes("target closed") ||
    text.includes("session closed") ||
    text.includes("protocol error") ||
    text.includes("browser has disconnected") ||
    text.includes("execution context was destroyed")
  );
}

function sessionLockHints(sessionDir: string, clientId: string): string[] {
  const resolved = path.resolve(process.cwd(), sessionDir);
  const sessionFolder = path.join(resolved, `session-${clientId}`);
  const lockCandidates = [
    path.join(sessionFolder, "SingletonLock"),
    path.join(sessionFolder, "lockfile"),
    path.join(resolved, "SingletonLock"),
  ];
  const existing = lockCandidates.filter((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
  return [
    "Chrome/Chromium still holds the LocalAuth profile (common after a hard kill).",
    `Session dir: ${resolved}`,
    existing.length
      ? `Lock files still present: ${existing.join(", ")}`
      : "No SingletonLock found yet — wait a few seconds and retry.",
    "Recovery (Windows): .\\scripts\\recover-wa-session.ps1",
    "Or: stop stack → Task Manager end chrome.exe leftover → remove SingletonLock under WA_SESSION_DIR → start again.",
    "Do NOT delete the whole .wwebjs_auth folder unless you intend to re-scan QR.",
  ];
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
    reconnectAttempt: 0,
  };

  let client: InstanceType<typeof Client> | null = null;
  const recentIds = new Set<string>();
  /** WhatsApp multi-device often delivers DMs as @lid — map lid ↔ E.164 digits. */
  const lidToPhone = new Map<string, string>();
  let lastSendAt = 0;
  let intentionalStop = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let bootInFlight = false;

  function rememberLidPhone(lidOrChatId: string, phone: string): void {
    const phoneDigits = digitsOnly(phone);
    if (!phoneDigits || phoneDigits.length < 8) {
      return;
    }
    const raw = String(lidOrChatId || "").trim();
    if (!raw) {
      return;
    }
    lidToPhone.set(raw, phoneDigits);
    const lidDigits = digitsOnly(raw.includes("@") ? raw.split("@")[0]! : raw);
    if (lidDigits.length >= 8) {
      lidToPhone.set(lidDigits, phoneDigits);
      lidToPhone.set(`${lidDigits}@lid`, phoneDigits);
    }
  }

  function phoneFromLid(lidOrChatId: string): string {
    const raw = String(lidOrChatId || "").trim();
    if (!raw) {
      return "";
    }
    const hit = lidToPhone.get(raw);
    if (hit) {
      return hit;
    }
    const lidDigits = digitsOnly(raw.includes("@") ? raw.split("@")[0]! : raw);
    return lidToPhone.get(lidDigits) || lidToPhone.get(`${lidDigits}@lid`) || "";
  }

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
    const mapped = phoneFromLid(from);
    if (mapped) {
      return mapped;
    }

    const direct = phoneFromChatId(from);
    if (direct && direct.length >= 8) {
      return direct;
    }

    const data = (msg as Message & { _data?: Record<string, unknown> })._data || {};
    for (const key of [
      "senderPn",
      "peerRecipientPn",
      "recipientPn",
      "resolvedRecipientPn",
    ] as const) {
      const cand = phoneFromChatId(String(data[key] || ""));
      if (cand.length >= 8) {
        rememberLidPhone(from, cand);
        return cand;
      }
      const d = digitsOnly(String(data[key] || ""));
      if (d.length >= 8 && !String(data[key] || "").includes("@lid")) {
        rememberLidPhone(from, d);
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
        rememberLidPhone(from, n);
        return n;
      }
      const contactMapped = phoneFromLid(serialized);
      if (contactMapped) {
        return contactMapped;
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
    async function afterSend(
      msg: { id?: { _serialized?: string; id?: string }; to?: string; from?: string },
    ) {
      lastSendAt = Date.now();
      const toJid = String(msg?.to || msg?.from || "");
      if (digits && toJid) {
        rememberLidPhone(toJid, digits);
      }
      // Learn chat LID after send (multi-device often rewrites @c.us → @lid).
      if (digits && client) {
        try {
          const chat = await client.getChatById(
            toJid || (digits ? `${digits}@c.us` : ""),
          );
          const serialized = String(
            (chat as { id?: { _serialized?: string } })?.id?._serialized || "",
          );
          if (serialized) {
            rememberLidPhone(serialized, digits);
          }
        } catch {
          // ignore — mapping is best-effort
        }
      }
      return {
        ok: true as const,
        messageId: msg?.id?._serialized || String(msg?.id?.id || ""),
      };
    }

    for (const chatId of [...new Set(attempts)]) {
      try {
        const msg = await client.sendMessage(chatId, text);
        return await afterSend(msg as { id?: { _serialized?: string; id?: string }; to?: string; from?: string });
      } catch (e) {
        lastErr = e instanceof Error ? e.message : "send failed";
        if (isDetachedFrameError(e)) {
          state.lastError = lastErr;
          void (async () => {
            await destroyClientQuietly();
            scheduleReconnect("detached_frame_send");
          })();
          return { ok: false, error: lastErr };
        }
      }
    }

    if (digits && client.getNumberId) {
      try {
        const wid = await client.getNumberId(digits);
        const jid =
          wid?._serialized ||
          (wid?.user ? `${wid.user}@${wid.server || "c.us"}` : "");
        if (jid) {
          rememberLidPhone(jid, digits);
          const msg = await client.sendMessage(jid, text);
          return await afterSend(msg as { id?: { _serialized?: string; id?: string }; to?: string; from?: string });
        }
      } catch (e) {
        lastErr = e instanceof Error ? e.message : lastErr;
        if (isDetachedFrameError(e)) {
          state.lastError = lastErr;
          void (async () => {
            await destroyClientQuietly();
            scheduleReconnect("detached_frame_send");
          })();
          return { ok: false, error: lastErr };
        }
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
      if (isDetachedFrameError(e)) {
        void (async () => {
          await destroyClientQuietly();
          scheduleReconnect("detached_frame_inbound");
        })();
      }
    }
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function scheduleReconnect(reason: string, busy = false): void {
    if (intentionalStop || config.dryRun) {
      return;
    }
    if (reconnectTimer || bootInFlight) {
      return;
    }
    state.ready = false;
    state.sessionStatus = "disconnected";
    state.reconnectAttempt += 1;
    const exp = Math.min(5, Math.max(0, state.reconnectAttempt - 1));
    const base = busy ? 8_000 : 2_000;
    const delay = Math.min(60_000, base * 2 ** exp);
    console.warn(
      `[wa] reconnect scheduled in ${delay}ms (attempt=${state.reconnectAttempt}, reason=${reason})`,
    );
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void bootClient(`reconnect:${reason}`);
    }, delay);
  }

  async function destroyClientQuietly(): Promise<void> {
    const current = client;
    client = null;
    state.ready = false;
    if (!current) {
      return;
    }
    try {
      current.removeAllListeners();
    } catch {
      // ignore
    }
    try {
      await current.destroy();
    } catch (e) {
      console.warn(
        "[wa] destroy warning",
        e instanceof Error ? e.message : e,
      );
    }
  }

  function attachClientHandlers(active: InstanceType<typeof Client>): void {
    active.on("qr", (qr: string) => {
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

    active.on("authenticated", () => {
      console.log("[wa] authenticated");
      state.qr = null;
      state.qrDataUrl = null;
      state.qrNeeded = false;
    });

    active.on("ready", () => {
      state.ready = true;
      state.sessionStatus = "connected";
      state.qr = null;
      state.qrDataUrl = null;
      state.qrNeeded = false;
      state.lastError = null;
      state.reconnectAttempt = 0;
      try {
        const wid = active.info?.wid?.user;
        state.me = wid ? String(wid) : null;
      } catch {
        state.me = null;
      }
      console.log("[wa] ready", state.me || "");
    });

    active.on("auth_failure", (msg: string) => {
      state.ready = false;
      state.sessionStatus = "disconnected";
      state.lastError = `auth_failure: ${msg}`;
      console.error("[wa] auth_failure", msg);
      scheduleReconnect("auth_failure");
    });

    active.on("disconnected", (reason: string) => {
      state.ready = false;
      state.sessionStatus = "disconnected";
      state.lastError = `disconnected: ${reason}`;
      console.warn("[wa] disconnected", reason);
      // LocalAuth session files are kept; destroy then re-init to restore.
      void (async () => {
        await destroyClientQuietly();
        scheduleReconnect(`disconnected:${reason}`);
      })();
    });

    const onMessage = (source: string, msg: Message) => {
      try {
        console.log(
          `[wa] event:${source}`,
          "fromMe=",
          Boolean(msg.fromMe),
          "status=",
          Boolean(msg.isStatus),
          "from=",
          String(msg.from || ""),
          "body=",
          String(msg.body || "").slice(0, 40),
        );
      } catch {
        console.log(`[wa] event:${source} (log failed)`);
      }
      void handleIncoming(msg);
    };

    // `message` = inbound only; also listen to `message_create` in case
    // multi-device / LID sync skips the inbound-only event.
    active.on("message", (msg: Message) => onMessage("message", msg));
    active.on("message_create", (msg: Message) =>
      onMessage("message_create", msg),
    );
  }

  async function bootClient(trigger = "start"): Promise<void> {
    if (intentionalStop || config.dryRun) {
      return;
    }
    if (bootInFlight) {
      return;
    }
    bootInFlight = true;
    clearReconnectTimer();
    state.sessionStatus = "starting";
    console.log(`[wa] boot (${trigger}) sessionDir=${config.sessionDir}`);

    try {
      await destroyClientQuietly();

      const active = new Client({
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
      client = active;
      attachClientHandlers(active);

      await active.initialize();
    } catch (e) {
      const busy = isBusyLockError(e);
      const detail = errorText(e);
      state.ready = false;
      state.sessionStatus = "disconnected";
      state.lastError = busy ? `EBUSY: ${detail}` : detail;
      console.error("[wa] initialize failed", detail);
      if (busy) {
        for (const line of sessionLockHints(config.sessionDir, config.clientId)) {
          console.error("[wa] EBUSY recovery:", line);
        }
      }
      await destroyClientQuietly();
      scheduleReconnect(busy ? "ebusy" : "initialize_failed", busy);
    } finally {
      bootInFlight = false;
    }
  }

  function start(): void {
    intentionalStop = false;
    if (config.dryRun) {
      state.sessionStatus = "disconnected";
      state.lastError = "dry_run_mode";
      console.log("[wa] dry-run: skipping wwebjs/Chromium init");
      return;
    }
    void bootClient("start");
  }

  async function stop(): Promise<void> {
    intentionalStop = true;
    clearReconnectTimer();
    state.ready = false;
    state.sessionStatus = "disconnected";
    await destroyClientQuietly();
    // LocalAuth files under WA_SESSION_DIR are intentionally kept for next start.
    console.log("[wa] stopped (session files kept)");
  }

  return {
    start,
    stop,
    getState: () => ({ ...state }),
    sendText,
  };
}
