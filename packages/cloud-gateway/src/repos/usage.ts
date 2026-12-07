import type { Pool } from "pg";
import { hkDateString } from "./billing.js";

export type UsageDirection = "inbound" | "outbound";

export async function bumpUsage(
  pool: Pool,
  projectId: string,
  direction: UsageDirection,
  opts: { bytes?: number; at?: Date } = {},
): Promise<void> {
  // Day keys align with billing periods (Asia/Hong_Kong calendar dates).
  const day = hkDateString(opts.at ?? new Date());
  const bytes = Math.max(0, Math.floor(opts.bytes ?? 0));
  if (direction === "inbound") {
    await pool.query(
      `INSERT INTO usage_daily (
         day, project_id, inbound_count, outbound_count, inbound_bytes, outbound_bytes
       ) VALUES ($1::date, $2, 1, 0, $3, 0)
       ON CONFLICT (day, project_id) DO UPDATE SET
         inbound_count = usage_daily.inbound_count + 1,
         inbound_bytes = usage_daily.inbound_bytes + EXCLUDED.inbound_bytes`,
      [day, projectId, bytes],
    );
    return;
  }
  await pool.query(
    `INSERT INTO usage_daily (
       day, project_id, inbound_count, outbound_count, inbound_bytes, outbound_bytes
     ) VALUES ($1::date, $2, 0, 1, 0, $3)
     ON CONFLICT (day, project_id) DO UPDATE SET
       outbound_count = usage_daily.outbound_count + 1,
       outbound_bytes = usage_daily.outbound_bytes + EXCLUDED.outbound_bytes`,
    [day, projectId, bytes],
  );
}

export type UsageDayRow = {
  day: string;
  projectId: string;
  inbound: number;
  outbound: number;
  inboundBytes: number;
  outboundBytes: number;
};

export type UsageSummary = {
  days: number;
  from: string;
  to: string;
  byDay: UsageDayRow[];
  byProject: Array<{
    projectId: string;
    inbound: number;
    outbound: number;
    inboundBytes: number;
    outboundBytes: number;
  }>;
  totals: {
    inbound: number;
    outbound: number;
    inboundBytes: number;
    outboundBytes: number;
  };
};

export async function getUsageSummary(
  pool: Pool,
  days: number,
): Promise<UsageSummary> {
  const clamped = Math.min(90, Math.max(1, days));
  const result = await pool.query<{
    day: string;
    project_id: string;
    inbound_count: string;
    outbound_count: string;
    inbound_bytes: string;
    outbound_bytes: string;
  }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day,
            project_id,
            inbound_count::text,
            outbound_count::text,
            inbound_bytes::text,
            outbound_bytes::text
     FROM usage_daily
     WHERE day >= (CURRENT_DATE - ($1::int - 1))
     ORDER BY day ASC, project_id ASC`,
    [clamped],
  );

  const sent = await pool.query<{
    day: string;
    project_id: string;
    c: string;
  }>(
    `SELECT to_char((sent_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
            project_id,
            COUNT(*)::text AS c
     FROM outbound_jobs
     WHERE status = 'sent'
       AND sent_at IS NOT NULL
       AND sent_at >= ((CURRENT_DATE - ($1::int - 1))::timestamp AT TIME ZONE 'UTC')
     GROUP BY 1, 2`,
    [clamped],
  );

  const map = new Map<string, UsageDayRow>();
  for (const row of result.rows) {
    const day = row.day;
    const key = `${day}:${row.project_id}`;
    map.set(key, {
      day,
      projectId: row.project_id,
      inbound: Number(row.inbound_count),
      outbound: Number(row.outbound_count),
      inboundBytes: Number(row.inbound_bytes),
      outboundBytes: Number(row.outbound_bytes),
    });
  }
  for (const row of sent.rows) {
    const day = row.day;
    const key = `${day}:${row.project_id}`;
    const existing = map.get(key);
    const sentCount = Number(row.c);
    if (!existing) {
      map.set(key, {
        day,
        projectId: row.project_id,
        inbound: 0,
        outbound: sentCount,
        inboundBytes: 0,
        outboundBytes: 0,
      });
    } else if (existing.outbound < sentCount) {
      existing.outbound = sentCount;
    }
  }

  const byDay = [...map.values()].sort((a, b) =>
    a.day === b.day
      ? a.projectId.localeCompare(b.projectId)
      : a.day.localeCompare(b.day),
  );

  const projectTotals = new Map<
    string,
    {
      projectId: string;
      inbound: number;
      outbound: number;
      inboundBytes: number;
      outboundBytes: number;
    }
  >();
  let inbound = 0;
  let outbound = 0;
  let inboundBytes = 0;
  let outboundBytes = 0;
  for (const row of byDay) {
    inbound += row.inbound;
    outbound += row.outbound;
    inboundBytes += row.inboundBytes;
    outboundBytes += row.outboundBytes;
    const cur = projectTotals.get(row.projectId) ?? {
      projectId: row.projectId,
      inbound: 0,
      outbound: 0,
      inboundBytes: 0,
      outboundBytes: 0,
    };
    cur.inbound += row.inbound;
    cur.outbound += row.outbound;
    cur.inboundBytes += row.inboundBytes;
    cur.outboundBytes += row.outboundBytes;
    projectTotals.set(row.projectId, cur);
  }

  const to = new Date().toISOString().slice(0, 10);
  const fromDate = new Date();
  fromDate.setUTCDate(fromDate.getUTCDate() - (clamped - 1));
  const from = fromDate.toISOString().slice(0, 10);

  return {
    days: clamped,
    from,
    to,
    byDay,
    byProject: [...projectTotals.values()].sort((a, b) =>
      a.projectId.localeCompare(b.projectId),
    ),
    totals: { inbound, outbound, inboundBytes, outboundBytes },
  };
}

/** Extract inbound media byte size from agent inbound payload (raw.media.sizeBytes). */
export function extractInboundMediaBytes(raw: unknown): number {
  if (!raw || typeof raw !== "object") {
    return 0;
  }
  const media = (raw as { media?: unknown }).media;
  if (!media || typeof media !== "object") {
    return 0;
  }
  const size = (media as { sizeBytes?: unknown }).sizeBytes;
  const n = Number(size);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
