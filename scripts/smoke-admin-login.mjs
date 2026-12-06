/**
 * Local smoke: reproduce Express ETag 304 empty-body + verify fixed admin UI
 * transitions without Postgres.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminRoot = path.resolve(
  __dirname,
  "../packages/cloud-gateway/public/admin",
);

const ADMIN_KEY = "change-me-admin";
const PORT = 18080;

function weakEtag(body) {
  const hash = createHash("sha1").update(body).digest("hex").slice(0, 16);
  return `W/"${body.length.toString(16)}-${hash}"`;
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isAuthed(req) {
  const auth = req.headers.authorization || "";
  if (auth === `Bearer ${ADMIN_KEY}`) return true;
  return parseCookies(req).wa_admin_key === ADMIN_KEY;
}

function sendJson(req, res, status, obj, { etagMode = false } = {}) {
  const body = JSON.stringify(obj);
  if (etagMode) {
    const etag = weakEtag(body);
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304);
      res.end();
      return;
    }
  } else {
    res.setHeader("Cache-Control", "no-store");
  }
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

const etagMode = process.argv.includes("--etag-bug");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/v1/admin/session" && req.method === "POST") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    let apiKey = "";
    try {
      apiKey = JSON.parse(raw).apiKey || "";
    } catch {
      /* ignore */
    }
    if (apiKey !== ADMIN_KEY) {
      sendJson(req, res, 401, { ok: false, error: "unauthorized" });
      return;
    }
    res.setHeader(
      "Set-Cookie",
      `wa_admin_key=${encodeURIComponent(ADMIN_KEY)}; Path=/; HttpOnly; SameSite=Strict`,
    );
    sendJson(req, res, 200, {
      ok: true,
      authenticated: true,
      expiresInSec: 604800,
    });
    return;
  }

  if (url.pathname === "/v1/admin/session" && req.method === "GET") {
    sendJson(
      req,
      res,
      200,
      { ok: true, authenticated: isAuthed(req) },
      { etagMode },
    );
    return;
  }

  if (url.pathname === "/v1/admin/session" && req.method === "DELETE") {
    res.setHeader(
      "Set-Cookie",
      "wa_admin_key=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict",
    );
    sendJson(req, res, 200, { ok: true, authenticated: false });
    return;
  }

  const stubs = {
    "/v1/admin/projects": { ok: true, projects: [] },
    "/v1/admin/routing": { ok: true, snapshots: [], merged: { phones: {}, groups: {} } },
    "/v1/admin/usage": {
      ok: true,
      usage: {
        days: 14,
        from: "2026-01-01",
        to: "2026-01-14",
        totals: { inbound: 0, outbound: 0, inboundBytes: 0, outboundBytes: 0 },
        byProject: [],
        byDay: [],
      },
    },
    "/v1/admin/settings": {
      ok: true,
      settings: {
        service: "cloud-gateway",
        version: "smoke",
        agent: { connected: false, sessionStatus: null, lastHeartbeatAt: null, qrNeeded: false },
        database: { ok: true },
        onRailway: false,
        pacing: {},
        pacingConfig: {},
        pacingNote: "smoke",
        queueDepth: {},
        alerts: { enabled: false, toEmails: [], resendApiKeySet: false },
        env: { PORT: "18080" },
      },
    },
    "/v1/admin/metrics": {
      ok: true,
      metrics: { depth: { queued: 0, leased: 0, dead: 0, sent: 0 }, pacing: {} },
    },
  };

  const stubKey = Object.keys(stubs).find((k) => url.pathname === k || url.pathname.startsWith(k + "?"));
  // usage has query string
  const stubPath = url.pathname;
  if (req.method === "GET" && stubs[stubPath]) {
    if (!isAuthed(req)) {
      sendJson(req, res, 401, { ok: false, error: "unauthorized" });
      return;
    }
    sendJson(req, res, 200, stubs[stubPath], { etagMode });
    return;
  }
  if (req.method === "GET" && stubPath === "/v1/admin/usage") {
    if (!isAuthed(req)) {
      sendJson(req, res, 401, { ok: false, error: "unauthorized" });
      return;
    }
    sendJson(req, res, 200, stubs["/v1/admin/usage"], { etagMode });
    return;
  }

  let filePath = null;
  if (url.pathname === "/admin" || url.pathname === "/admin/") {
    filePath = path.join(adminRoot, "index.html");
  } else if (url.pathname.startsWith("/admin/")) {
    filePath = path.join(adminRoot, url.pathname.slice("/admin/".length));
  }
  if (filePath) {
    if (!filePath.startsWith(adminRoot) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const ext = path.extname(filePath);
    const type =
      ext === ".html"
        ? "text/html"
        : ext === ".js"
          ? "text/javascript"
          : ext === ".css"
            ? "text/css"
            : "application/octet-stream";
    res.writeHead(200, { "content-type": `${type}; charset=utf-8` });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  res.writeHead(404);
  res.end("not found");
});

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
console.log(`[smoke] listening http://127.0.0.1:${PORT}/admin/ etagMode=${etagMode}`);

