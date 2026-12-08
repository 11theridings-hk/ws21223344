import express from "express";
import type { AgentConfig } from "./config.js";
import type { WhatsAppRuntime } from "./wa-client.js";

function requirePairToken(config: AgentConfig) {
  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    const header = req.header("authorization");
    const bearer = header?.toLowerCase().startsWith("bearer ")
      ? header.slice(7).trim()
      : null;
    const token =
      bearer ||
      String(req.query.token || "") ||
      req.header("x-pair-token") ||
      "";
    if (token !== config.pairToken) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }
    next();
  };
}

/**
 * Local ops HTTP surface (WS-BOT affinity): health / status / pair QR page.
 * Intentionally NO /api/send — outbound only via cloud lease.
 */
export function createStatusServer(config: AgentConfig, wa: WhatsAppRuntime) {
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_req, res) => {
    const s = wa.getState();
    res.json({
      ok: true,
      service: "local-agent",
      ready: s.ready,
      sessionStatus: s.sessionStatus,
      me: s.me,
      lastInboundAt: s.lastInboundAt,
      lastError: s.lastError,
      reconnectAttempt: s.reconnectAttempt,
      dryRun: config.dryRun,
    });
  });

  app.get("/status", requirePairToken(config), (_req, res) => {
    const s = wa.getState();
    res.json({
      ok: true,
      ready: s.ready,
      sessionStatus: s.sessionStatus,
      me: s.me,
      hasQr: Boolean(s.qr),
      qrNeeded: s.qrNeeded,
      qr: s.qr,
      qrDataUrl: s.qrDataUrl,
      lastInboundAt: s.lastInboundAt,
      lastError: s.lastError,
      reconnectAttempt: s.reconnectAttempt,
    });
  });

  /**
   * Local helper: list group JIDs the linked WhatsApp account is already in.
   * Same data is also pushed to cloud on heartbeat for admin UI (no Mac needed).
   */
  app.get("/groups", requirePairToken(config), async (_req, res) => {
    try {
      const groups = await wa.listKnownGroups();
      res.json({
        ok: true,
        count: groups.length,
        groups,
        note:
          "Bot must already be a group member. Invite links alone do not yield a JID.",
      });
    } catch (e) {
      res.status(500).json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  });

  app.get("/pair", (req, res) => {
    const token = String(req.query.token || "");
    if (token !== config.pairToken) {
      res
        .status(401)
        .type("html")
        .send("<h1>Unauthorized</h1><p>Need ?token=WA_PAIR_TOKEN</p>");
      return;
    }
    const s = wa.getState();
    const img = s.qrDataUrl
      ? `<img alt="QR" src="${s.qrDataUrl}" width="280" height="280" />`
      : s.ready
        ? "<p>Already linked. No QR needed.</p>"
        : "<p>Waiting for QR… refresh in a few seconds.</p>";

    res.type("html").send(`<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="15" />
  <title>Local Agent Pairing</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 28rem; margin: 2rem auto; padding: 0 1rem; }
    code { background: #f2f2f2; padding: 0.1rem 0.3rem; }
  </style>
</head>
<body>
  <h1>WhatsApp Local Agent</h1>
  <p>狀態：<strong>${s.ready ? "已連線" : s.sessionStatus}</strong>${s.me ? `（${s.me}）` : ""}</p>
  ${img}
  <p>手機 WhatsApp → 設定 → 已連結的裝置 → 連結裝置，掃描上方 QR。</p>
  <p style="color:#666;font-size:0.9rem">此頁每 15 秒自動刷新。出站僅經雲端 lease，無本機旁路發送。</p>
</body>
</html>`);
  });

  return app;
}
