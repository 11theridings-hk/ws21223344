#!/usr/bin/env node
/**
 * Path-based reverse proxy for two local demo-project instances behind one ngrok.
 *
 * Free ngrok often exposes a single reserved domain. Point that tunnel at PROXY_PORT
 * (default 3090), run demo-a on DEMO_A_PORT (3089) and demo-b on DEMO_B_PORT (3091):
 *
 *   /inbound*  -> demo-a  (keeps existing demo-a5 webhook path)
 *   /b/*       -> demo-b  (strip /b prefix; webhook = https://<ngrok>/b/inbound)
 *
 * Forwards raw bodies + hop-by-hop-safe headers so HMAC verification still works.
 */
import http from "node:http";

const PROXY_PORT = Number(process.env.PROXY_PORT || process.env.PORT || 3090);
const DEMO_A_PORT = Number(process.env.DEMO_A_PORT || 3089);
const DEMO_B_PORT = Number(process.env.DEMO_B_PORT || 3091);
const DEMO_A_HOST = process.env.DEMO_A_HOST || "127.0.0.1";
const DEMO_B_HOST = process.env.DEMO_B_HOST || "127.0.0.1";

function resolveTarget(urlPath) {
  if (urlPath === "/b" || urlPath.startsWith("/b/")) {
    const stripped = urlPath === "/b" ? "/" : urlPath.slice(2);
    return { host: DEMO_B_HOST, port: DEMO_B_PORT, path: stripped || "/" };
  }
  return { host: DEMO_A_HOST, port: DEMO_A_PORT, path: urlPath };
}

const server = http.createServer((req, res) => {
  const urlPath = req.url || "/";
  const target = resolveTarget(urlPath);
  const headers = { ...req.headers, host: `${target.host}:${target.port}` };
  delete headers["content-length"]; // let node recompute if body streams

  const upstream = http.request(
    {
      host: target.host,
      port: target.port,
      path: target.path,
      method: req.method,
      headers,
    },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res);
    },
  );

  upstream.on("error", (err) => {
    res.writeHead(502, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: false,
        error: "upstream_unreachable",
        target: `${target.host}:${target.port}${target.path}`,
        detail: String(err.message || err),
      }),
    );
  });

  req.pipe(upstream);
});

server.listen(PROXY_PORT, "0.0.0.0", () => {
  console.log(
    `[dual-demo-proxy] :${PROXY_PORT}  / -> :${DEMO_A_PORT}  /b -> :${DEMO_B_PORT}`,
  );
});