// --- Node-side regression for api() empty-body behavior ---
async function simulateOldApi(path, cookie, etag) {
  const headers = { cookie, "content-type": "application/json" };
  if (etag) headers["if-none-match"] = etag;
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { headers });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body, etag: res.headers.get("etag") };
}

async function simulateFixedApi(path, cookie) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    headers: { cookie, "content-type": "application/json" },
    cache: "no-store",
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (body == null) throw new Error(`Empty response for ${path} (HTTP ${res.status})`);
  return body;
}

const login = await fetch(`http://127.0.0.1:${PORT}/v1/admin/session`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ apiKey: ADMIN_KEY }),
});
const setCookie = login.headers.getSetCookie?.()?.[0] || login.headers.get("set-cookie");
const cookie = setCookie.split(";")[0];
console.log("[smoke] login", login.status, await login.json());

if (etagMode) {
  const first = await simulateOldApi("/v1/admin/projects", cookie);
  console.log("[smoke] first projects", first.status, Boolean(first.body?.projects));
  const second = await simulateOldApi("/v1/admin/projects", cookie, first.etag);
  console.log("[smoke] second with If-None-Match", second.status, second.body);
  if (second.status !== 304 || second.body != null) {
    console.error("FAIL: expected 304 empty body reproduction");
    process.exit(1);
  }
  // Old UI would then do `projects.projects` and throw → showLogin
  let threw = false;
  try {
    void second.body.projects;
  } catch {
    threw = true;
  }
  console.log("[smoke] old null deref throws:", threw);
} else {
  const session = await simulateFixedApi("/v1/admin/session", cookie);
  const projects = await simulateFixedApi("/v1/admin/projects", cookie);
  console.log("[smoke] fixed api session", session);
  console.log("[smoke] fixed api projects", projects);
  if (!session.authenticated || !Array.isArray(projects.projects)) {
    console.error("FAIL: fixed api path");
    process.exit(1);
  }

  // CSS / HTML guards
  const css = fs.readFileSync(path.join(adminRoot, "styles.css"), "utf8");
  const js = fs.readFileSync(path.join(adminRoot, "app.js"), "utf8");
  const i18n = fs.readFileSync(path.join(adminRoot, "i18n.js"), "utf8");
  const html = fs.readFileSync(path.join(adminRoot, "index.html"), "utf8");
  const checks = [
    ["css hidden !important", /\[hidden\][\s\S]*display:\s*none\s*!important/.test(css)],
    ["js cache no-store", /cache:\s*cache \?\? "no-store"/.test(js)],
    ["js enterConsole", /async function enterConsole/.test(js)],
    ["js empty body guard", /err\.emptyResponse/.test(js) && /Empty response for/.test(i18n)],
    ["i18n locale toggle", /wa_admin_locale/.test(i18n) && html.includes('data-locale="zh-HK"')],
    ["html is-hidden", html.includes('class="login-view is-hidden"')],
  ];
  for (const [name, ok] of checks) {
    console.log(`[smoke] ${name}: ${ok ? "ok" : "FAIL"}`);
    if (!ok) process.exit(1);
  }
}

console.log("[smoke] PASS");
server.close();
