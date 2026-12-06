import fs from "node:fs";
import path from "node:path";
import { generateToken } from "./crypto.js";

export type StoredMediaMeta = {
  id: string;
  type: string;
  filename?: string;
  sizeBytes: number;
  createdAtMs: number;
  expiresAtMs: number;
};

type MediaIndexEntry = StoredMediaMeta & { filePath: string };

const index = new Map<string, MediaIndexEntry>();
let purgeTimer: ReturnType<typeof setInterval> | null = null;

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function safeFilename(name: string | undefined): string | undefined {
  if (!name) {
    return undefined;
  }
  const base = path.basename(name).replace(/[^\w.\-()+ ]+/g, "_");
  return base.slice(0, 180) || undefined;
}

export function startMediaStorePurge(ttlMs: number): void {
  if (purgeTimer) {
    return;
  }
  const interval = Math.min(Math.max(ttlMs / 4, 30_000), 300_000);
  purgeTimer = setInterval(() => {
    purgeExpiredMedia();
  }, interval);
  if (typeof purgeTimer.unref === "function") {
    purgeTimer.unref();
  }
}

export function stopMediaStorePurge(): void {
  if (purgeTimer) {
    clearInterval(purgeTimer);
    purgeTimer = null;
  }
}

export function purgeExpiredMedia(now = Date.now()): number {
  let removed = 0;
  for (const [id, entry] of index) {
    if (entry.expiresAtMs <= now) {
      index.delete(id);
      try {
        fs.unlinkSync(entry.filePath);
      } catch {
        // ignore missing files
      }
      removed += 1;
    }
  }
  return removed;
}

export function storeInboundMedia(input: {
  dataBase64: string;
  type: string;
  filename?: string;
  tmpDir: string;
  ttlMs: number;
}): StoredMediaMeta {
  ensureDir(input.tmpDir);
  const id = generateToken(18);
  const buf = Buffer.from(input.dataBase64, "base64");
  if (buf.length <= 0) {
    throw new Error("empty_media");
  }
  const filePath = path.join(input.tmpDir, id);
  fs.writeFileSync(filePath, buf);
  const now = Date.now();
  const meta: MediaIndexEntry = {
    id,
    type: input.type,
    filename: safeFilename(input.filename),
    sizeBytes: buf.length,
    createdAtMs: now,
    expiresAtMs: now + Math.max(60_000, input.ttlMs),
    filePath,
  };
  index.set(id, meta);
  return {
    id: meta.id,
    type: meta.type,
    filename: meta.filename,
    sizeBytes: meta.sizeBytes,
    createdAtMs: meta.createdAtMs,
    expiresAtMs: meta.expiresAtMs,
  };
}

export function readStoredMedia(
  id: string,
): { meta: StoredMediaMeta; buffer: Buffer } | null {
  const entry = index.get(id);
  if (!entry) {
    return null;
  }
  if (entry.expiresAtMs <= Date.now()) {
    index.delete(id);
    try {
      fs.unlinkSync(entry.filePath);
    } catch {
      // ignore
    }
    return null;
  }
  try {
    const buffer = fs.readFileSync(entry.filePath);
    return {
      meta: {
        id: entry.id,
        type: entry.type,
        filename: entry.filename,
        sizeBytes: entry.sizeBytes,
        createdAtMs: entry.createdAtMs,
        expiresAtMs: entry.expiresAtMs,
      },
      buffer,
    };
  } catch {
    index.delete(id);
    return null;
  }
}

/** Normalize agent `raw.media` → project webhook shape (sizeBytes/type/url|base64). */
export function prepareInboundMediaForWebhook(
  raw: unknown,
  opts: {
    publicBaseUrl?: string | null;
    tmpDir: string;
    ttlMs: number;
  },
): { raw: unknown; sizeBytes: number } {
  if (!raw || typeof raw !== "object") {
    return { raw, sizeBytes: 0 };
  }
  const media = (raw as { media?: unknown }).media;
  if (!media || typeof media !== "object") {
    return { raw, sizeBytes: 0 };
  }

  const m = media as Record<string, unknown>;
  const accepted = m.accepted === true;
  const type =
    (typeof m.type === "string" && m.type) ||
    (typeof m.mimetype === "string" && m.mimetype) ||
    undefined;
  const filename =
    typeof m.filename === "string" ? m.filename : undefined;
  const reason = typeof m.reason === "string" ? m.reason : undefined;
  const dataBase64 =
    typeof m.dataBase64 === "string" ? m.dataBase64 : undefined;
  let sizeBytes =
    typeof m.sizeBytes === "number" && Number.isFinite(m.sizeBytes)
      ? Math.floor(m.sizeBytes)
      : dataBase64
        ? Buffer.byteLength(dataBase64, "base64")
        : 0;

  const out: Record<string, unknown> = {
    accepted,
  };
  if (type) {
    out.type = type;
    out.mimetype = type;
  }
  if (filename) {
    out.filename = filename;
  }
  if (sizeBytes > 0) {
    out.sizeBytes = sizeBytes;
  }
  if (reason) {
    out.reason = reason;
  }

  if (accepted && dataBase64) {
    const base = (opts.publicBaseUrl || "").replace(/\/$/, "");
    if (base) {
      try {
        const stored = storeInboundMedia({
          dataBase64,
          type: type || "application/octet-stream",
          filename,
          tmpDir: opts.tmpDir,
          ttlMs: opts.ttlMs,
        });
        sizeBytes = stored.sizeBytes;
        out.sizeBytes = stored.sizeBytes;
        out.url = `${base}/v1/media/${stored.id}`;
      } catch {
        // Fall back to inline base64 if disk write fails.
        out.dataBase64 = dataBase64;
      }
    } else {
      out.dataBase64 = dataBase64;
    }
  }

  return {
    raw: {
      ...(raw as object),
      media: out,
    },
    sizeBytes: sizeBytes > 0 ? sizeBytes : 0,
  };
}
