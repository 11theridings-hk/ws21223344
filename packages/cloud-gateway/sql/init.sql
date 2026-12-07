-- Schema: projects / routing / outbound jobs + Phase 4 pacing.
-- Queue backend: Postgres MVP (lease via FOR UPDATE SKIP LOCKED).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  inbound_webhook_url TEXT NOT NULL,
  inbound_webhook_secret TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'revoked')),
  rate_limit_per_minute INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS routing_snapshots (
  project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
  version BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  allowed_phones JSONB NOT NULL DEFAULT '[]'::jsonb,
  groups JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS outbound_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  destination TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text',
  payload JSONB NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('queued', 'leased', 'sent', 'failed', 'dead')
  ),
  -- 1=conversation, 2=system, 3=broadcast
  priority SMALLINT NOT NULL DEFAULT 2,
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  leased_until TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, idempotency_key)
);

-- Upgrades for DBs created before Phase 4 (must run before new indexes)
ALTER TABLE outbound_jobs ADD COLUMN IF NOT EXISTS priority SMALLINT NOT NULL DEFAULT 2;
ALTER TABLE outbound_jobs ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS outbound_jobs_lease_idx
  ON outbound_jobs (status, priority, available_at);

CREATE TABLE IF NOT EXISTS pacing_state (
  id TEXT PRIMARY KEY,
  last_sent_at TIMESTAMPTZ,
  next_eligible_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO pacing_state (id)
VALUES ('global')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS send_intervals (
  id BIGSERIAL PRIMARY KEY,
  job_id UUID REFERENCES outbound_jobs (id) ON DELETE SET NULL,
  project_id TEXT,
  interval_ms INTEGER NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS send_intervals_sent_at_idx
  ON send_intervals (sent_at DESC);

-- Phase 5: daily usage metering (inbound routed + outbound sent)
CREATE TABLE IF NOT EXISTS usage_daily (
  day DATE NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  inbound_count BIGINT NOT NULL DEFAULT 0,
  outbound_count BIGINT NOT NULL DEFAULT 0,
  inbound_bytes BIGINT NOT NULL DEFAULT 0,
  outbound_bytes BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, project_id)
);

ALTER TABLE usage_daily ADD COLUMN IF NOT EXISTS inbound_bytes BIGINT NOT NULL DEFAULT 0;
ALTER TABLE usage_daily ADD COLUMN IF NOT EXISTS outbound_bytes BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS usage_daily_day_idx
  ON usage_daily (day DESC);

-- Phase 5: persisted gateway settings (pacing overrides + alert/Resend config)
CREATE TABLE IF NOT EXISTS gateway_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alert_log (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  detail TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS alert_log_kind_sent_idx
  ON alert_log (kind, sent_at DESC);

-- Sticky phone→project binding for multi-eligible phones (轉#CODE switch).
-- Phones may appear on multiple active project whitelists; groups stay exclusive.
CREATE TABLE IF NOT EXISTS phone_sticky_bindings (
  phone TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS phone_sticky_bindings_project_idx
  ON phone_sticky_bindings (project_id);

-- Per-project billing meter (pricing + quotas; no payment gateway).
-- Period = calendar month in Asia/Hong_Kong. Usage sourced from usage_daily.
CREATE TABLE IF NOT EXISTS project_billing (
  project_id TEXT PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  currency TEXT NOT NULL DEFAULT 'HKD',
  monthly_fee NUMERIC(12, 4) NOT NULL DEFAULT 0,
  included_messages BIGINT NOT NULL DEFAULT 0,
  included_bytes BIGINT NOT NULL DEFAULT 0,
  overage_per_message NUMERIC(12, 6) NOT NULL DEFAULT 0,
  overage_per_mb NUMERIC(12, 6) NOT NULL DEFAULT 0,
  meter_messages BOOLEAN NOT NULL DEFAULT FALSE,
  meter_bytes BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
