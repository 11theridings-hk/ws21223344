import type { Pool } from "pg";

/** Billing calendar + usage day keys use Asia/Hong_Kong (UTC+8, no DST). */
export const BILLING_TIMEZONE = "Asia/Hong_Kong";

/** 1 MB for overage = 1 MiB (1_048_576 bytes). */
export const BYTES_PER_MB = 1024 * 1024;

export type BillingConfig = {
  projectId: string;
  enabled: boolean;
  currency: string;
  monthlyFee: number;
  includedMessages: number;
  includedBytes: number;
  overagePerMessage: number;
  overagePerMb: number;
  meterMessages: boolean;
  meterBytes: boolean;
  updatedAt: string | null;
};

export type BillingPeriod = {
  timezone: string;
  yearMonth: string;
  from: string;
  to: string;
};

export type PeriodUsage = {
  inbound: number;
  outbound: number;
  messages: number;
  inboundBytes: number;
  outboundBytes: number;
  bytes: number;
};

export type BillingCostPreview = {
  billed: boolean;
  monthlyFee: number;
  messageOverageUnits: number;
  messageOverageCost: number;
  byteOverageBytes: number;
  byteOverageMb: number;
  byteOverageCost: number;
  estimatedTotal: number;
  currency: string;
};

export type ProjectBillingStatement = {
  projectId: string;
  projectName: string;
  period: BillingPeriod;
  config: BillingConfig;
  usage: PeriodUsage;
  cost: BillingCostPreview;
};

type BillingRow = {
  project_id: string;
  enabled: boolean;
  currency: string;
  monthly_fee: string;
  included_messages: string;
  included_bytes: string;
  overage_per_message: string;
  overage_per_mb: string;
  meter_messages: boolean;
  meter_bytes: boolean;
  updated_at: Date;
};

