export type DemoConfig = {
  projectId: string;
  projectToken: string;
  gatewayBaseUrl: string;
  inboundWebhookSecret: string;
  port: number;
  allowedPhones: string[];
  groups: Array<{ jid: string; label?: string; enabled?: boolean }>;
  autoReply: boolean;
  /** When true, accepted inbound JPEG/PNG is re-uploaded and sent back as an image. */
  imageReply: boolean;
};

function required(name: string, fallback?: string): string {
  const v = process.env[name]?.trim() || fallback;
  if (!v) {
    throw new Error(`Missing required env: ${name}`);
  }
  return v;
}

function parsePhones(raw: string | undefined): string[] {
  if (!raw?.trim()) {
    return [];
  }
  return raw
    .split(/[,;\s]+/)
    .map((s) => s.replace(/\D/g, ""))
    .filter(Boolean);
}

function parseGroups(raw: string | undefined): DemoConfig["groups"] {
  if (!raw?.trim()) {
    return [];
  }
  // Format: jid|label,jid2|label2
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [jid, label] = part.split("|");
      return {
        jid: (jid || "").trim(),
        label: label?.trim() || undefined,
        enabled: true,
      };
    })
    .filter((g) => g.jid);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): DemoConfig {
  return {
    projectId: required("WA_PROJECT_ID", "demo-a"),
    projectToken: required("WA_PROJECT_TOKEN", "change-me-project"),
    gatewayBaseUrl: required(
      "WA_GATEWAY_BASE_URL",
      "http://localhost:8080",
    ).replace(/\/$/, ""),
    inboundWebhookSecret: required(
      "WA_INBOUND_WEBHOOK_SECRET",
      "change-me-webhook-secret",
    ),
    port: Number(env.DEMO_PORT || "3090"),
    allowedPhones: parsePhones(env.WA_ALLOWED_PHONES),
    groups: parseGroups(env.WA_GROUPS),
    autoReply: env.DEMO_AUTO_REPLY !== "0" && env.DEMO_AUTO_REPLY !== "false",
    imageReply:
      env.DEMO_IMAGE_REPLY === "1" || env.DEMO_IMAGE_REPLY === "true",
  };
}

/** True when env provides phones and/or groups to push — never treat empty as "clear whitelist". */
export function hasRoutingToSync(config: DemoConfig): boolean {
  return config.allowedPhones.length > 0 || config.groups.length > 0;
}
