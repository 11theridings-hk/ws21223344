export type ProjectRow = {
  id: string;
  name: string;
  token_hash: string;
  inbound_webhook_url: string;
  inbound_webhook_secret: string;
  status: "active" | "paused" | "revoked";
  rate_limit_per_minute: number | null;
  created_at: Date;
  updated_at: Date;
};

export type GroupBindingRow = {
  jid: string;
  label?: string;
  enabled?: boolean;
};

export type RoutingRow = {
  project_id: string;
  version: string | number;
  updated_at: Date;
  allowed_phones: unknown;
  groups: unknown;
};

export type OutboundJobRow = {
  id: string;
  project_id: string;
  idempotency_key: string;
  destination: string;
  message_type: string;
  payload: {
    text?: string;
    mediaId?: string;
    mimeType?: string;
    sizeBytes?: number;
    caption?: string;
    contractVersion?: number;
  } & Record<string, unknown>;
  status: "queued" | "leased" | "sent" | "failed" | "dead";
  priority: number;
  attempts: number;
  available_at: Date;
  leased_until: Date | null;
  sent_at: Date | null;
  error: string | null;
  created_at: Date;
  updated_at: Date;
};

export type PacingStateRow = {
  id: string;
  last_sent_at: Date | null;
  next_eligible_at: Date | null;
  updated_at: Date;
};
