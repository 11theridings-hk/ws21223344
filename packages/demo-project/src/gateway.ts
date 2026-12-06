import type { DemoConfig } from "./config.js";

export class ProjectGatewayClient {
  constructor(private readonly config: DemoConfig) {}

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.config.projectToken}`,
      "content-type": "application/json",
    };
  }

  async putRouting(): Promise<unknown> {
    const res = await fetch(`${this.config.gatewayBaseUrl}/v1/routing`, {
      method: "PUT",
      headers: this.headers(),
      body: JSON.stringify({
        allowedPhones: this.config.allowedPhones,
        groups: this.config.groups,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(
        `routing_sync_failed_${res.status}:${JSON.stringify(json).slice(0, 300)}`,
      );
    }
    return json;
  }

  async getRouting(): Promise<unknown> {
    const res = await fetch(`${this.config.gatewayBaseUrl}/v1/routing`, {
      headers: { authorization: `Bearer ${this.config.projectToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`routing_get_failed_${res.status}`);
    }
    return json;
  }

  async sendMessage(input: {
    to: string;
    text: string;
    idempotencyKey: string;
  }): Promise<unknown> {
    const res = await fetch(`${this.config.gatewayBaseUrl}/v1/messages`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(
        `message_failed_${res.status}:${JSON.stringify(json).slice(0, 300)}`,
      );
    }
    return json;
  }
}
