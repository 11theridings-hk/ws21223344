/**
 * Demo business project scaffold (Phase 0).
 * Phase 3 will add inbound webhook + routing sync. Not SK11.
 */
import express from "express";

const port = Number(process.env.DEMO_PORT ?? "3090");
const projectId = process.env.WA_PROJECT_ID ?? "demo-a";
const gatewayBaseUrl =
  process.env.WA_GATEWAY_BASE_URL ?? "http://localhost:8080";

const app = express();
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "demo-project",
    phase: 0,
    projectId,
    gatewayBaseUrl,
  });
});

app.post("/inbound", (_req, res) => {
  res.status(501).json({
    ok: false,
    error: "not_implemented",
    hint: "Phase 3: verify HMAC and handle inbound events",
  });
});

app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`demo-project (${projectId}) listening on :${port}`);
});