function num(v: string | number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function defaultBillingConfig(projectId: string): BillingConfig {
  return {
    projectId,
    enabled: false,
    currency: "HKD",
    monthlyFee: 0,
    includedMessages: 0,
    includedBytes: 0,
    overagePerMessage: 0,
    overagePerMb: 0,
    meterMessages: false,
    meterBytes: false,
    updatedAt: null,
  };
}

function rowToConfig(row: BillingRow): BillingConfig {
  return {
    projectId: row.project_id,
    enabled: Boolean(row.enabled),
    currency: row.currency || "HKD",
    monthlyFee: num(row.monthly_fee),
    includedMessages: Math.max(0, Math.floor(num(row.included_messages))),
    includedBytes: Math.max(0, Math.floor(num(row.included_bytes))),
    overagePerMessage: num(row.overage_per_message),
    overagePerMb: num(row.overage_per_mb),
    meterMessages: Boolean(row.meter_messages),
    meterBytes: Boolean(row.meter_bytes),
    updatedAt: row.updated_at?.toISOString?.() ?? null,
  };
}

/** YYYY-MM-DD in Asia/Hong_Kong. */
export function hkDateString(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BILLING_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

function lastDayOfMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

/**
 * Resolve a billing period.
 * - yearMonth "YYYY-MM" → that calendar month in Asia/Hong_Kong
 * - omitted → current HK month, `to` = today (HK)
 */
export function resolveBillingPeriod(
  yearMonth?: string | null,
  at: Date = new Date(),
): BillingPeriod {
  const today = hkDateString(at);
  let y: number;
  let m: number;
  if (yearMonth && /^\d{4}-\d{2}$/.test(yearMonth)) {
    y = Number(yearMonth.slice(0, 4));
    m = Number(yearMonth.slice(5, 7));
  } else {
    y = Number(today.slice(0, 4));
    m = Number(today.slice(5, 7));
  }
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    y = Number(today.slice(0, 4));
    m = Number(today.slice(5, 7));
  }
  const ym = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
  const from = `${ym}-01`;
  const monthEnd = `${ym}-${String(lastDayOfMonth(y, m)).padStart(2, "0")}`;
  const to = ym === today.slice(0, 7) ? today : monthEnd;
  return {
    timezone: BILLING_TIMEZONE,
    yearMonth: ym,
    from,
    to,
  };
}

export function computeBillingCost(
  config: BillingConfig,
  usage: PeriodUsage,
): BillingCostPreview {
  if (!config.enabled) {
    return {
      billed: false,
      monthlyFee: 0,
      messageOverageUnits: 0,
      messageOverageCost: 0,
      byteOverageBytes: 0,
      byteOverageMb: 0,
      byteOverageCost: 0,
      estimatedTotal: 0,
      currency: config.currency,
    };
  }

  let messageOverageUnits = 0;
  let messageOverageCost = 0;
  if (config.meterMessages) {
    messageOverageUnits = Math.max(
      0,
      usage.messages - config.includedMessages,
    );
    messageOverageCost = messageOverageUnits * config.overagePerMessage;
  }

  let byteOverageBytes = 0;
  let byteOverageMb = 0;
  let byteOverageCost = 0;
  if (config.meterBytes) {
    byteOverageBytes = Math.max(0, usage.bytes - config.includedBytes);
    byteOverageMb = byteOverageBytes / BYTES_PER_MB;
    byteOverageCost = byteOverageMb * config.overagePerMb;
  }

  const estimatedTotal =
    config.monthlyFee + messageOverageCost + byteOverageCost;

  return {
    billed: true,
    monthlyFee: config.monthlyFee,
    messageOverageUnits,
    messageOverageCost,
    byteOverageBytes,
    byteOverageMb,
    byteOverageCost,
    estimatedTotal,
    currency: config.currency,
  };
}

export async function getBillingConfig(
  pool: Pool,
  projectId: string,
): Promise<BillingConfig> {
  const result = await pool.query<BillingRow>(
    `SELECT * FROM project_billing WHERE project_id = $1`,
    [projectId],
  );
  const row = result.rows[0];
  return row ? rowToConfig(row) : defaultBillingConfig(projectId);
}

export async function listBillingConfigs(
  pool: Pool,
): Promise<Map<string, BillingConfig>> {
  const result = await pool.query<BillingRow>(`SELECT * FROM project_billing`);
  const map = new Map<string, BillingConfig>();
  for (const row of result.rows) {
    map.set(row.project_id, rowToConfig(row));
  }
  return map;
}

export type BillingConfigPatch = {
  enabled?: boolean;
  currency?: string;
  monthlyFee?: number;
  includedMessages?: number;
  includedBytes?: number;
  overagePerMessage?: number;
  overagePerMb?: number;
  meterMessages?: boolean;
  meterBytes?: boolean;
};

export async function upsertBillingConfig(
  pool: Pool,
  projectId: string,
  patch: BillingConfigPatch,
): Promise<BillingConfig> {
  const current = await getBillingConfig(pool, projectId);
  const next: BillingConfig = {
    projectId,
    enabled: patch.enabled ?? current.enabled,
    currency: String(patch.currency ?? current.currency ?? "HKD")
      .trim() || "HKD",
    monthlyFee: patch.monthlyFee ?? current.monthlyFee,
    includedMessages:
      patch.includedMessages ?? current.includedMessages,
    includedBytes: patch.includedBytes ?? current.includedBytes,
    overagePerMessage:
      patch.overagePerMessage ?? current.overagePerMessage,
    overagePerMb: patch.overagePerMb ?? current.overagePerMb,
    meterMessages: patch.meterMessages ?? current.meterMessages,
    meterBytes: patch.meterBytes ?? current.meterBytes,
    updatedAt: null,
  };

  const result = await pool.query<BillingRow>(
    `INSERT INTO project_billing (
       project_id, enabled, currency, monthly_fee,
       included_messages, included_bytes,
       overage_per_message, overage_per_mb,
       meter_messages, meter_bytes, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
     ON CONFLICT (project_id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       currency = EXCLUDED.currency,
       monthly_fee = EXCLUDED.monthly_fee,
       included_messages = EXCLUDED.included_messages,
       included_bytes = EXCLUDED.included_bytes,
       overage_per_message = EXCLUDED.overage_per_message,
       overage_per_mb = EXCLUDED.overage_per_mb,
       meter_messages = EXCLUDED.meter_messages,
       meter_bytes = EXCLUDED.meter_bytes,
       updated_at = now()
     RETURNING *`,
    [
      projectId,
      next.enabled,
      next.currency,
      next.monthlyFee,
      Math.max(0, Math.floor(next.includedMessages)),
      Math.max(0, Math.floor(next.includedBytes)),
      next.overagePerMessage,
      next.overagePerMb,
      next.meterMessages,
      next.meterBytes,
    ],
  );
  return rowToConfig(result.rows[0]!);
}

export async function getPeriodUsage(
  pool: Pool,
  projectId: string,
  period: BillingPeriod,
): Promise<PeriodUsage> {
  const result = await pool.query<{
    inbound_count: string;
    outbound_count: string;
    inbound_bytes: string;
    outbound_bytes: string;
  }>(
    `SELECT
       COALESCE(SUM(inbound_count), 0)::text AS inbound_count,
       COALESCE(SUM(outbound_count), 0)::text AS outbound_count,
       COALESCE(SUM(inbound_bytes), 0)::text AS inbound_bytes,
       COALESCE(SUM(outbound_bytes), 0)::text AS outbound_bytes
     FROM usage_daily
     WHERE project_id = $1
       AND day >= $2::date
       AND day <= $3::date`,
    [projectId, period.from, period.to],
  );
  const row = result.rows[0];
  const inbound = Math.floor(num(row?.inbound_count));
  const outbound = Math.floor(num(row?.outbound_count));
  const inboundBytes = Math.floor(num(row?.inbound_bytes));
  const outboundBytes = Math.floor(num(row?.outbound_bytes));
  return {
    inbound,
    outbound,
    messages: inbound + outbound,
    inboundBytes,
    outboundBytes,
    bytes: inboundBytes + outboundBytes,
  };
}

export async function buildProjectStatement(
  pool: Pool,
  project: { id: string; name: string },
  yearMonth?: string | null,
): Promise<ProjectBillingStatement> {
  const period = resolveBillingPeriod(yearMonth);
  const config = await getBillingConfig(pool, project.id);
  const usage = await getPeriodUsage(pool, project.id, period);
  const cost = computeBillingCost(config, usage);
  return {
    projectId: project.id,
    projectName: project.name,
    period,
    config,
    usage,
    cost,
  };
}

export async function buildAllStatements(
  pool: Pool,
  projects: Array<{ id: string; name: string }>,
  yearMonth?: string | null,
): Promise<ProjectBillingStatement[]> {
  const period = resolveBillingPeriod(yearMonth);
  const configs = await listBillingConfigs(pool);
  const out: ProjectBillingStatement[] = [];
  for (const p of projects) {
    const config = configs.get(p.id) ?? defaultBillingConfig(p.id);
    const usage = await getPeriodUsage(pool, p.id, period);
    const cost = computeBillingCost(config, usage);
    out.push({
      projectId: p.id,
      projectName: p.name,
      period,
      config,
      usage,
      cost,
    });
  }
  return out;
}
