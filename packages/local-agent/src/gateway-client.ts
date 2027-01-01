import type { AgentConfig } from "./config.js";

export type HeartbeatPayload = {
  sessionStatus: "connected" | "qr" | "disconnected" | "starting";
  qrNeeded?: boolean;
  detail?: string;
  groups?: Array<{ jid: string; name?: string }>;
  groupsUpdatedAt?: string;
};

export type InboundPayload = {
  eventId: string;
  chatType: "dm" | "group";
  chatId: string;
  senderPhone?: string | null;
  text?: string | null;
  timestamp?: string;
  raw?: unknown;
};

export type LeasedJob = {
  id: string;
  projectId: string;
  to: string;
  type: string;
  payload: {
    text?: string;
    mediaId?: string;
    mimeType?: string;
    sizeBytes?: number;
    caption?: string;
  };
};

export class GatewayClient {
  constructor(private readonly config: AgentConfig) {}

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.config.agentToken}`,
      "content-type": "application/json",
    };
  }

  async heartbeat(body: HeartbeatPayload): Promise<void> {
    const res = await fetch(`${this.config.gatewayBaseUrl}/v1/agent/heartbeat`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`heartbeat_failed_${res.status}`);
    }
  }

  async postInbound(body: InboundPayload): Promise<unknown> {
    const res = await fetch(`${this.config.gatewayBaseUrl}/v1/agent/inbound`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`inbound_failed_${res.status}:${text.slice(0, 200)}`);
    }
    return res.json();
  }

  async leaseOutbound(limit: number): Promise<LeasedJob[]> {
    const url = new URL(
      `${this.config.gatewayBaseUrl}/v1/agent/outbound/lease`,
    );
    url.searchParams.set("limit", String(limit));
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${this.config.agentToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`lease_failed_${res.status}`);
    }
    const json = (await res.json()) as { jobs?: LeasedJob[] };
    return Array.isArray(json.jobs) ? json.jobs : [];
  }

  async downloadOutboundMedia(
    mediaId: string,
  ): Promise<{ mimeType: string; dataBase64: string; sizeBytes: number }> {
    const res = await fetch(
      `${this.config.gatewayBaseUrl}/v1/agent/outbound-media/${encodeURIComponent(mediaId)}`,
      {
        headers: { authorization: `Bearer ${this.config.agentToken}` },
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `outbound_media_failed_${res.status}:${text.slice(0, 200)}`,
      );
    }
    const mimeType = (res.headers.get("content-type") || "image/jpeg")
      .split(";")[0]!
      .trim();
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      mimeType,
      dataBase64: buf.toString("base64"),
      sizeBytes: buf.length,
    };
  }

  async ackOutbound(
    id: string,
    result: "sent" | "failed",
    error?: string,
  ): Promise<void> {
    const res = await fetch(
      `${this.config.gatewayBaseUrl}/v1/agent/outbound/${id}/ack`,
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ result, error }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`ack_failed_${res.status}:${text.slice(0, 200)}`);
    }
  }
}
