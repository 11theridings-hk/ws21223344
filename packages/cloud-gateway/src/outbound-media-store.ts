import fs from "node:fs";
import path from "node:path";
import { generateToken } from "./crypto.js";

export const OUTBOUND_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export type OutboundImageMime = "image/jpeg" | "image/png";

export type StoredOutboundMediaMeta = {
  id: string;
  projectId: string;
  type: OutboundImageMime;
  sizeBytes: number;
  createdAtMs: number;
  expiresAtMs: number;
};

type OutboundIndexEntry = StoredOutboundMediaMeta & {
  filePath: string;
  metaPath: string;
};

const index = new Map<string, OutboundIndexEntry>();
let purgeTimer: ReturnType<typeof setInterval> | null = null;
let storeDir: string | null = null;

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function detectOutboundImageMime(
  buffer: Buffer,
): OutboundImageMime | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  return null;
}

export function normalizeDeclaredImageMime(
  raw: string | undefined,
): OutboundImageMime | "image/jpg" | null {
  const mime = (raw || "").split(";")[0]!.trim().toLowerCase();
  if (mime === "image/jpeg" || mime === "image/jpg" || mime === "image/png") {
    return mime;
  }
  return null;
}

function sidecarPath(dir: string, id: string): string {
  return path.join(dir, `${id}.json`);
}

function dataPath(dir: string, id: string): string {
  return path.join(dir, id);
}

function persistSidecar(entry: OutboundIndexEntry): void {
  const meta: StoredOutboundMediaMeta = {
    id: entry.id,
    projectId: entry.projectId,
    type: entry.type,
    sizeBytes: entry.sizeBytes,
    createdAtMs: entry.createdAtMs,
    expiresAtMs: entry.expiresAtMs,
  };
  fs.writeFileSync(entry.metaPath, `${JSON.stringify(meta)}\n`, "utf8");
}

function loadSidecar(
  dir: string,
  id: string,
): OutboundIndexEntry | null {
  const metaPath = sidecarPath(dir, id);
  const filePath = dataPath(dir, id);
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, "utf8")) as StoredOutboundMediaMeta;
    if (!raw || raw.id !== id || !raw.projectId) {
      return null;
    }
    if (!fs.existsSync(filePath)) {
      return null;
    }
    return { ...raw, filePath, metaPath };
  } catch {
    return null;
  }
}

function unlinkQuiet(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // ignore missing files
  }
}

export function startOutboundMediaStorePurge(ttlMs: number, tmpDir: string): void {
  storeDir = tmpDir;
  ensureDir(tmpDir);
  if (purgeTimer) {
    return;
  }
  const interval = Math.min(Math.max(ttlMs / 4, 30_000), 300_000);
  purgeTimer = setInterval(() => {
    purgeExpiredOutboundMedia();
  }, interval);
  if (typeof purgeTimer.unref === "function") {
    purgeTimer.unref();
  }
}

export function stopOutboundMediaStorePurge(): void {
  if (purgeTimer) {
    clearInterval(purgeTimer);
    purgeTimer = null;
  }
}

export function purgeExpiredOutboundMedia(now = Date.now()): number {
  let removed = 0;
  for (const [id, entry] of index) {
    if (entry.expiresAtMs <= now) {
      index.delete(id);
      unlinkQuiet(entry.filePath);
      unlinkQuiet(entry.metaPath);
      removed += 1;
    }
  }
  if (storeDir) {
    try {
      for (const name of fs.readdirSync(storeDir)) {
        if (!name.endsWith(".json")) {
          continue;
        }
        const id = name.slice(0, -5);
        if (index.has(id)) {
          continue;
        }
        const loaded = loadSidecar(storeDir, id);
        if (!loaded || loaded.expiresAtMs <= now) {
          unlinkQuiet(dataPath(storeDir, id));
          unlinkQuiet(sidecarPath(storeDir, id));
          removed += 1;
        }
      }
    } catch {
      // ignore unreadable dir
    }
  }
  return removed;
}

export function storeOutboundImage(input: {
  projectId: string;
  buffer: Buffer;
  declaredMime?: string;
  tmpDir: string;
  ttlMs: number;
  maxBytes?: number;
}): StoredOutboundMediaMeta {
  const maxBytes = input.maxBytes ?? OUTBOUND_IMAGE_MAX_BYTES;
  if (input.buffer.length <= 0) {
    throw new Error("empty_media");
  }
  if (input.buffer.length > maxBytes) {
    throw new Error("media_too_large");
  }
  const detected = detectOutboundImageMime(input.buffer);
  if (!detected) {
    throw new Error("mime_not_allowed");
  }
  const declared = normalizeDeclaredImageMime(input.declaredMime);
  if (
    declared &&
    declared !== "image/jpg" &&
    declared !== detected
  ) {
    throw new Error("mime_mismatch");
  }
  if (declared === "image/jpg" && detected !== "image/jpeg") {
    throw new Error("mime_mismatch");
  }

  storeDir = input.tmpDir;
  ensureDir(input.tmpDir);
  const id = generateToken(18);
  const filePath = dataPath(input.tmpDir, id);
  const metaPath = sidecarPath(input.tmpDir, id);
  fs.writeFileSync(filePath, input.buffer);
  const now = Date.now();
  const entry: OutboundIndexEntry = {
    id,
    projectId: input.projectId,
    type: detected,
    sizeBytes: input.buffer.length,
    createdAtMs: now,
    expiresAtMs: now + Math.max(60_000, input.ttlMs),
    filePath,
    metaPath,
  };
  persistSidecar(entry);
  index.set(id, entry);
  return {
    id: entry.id,
    projectId: entry.projectId,
    type: entry.type,
    sizeBytes: entry.sizeBytes,
    createdAtMs: entry.createdAtMs,
    expiresAtMs: entry.expiresAtMs,
  };
}

function resolveEntry(id: string, tmpDir?: string): OutboundIndexEntry | null {
  const cached = index.get(id);
  if (cached) {
    return cached;
  }
  const dir = tmpDir || storeDir;
  if (!dir) {
    return null;
  }
  const loaded = loadSidecar(dir, id);
  if (loaded) {
    index.set(id, loaded);
  }
  return loaded;
}

export function readOutboundMedia(
  id: string,
  tmpDir?: string,
): { meta: StoredOutboundMediaMeta; buffer: Buffer } | null {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    return null;
  }
  const entry = resolveEntry(id, tmpDir);
  if (!entry) {
    return null;
  }
  if (entry.expiresAtMs <= Date.now()) {
    index.delete(id);
    unlinkQuiet(entry.filePath);
    unlinkQuiet(entry.metaPath);
    return null;
  }
  try {
    const buffer = fs.readFileSync(entry.filePath);
    return {
      meta: {
        id: entry.id,
        projectId: entry.projectId,
        type: entry.type,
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

export function outboundMediaAvailable(
  id: string,
  projectId: string,
  tmpDir?: string,
): StoredOutboundMediaMeta | null {
  const stored = readOutboundMedia(id, tmpDir);
  if (!stored || stored.meta.projectId !== projectId) {
    return null;
  }
  return stored.meta;
}
