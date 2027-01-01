import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import wwebjs from "whatsapp-web.js";
import type { Message } from "whatsapp-web.js";
import type { AgentConfig } from "./config.js";
import type { GatewayClient } from "./gateway-client.js";
import { evaluateInboundMedia } from "./media.js";

const { Client, LocalAuth, MessageMedia } = wwebjs;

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

export type KnownGroup = {
  jid: string;
  name?: string;
};

export type WhatsAppRuntime = {
  start: () => void;
  stop: () => Promise<void>;
  getState: () => WaRuntimeState;
  sendText: (to: string, body: string) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
  sendImage: (
    to: string,
    image: { mimeType: string; dataBase64: string; caption?: string },
  ) => Promise<{ ok: boolean; error?: string; messageId?: string }>;
  /** Groups the linked account is a member of (from getChats). Empty if not ready. */
  listKnownGroups: () => Promise<KnownGroup[]>;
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
  const lidMapPath = path.resolve(
    process.cwd(),
    config.sessionDir,
    "lid-phone-map.json",
  );
  let lidMapSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSendAt = 0;
  /** Serial outbound queue (SK11-style sendGate) — gap alone is not a mutex. */
  let sendChain: Promise<unknown> = Promise.resolve();
  let intentionalStop = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let bootInFlight = false;

  function loadLidPhoneMap(): void {
    try {
      if (!fs.existsSync(lidMapPath)) {
        return;
      }
      const raw = JSON.parse(fs.readFileSync(lidMapPath, "utf8")) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return;
      }
      let n = 0;
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const phone = digitsOnly(String(v || ""));
        if (!k || phone.length < 8) {
          continue;
        }
        lidToPhone.set(k, phone);
        n += 1;
      }
      if (n > 0) {
        console.log(`[wa] loaded ${n} lid↔phone map entries from disk`);
      }
    } catch (e) {
      console.warn(
        "[wa] lid-phone-map load failed",
        e instanceof Error ? e.message : e,
      );
    }
  }

  function flushLidPhoneMap(): void {
    try {
      fs.mkdirSync(path.dirname(lidMapPath), { recursive: true });
      const obj: Record<string, string> = {};
      for (const [k, v] of lidToPhone.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(lidMapPath, `${JSON.stringify(obj, null, 0)}\n`, "utf8");
    } catch (e) {
      console.warn(
        "[wa] lid-phone-map save failed",
        e instanceof Error ? e.message : e,
      );
    }
  }

  function schedulePersistLidPhoneMap(): void {
    if (lidMapSaveTimer) {
      return;
    }
    lidMapSaveTimer = setTimeout(() => {
      lidMapSaveTimer = null;
      flushLidPhoneMap();
    }, 250);
  }

  function rememberLidPhone(lidOrChatId: string, phone: string): void {
    const phoneDigits = digitsOnly(phone);
    if (!phoneDigits || phoneDigits.length < 8) {
      return;
    }
    const raw = String(lidOrChatId || "").trim();
    if (!raw) {
      return;
    }
    const lidDigits = digitsOnly(raw.includes("@") ? raw.split("@")[0]! : raw);
    // Never map a LID identity onto itself — that poisons inbound as "phone".
    if (raw.endsWith("@lid") && lidDigits && lidDigits === phoneDigits) {
      return;
    }
    let changed = false;
    const setIfNew = (key: string) => {
      if (!key) return;
      if (lidToPhone.get(key) === phoneDigits) return;
      lidToPhone.set(key, phoneDigits);
      changed = true;
    };
    setIfNew(raw);
    if (lidDigits.length >= 8) {
      setIfNew(lidDigits);
      setIfNew(`${lidDigits}@lid`);
    }
    if (changed) {
      schedulePersistLidPhoneMap();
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

  /** Prefer a known @lid chat JID for outbound (avoids "No LID for user" on @c.us). */
  function lidJidForPhone(phone: string): string {
    const digits = digitsOnly(phone);
    if (!digits) {
      return "";
    }
    let bareLid = "";
    for (const [key, mapped] of lidToPhone.entries()) {
      if (mapped !== digits) {
        continue;
      }
      if (key.endsWith("@lid")) {
        return key;
      }
      if (!bareLid && digitsOnly(key) === key && key.length >= 8) {
        bareLid = `${key}@lid`;
      }
    }
    return bareLid;
  }

  loadLidPhoneMap();

  function enqueueSend<T>(fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      await waitSendGap();
      return fn();
    };
    const p = sendChain.then(run, run) as Promise<T>;
    sendChain = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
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
    const fromLid = from.endsWith("@lid");
    const fromLidDigits = fromLid
      ? digitsOnly(from.includes("@") ? from.split("@")[0]! : from)
      : "";
    const mapped = phoneFromLid(from);
    if (mapped) {
      return mapped;
    }

    const direct = phoneFromChatId(from);
    if (direct && direct.length >= 8) {
      return direct;
    }

    const acceptPhone = (candidate: string): string => {
      const phone = digitsOnly(candidate);
      if (phone.length < 8) {
        return "";
      }
      // getContact often returns the LID user id as "number" for @lid chats.
      if (fromLid && fromLidDigits && phone === fromLidDigits) {
        return "";
      }
      return phone;
    };

    const data = (msg as Message & { _data?: Record<string, unknown> })._data || {};
    for (const key of [
      "senderPn",
      "peerRecipientPn",
      "recipientPn",
      "resolvedRecipientPn",
    ] as const) {
      const rawVal = String(data[key] || "");
      if (!rawVal || rawVal.includes("@lid")) {
        continue;
      }
      const cand = acceptPhone(phoneFromChatId(rawVal) || rawVal);
      if (cand) {
        rememberLidPhone(from, cand);
        return cand;
      }
    }

    // SK11 path: store API often knows PN for @lid when contact.number is the LID itself.
    if (fromLid && client && typeof client.getContactLidAndPhone === "function") {
      try {
        const rows = await client.getContactLidAndPhone([from]);
        for (const row of rows || []) {
          const cand = acceptPhone(
            String(
              (row as { pn?: string; phone?: string; pnJid?: string })?.pn ||
                (row as { phone?: string })?.phone ||
                (row as { pnJid?: string })?.pnJid ||
                "",
            ),
          );
          if (cand) {
            rememberLidPhone(from, cand);
            console.log(
              "[wa] resolved phone",
              cand,
              "via getContactLidAndPhone chat=",
              from,
            );
            return cand;
          }
        }
      } catch (e) {
        console.warn(
          "[wa] getContactLidAndPhone failed",
          e instanceof Error ? e.message : e,
        );
      }
    }

    try {
      const contact = await msg.getContact();
      const serialized = String(contact?.id?._serialized || "");
      if (!serialized.endsWith("@lid")) {
        const n = acceptPhone(
          String(contact?.number || contact?.id?.user || ""),
        );
        if (n) {
          rememberLidPhone(from, n);
          return n;
        }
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

    if (fromLid && !mapped) {
      console.warn(
        "[wa] unresolved @lid sender — need prior outbound/map entry",
        from,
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
    return enqueueSend(() => sendPayloadUnlocked(toDigitsOrJid, body));
  }

  async function sendImage(
    toDigitsOrJid: string,
    image: { mimeType: string; dataBase64: string; caption?: string },
  ) {
    return enqueueSend(() => {
      const mime = image.mimeType === "image/png" ? "image/png" : "image/jpeg";
      const media = new MessageMedia(mime, image.dataBase64);
      const caption = (image.caption || "").trim();
      return sendPayloadUnlocked(
        toDigitsOrJid,
        media,
        caption ? { caption } : undefined,
      );
    });
  }

  async function sendPayloadUnlocked(
    toDigitsOrJid: string,
    content: string | InstanceType<typeof MessageMedia>,
    options?: { caption?: string },
  ) {
    if (!client || !state.ready) {
      return { ok: false, error: "WhatsApp client not ready" };
    }
    const payload =
      typeof content === "string" && content.length > 4000
        ? `${content.slice(0, 3990)}…`
        : content;
    const raw = String(toDigitsOrJid || "").trim();
    const digits = digitsOnly(raw.includes("@") ? raw.split("@")[0]! : raw);

    // SK11 order: prefer known @lid / provided JID before bare @c.us (No LID).
    const mappedLid = digits ? lidJidForPhone(digits) : "";
    const attempts: string[] = [];
    if (raw.includes("@")) {
      attempts.push(raw);
    }
    if (mappedLid) {
      attempts.push(mappedLid);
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
        const msg = await client.sendMessage(chatId, payload, options);
        return await afterSend(msg as { id?: { _serialized?: string; id?: string }; to?: string; from?: string });
      } catch (e) {
        lastErr = e instanceof Error ? e.message : "send failed";
        console.warn("[wa] send attempt failed", chatId, lastErr);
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
          const msg = await client.sendMessage(jid, payload, options);
          return await afterSend(msg as { id?: { _serialized?: string; id?: string }; to?: string; from?: string });
        }
      } catch (e) {
        lastErr = e instanceof Error ? e.message : lastErr;
        console.warn("[wa] getNumberId send failed", lastErr);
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

      const ack = await gateway.postInbound({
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
      try {
        const summary =
          ack && typeof ack === "object"
            ? JSON.stringify(ack).slice(0, 240)
            : String(ack);
        console.log("[wa] gateway inbound ack", summary);
      } catch {
        // ignore ack log failures
      }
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
    // EBUSY needs more headroom so Chromium can release SingletonLock (SK11 avoids in-process thrash).
    const base = busy ? 12_000 : 2_000;
    const delay = Math.min(90_000, base * 2 ** exp);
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

  /**
   * After reconnect, WhatsApp may leave unread DMs without emitting `message`.
   * Warm @lid→phone from open chats and replay recent unread/recent inbound.
   */
  async function warmLidMapAndCatchUp(
    active: InstanceType<typeof Client>,
  ): Promise<void> {
    const bootMs = Date.now();
    try {
      const chats = await active.getChats();
      let warmed = 0;
      let replayed = 0;
      const sorted = [...chats].sort(
        (a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0),
      );
      for (const chat of sorted.slice(0, 40)) {
        const id = String(
          (chat as { id?: { _serialized?: string } }).id?._serialized || "",
        );
        if (!id || id.endsWith("@g.us") || id.endsWith("@broadcast")) {
          continue;
        }

        const chatAny = chat as {
          unreadCount?: number;
          getContact?: () => Promise<{
            number?: string;
            id?: { user?: string; _serialized?: string };
          }>;
          fetchMessages?: (o: { limit: number }) => Promise<Message[]>;
        };

        if (id.endsWith("@lid")) {
          try {
            const contact = await chatAny.getContact?.();
            const n = digitsOnly(
              String(contact?.number || contact?.id?.user || ""),
            );
            const serialized = String(contact?.id?._serialized || "");
            const lidDigits = digitsOnly(id.split("@")[0] || "");
            if (
              n.length >= 8 &&
              !serialized.endsWith("@lid") &&
              n !== lidDigits
            ) {
              rememberLidPhone(id, n);
              warmed += 1;
            }
          } catch {
            // best-effort warm
          }
        } else {
          const phone = phoneFromChatId(id);
          if (phone) {
            rememberLidPhone(id, phone);
          }
        }

        const unread = Math.max(0, Number(chatAny.unreadCount || 0));
        const fetchLimit = Math.min(10, Math.max(unread, 3));
        let msgs: Message[] = [];
        try {
          msgs = (await chatAny.fetchMessages?.({ limit: fetchLimit })) || [];
        } catch {
          continue;
        }
        if (!Array.isArray(msgs)) {
          continue;
        }
        for (const msg of msgs) {
          if (msg.fromMe || msg.isStatus) {
            continue;
          }
          const tsMs = Number(msg.timestamp || 0) * 1000;
          const recent =
            unread > 0 || (tsMs > 0 && tsMs >= bootMs - 5 * 60_000);
          if (!recent) {
            continue;
          }
          await handleIncoming(msg);
          replayed += 1;
        }
      }
      console.log(
        `[wa] catch-up done warmed=${warmed} replayed=${replayed} mapSize=${lidToPhone.size}`,
      );
    } catch (e) {
      console.warn(
        "[wa] catch-up failed",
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
      if (config.catchUpEnabled) {
        void warmLidMapAndCatchUp(active);
      } else {
        console.log("[wa] catch-up skipped (WA_CATCHUP_ENABLED=0)");
      }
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

  async function waitForSessionUnlocked(maxMs: number): Promise<boolean> {
    if (maxMs <= 0) {
      return true;
    }
    const resolved = path.resolve(process.cwd(), config.sessionDir);
    const sessionFolder = path.join(resolved, `session-${config.clientId}`);
    const lockPaths = [
      path.join(sessionFolder, "SingletonLock"),
      path.join(sessionFolder, "lockfile"),
      path.join(resolved, "SingletonLock"),
    ];
    const started = Date.now();
    while (Date.now() - started < maxMs) {
      const existing = lockPaths.filter((p) => {
        try {
          return fs.existsSync(p);
        } catch {
          return false;
        }
      });
      if (existing.length === 0) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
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

      const unlocked = await waitForSessionUnlocked(config.reconnectLockWaitMs);
      if (!unlocked) {
        const detail =
          "SingletonLock still present after wait — Chrome may still hold the profile";
        state.ready = false;
        state.sessionStatus = "disconnected";
        state.lastError = `EBUSY: ${detail}`;
        console.error("[wa] initialize deferred", detail);
        for (const line of sessionLockHints(config.sessionDir, config.clientId)) {
          console.error("[wa] EBUSY recovery:", line);
        }
        scheduleReconnect("ebusy_lock_wait", true);
        return;
      }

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
    if (lidMapSaveTimer) {
      clearTimeout(lidMapSaveTimer);
      lidMapSaveTimer = null;
    }
    if (lidToPhone.size > 0) {
      flushLidPhoneMap();
    }
    state.ready = false;
    state.sessionStatus = "disconnected";
    await destroyClientQuietly();
    // LocalAuth files under WA_SESSION_DIR are intentionally kept for next start.
    console.log("[wa] stopped (session files kept)");
  }

  /**
   * Discover group JIDs the bot already belongs to.
   * Invite links alone cannot produce a JID — membership (or invite resolution) is required.
   */
  async function listKnownGroups(): Promise<KnownGroup[]> {
    if (config.dryRun || !client || !state.ready) {
      return [];
    }
    const chats = await client.getChats();
    const out: KnownGroup[] = [];
    for (const chat of chats) {
      const id = String(
        (chat as { id?: { _serialized?: string } }).id?._serialized || "",
      );
      if (!id.endsWith("@g.us")) {
        continue;
      }
      const name = String(
        (chat as { name?: string }).name || "",
      ).trim();
      out.push(name ? { jid: id, name } : { jid: id });
      if (out.length >= 200) {
        break;
      }
    }
    out.sort((a, b) =>
      (a.name || a.jid).localeCompare(b.name || b.jid, "en"),
    );
    return out;
  }

  return {
    start,
    stop,
    getState: () => ({ ...state }),
    sendText,
    sendImage,
    listKnownGroups,
  };
}
