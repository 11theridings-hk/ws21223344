import type { IncomingMessage, ServerResponse } from "node:http";

export const ADMIN_COOKIE = "wa_admin_key";

export function parseCookies(
  req: IncomingMessage & { headers: { cookie?: string } },
): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) {
      continue;
    }
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) {
      continue;
    }
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function setCookie(
  res: ServerResponse,
  name: string,
  value: string,
  opts: {
    maxAgeSec?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "Strict" | "Lax" | "None";
    path?: string;
  } = {},
): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${opts.path ?? "/"}`,
    `SameSite=${opts.sameSite ?? "Strict"}`,
  ];
  if (opts.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  if (opts.secure) {
    parts.push("Secure");
  }
  if (typeof opts.maxAgeSec === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAgeSec))}`);
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

export function clearCookie(
  res: ServerResponse,
  name: string,
  opts: { secure?: boolean; path?: string } = {},
): void {
  setCookie(res, name, "", {
    maxAgeSec: 0,
    httpOnly: true,
    secure: opts.secure,
    sameSite: "Strict",
    path: opts.path ?? "/",
  });
}
