import type { Pool } from "pg";

export type UsageDirection = "inbound" | "outbound";

export async function bumpUsage(
  pool: Pool,
  projectId: string,
  direction: UsageDirection,
  at: Date = new Date(),
): Promise<void> {
  const day = at.toISOString().slice(0, 10);
  if (direction === "inbound") {
    await pool.query(
      `INSERT INTO usage_daily (day, project_id, inbound_count, outbound_count)
       VALUES ($1::date, $2, 1, 0)
       ON CONFLICT (day, project_id) DO UPDATE SET
         inbound_count = usage_daily.inbound_count + 1`,
      [day, projectId],
    );
    return;
  }
  await pool.query(
    `INSERT INTO usage_daily (day, project_id, inbound_count, outbound_count)
     VALUES ($1::date, $2, 0, 1)
     ON CONFLICT (day, project_id) DO UPDATE SET
       outbound_count = usage_daily.outbound_count + 1`,
    [day, projectId],
  );
}

export type UsageDayRow = {
  day: string;
  projectId: string;
  inbound: number;
  outbound: number;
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
  }>;
  totals: { inbound: number; outbound: number };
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
  }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day,
            project_id,
            inbound_count::text,
            outbound_count::text
     FROM usage_daily
     WHERE day >= (CURRENT_DATE - ($1::int - 1))
     ORDER BY day ASC, project_id ASC`,
    [clamped],
  );

  // Backfill outbound from sent jobs when usage_daily is sparse (pre-Phase-5 history).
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
      });
    } else if (existing.outbound < sentCount) {
      // Prefer the higher of counter vs historical sent jobs.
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
    { projectId: string; inbound: number; outbound: number }
  >();
  let inbound = 0;
  let outbound = 0;
  for (const row of byDay) {
    inbound += row.inbound;
    outbound += row.outbound;
    const cur = projectTotals.get(row.projectId) ?? {
      projectId: row.projectId,
      inbound: 0,
      outbound: 0,
    };
    cur.inbound += row.inbound;
    cur.outbound += row.outbound;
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
    totals: { inbound, outbound },
  };
}
