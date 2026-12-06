#!/usr/bin/env node
/**
 * Admin seed helper — creates demo-a / demo-b style projects for local MVP curls.
 *
 * Usage:
 *   DATABASE_URL=... ADMIN_API_KEY=... npm run seed -w @wa-gateway/cloud-gateway
 *   # or against a running gateway:
 *   GATEWAY_URL=http://localhost:8080 ADMIN_API_KEY=... npm run seed -w @wa-gateway/cloud-gateway
 */
import { generateToken, hashToken } from "../crypto.js";
import { getPool, closePool } from "../db.js";
import { getProjectById, insertProject } from "../repos/projects.js";

type SeedSpec = {
  id: string;
  name: string;
  inboundWebhookUrl: string;
};

const defaults: SeedSpec[] = [
  {
    id: "demo-a",
    name: "Demo Project A",
    inboundWebhookUrl: "http://127.0.0.1:3091/inbound",
  },
  {
    id: "demo-b",
    name: "Demo Project B",
    inboundWebhookUrl: "http://127.0.0.1:3092/inbound",
  },
];

async function seedViaHttp(gatewayUrl: string, adminKey: string) {
  const created: Array<{ id: string; token: string; inboundWebhookSecret: string }> =
    [];
  for (const spec of defaults) {
    const response = await fetch(`${gatewayUrl}/v1/admin/projects`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminKey}`,
      },
      body: JSON.stringify(spec),
    });
    const json = (await response.json()) as {
      ok?: boolean;
      error?: string;
      token?: string;
      inboundWebhookSecret?: string;
      project?: { id: string };
    };
    if (response.status === 409) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ skipped: spec.id, reason: "exists" }));
      continue;
    }
    if (!response.ok || !json.token || !json.inboundWebhookSecret) {
      throw new Error(
        `Failed to create ${spec.id}: ${response.status} ${JSON.stringify(json)}`,
      );
    }
    created.push({
      id: spec.id,
      token: json.token,
      inboundWebhookSecret: json.inboundWebhookSecret,
    });
  }
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ ok: true, mode: "http", created }, null, 2));
}

async function seedViaDb(databaseUrl: string) {
  const pool = getPool(databaseUrl);
  if (!pool) {
    throw new Error("DATABASE_URL required for direct DB seed");
  }
  const created: Array<{ id: string; token: string; inboundWebhookSecret: string }> =
    [];
  for (const spec of defaults) {
    const existing = await getProjectById(pool, spec.id);
    if (existing) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ skipped: spec.id, reason: "exists" }));
      continue;
    }
    const token = generateToken();
    const inboundWebhookSecret = generateToken(18);
    await insertProject(pool, {
      id: spec.id,
      name: spec.name,
      tokenHash: hashToken(token),
      inboundWebhookUrl: spec.inboundWebhookUrl,
      inboundWebhookSecret,
    });
    created.push({ id: spec.id, token, inboundWebhookSecret });
  }
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ ok: true, mode: "db", created }, null, 2));
  await closePool();
}

async function main() {
  const gatewayUrl = process.env.GATEWAY_URL;
  const adminKey = process.env.ADMIN_API_KEY ?? "change-me-admin";
  if (gatewayUrl) {
    await seedViaHttp(gatewayUrl.replace(/\/$/, ""), adminKey);
    return;
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("Set GATEWAY_URL or DATABASE_URL");
  }
  await seedViaDb(databaseUrl);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
