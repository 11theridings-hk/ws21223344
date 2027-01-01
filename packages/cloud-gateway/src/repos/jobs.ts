import type { Pool, PoolClient } from "pg";
import type { OutboundJobRow, PacingStateRow } from "../types-db.js";
import {
  depthExtraDelayMs,
  priorityRank,
  randomJitterMs,
  retryBackoffSeconds,
  shouldDeadLetter,
  type MessagePriority,
  type PacingConfig,
} from "../pacing.js";
import { rankToPriority } from "../pacing.js";

export type TextJobPayload = { text: string };
export type ImageJobPayload = {
  mediaId: string;
  mimeType: "image/jpeg" | "image/png" | "image/jpg";
  sizeBytes: number;
  caption?: string;
  contractVersion?: 2;
};

export type JobView = {
  id: string;
  projectId: string;
  idempotencyKey: string;
  to: string;
  type: "text" | "image";
  priority: MessagePriority;
  payload: TextJobPayload | ImageJobPayload;
  status: OutboundJobRow["status"];
  attempts: number;
  availableAt: string;
  sentAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

function mapJob(row: OutboundJobRow): JobView {
  const type = row.message_type === "image" ? "image" : "text";
  const payload: TextJobPayload | ImageJobPayload =
    type === "image"
      ? {
          mediaId:
            typeof row.payload?.mediaId === "string" ? row.payload.mediaId : "",
          mimeType:
            row.payload?.mimeType === "image/png"
              ? "image/png"
              : row.payload?.mimeType === "image/jpg"
                ? "image/jpg"
                : "image/jpeg",
          sizeBytes:
            typeof row.payload?.sizeBytes === "number"
              ? row.payload.sizeBytes
              : 0,
          ...(typeof row.payload?.caption === "string" && row.payload.caption
            ? { caption: row.payload.caption }
            : {}),
          contractVersion: 2,
        }
      : {
          text: typeof row.payload?.text === "string" ? row.payload.text : "",
        };
  return {
    id: row.id,
    projectId: row.project_id,
    idempotencyKey: row.idempotency_key,
    to: row.destination,
    type,
    priority: rankToPriority(Number(row.priority ?? 2)),
    payload,
    status: row.status,
    attempts: row.attempts,
    availableAt: row.available_at.toISOString(),
    sentAt: row.sent_at ? row.sent_at.toISOString() : null,
    error: row.error,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function createOrGetJob(
  pool: Pool,
  input: {
    projectId: string;
    idempotencyKey: string;
    to: string;
    text?: string;
    type?: "text" | "image";
    image?: ImageJobPayload;
    priority?: MessagePriority;
    minReplyDelayMs: number;
  },
): Promise<{ job: JobView; created: boolean }> {
  const priority = priorityRank(input.priority ?? "system");
  const delaySec = Math.max(0, Math.ceil(input.minReplyDelayMs / 1000));
  const messageType = input.type === "image" ? "image" : "text";
  const payload =
    messageType === "image"
      ? {
          mediaId: input.image?.mediaId ?? "",
          mimeType: input.image?.mimeType ?? "image/jpeg",
          sizeBytes: input.image?.sizeBytes ?? 0,
          ...(input.image?.caption ? { caption: input.image.caption } : {}),
          contractVersion: 2 as const,
        }
      : { text: input.text ?? "" };

  const inserted = await pool.query<OutboundJobRow>(
    `INSERT INTO outbound_jobs (
       project_id, idempotency_key, destination, message_type, payload,
       status, priority, available_at
     ) VALUES (
       $1, $2, $3, $4, $5::jsonb, 'queued', $6,
       now() + make_interval(secs => $7)
     )
     ON CONFLICT (project_id, idempotency_key) DO NOTHING
     RETURNING *`,
    [
      input.projectId,
      input.idempotencyKey,
      input.to,
      messageType,
      JSON.stringify(payload),
      priority,
      delaySec,
    ],
  );

  if (inserted.rows[0]) {
    return { job: mapJob(inserted.rows[0]), created: true };
  }

  const existing = await pool.query<OutboundJobRow>(
    `SELECT * FROM outbound_jobs
     WHERE project_id = $1 AND idempotency_key = $2`,
    [input.projectId, input.idempotencyKey],
  );
  return { job: mapJob(existing.rows[0]!), created: false };
}

export async function getJobById(
  pool: Pool,
  id: string,
): Promise<JobView | null> {
  const result = await pool.query<OutboundJobRow>(
    `SELECT * FROM outbound_jobs WHERE id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? mapJob(row) : null;
}

async function countSentSince(
  client: PoolClient,
  sinceSql: string,
  projectId?: string,
): Promise<number> {
  if (projectId) {
    const r = await client.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM outbound_jobs
       WHERE status = 'sent' AND project_id = $1 AND sent_at >= ${sinceSql}`,
      [projectId],
    );
    return Number(r.rows[0]?.c ?? 0);
  }
  const r = await client.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM outbound_jobs
     WHERE status = 'sent' AND sent_at >= ${sinceSql}`,
  );
  return Number(r.rows[0]?.c ?? 0);
}

/**
 * Global serial lease: at most one in-flight job; respects jitter gate + rate caps.
 */
export async function leaseJobs(
  pool: Pool,
  pacing: PacingConfig,
  leaseSeconds: number,
  opts: { mediaLeaseSeconds?: number; allowImageJobs?: boolean } = {},
): Promise<{ jobs: JobView[]; skippedReason?: string }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const active = await client.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM outbound_jobs
       WHERE status = 'leased' AND leased_until IS NOT NULL AND leased_until > now()`,
    );
    if (Number(active.rows[0]?.c ?? 0) > 0) {
      await client.query("COMMIT");
      return { jobs: [], skippedReason: "in_flight" };
    }

    await client.query(
      `INSERT INTO pacing_state (id) VALUES ('global') ON CONFLICT (id) DO NOTHING`,
    );
    const pacingRow = await client.query<PacingStateRow>(
      `SELECT * FROM pacing_state WHERE id = 'global' FOR UPDATE`,
    );
    const state = pacingRow.rows[0];
    if (state?.next_eligible_at && state.next_eligible_at.getTime() > Date.now()) {
      await client.query("COMMIT");
      return { jobs: [], skippedReason: "jitter_gate" };
    }

    const globalHour = await countSentSince(client, "now() - interval '1 hour'");
    if (globalHour >= pacing.globalRatePerHour) {
      await client.query("COMMIT");
      return { jobs: [], skippedReason: "global_hourly_cap" };
    }
    const globalDay = await countSentSince(client, "now() - interval '1 day'");
    if (globalDay >= pacing.globalRatePerDay) {
      await client.query("COMMIT");
      return { jobs: [], skippedReason: "global_daily_cap" };
    }

    const allowImageJobs = opts.allowImageJobs === true;
    const selected = await client.query<{ id: string; message_type: string }>(
      `SELECT j.id, j.message_type
       FROM outbound_jobs j
       WHERE EXISTS (
           SELECT 1 FROM projects p
           WHERE p.id = j.project_id AND p.status = 'active'
         )
         AND ($2::boolean OR j.message_type = 'text')
         AND (
           (j.status = 'queued' AND j.available_at <= now())
           OR (j.status = 'leased' AND j.leased_until IS NOT NULL AND j.leased_until < now())
         )
         AND (
           SELECT COUNT(*) FROM outbound_jobs s
           WHERE s.project_id = j.project_id
             AND s.status = 'sent'
             AND s.sent_at >= now() - interval '1 minute'
         ) < COALESCE(
           (
             SELECT NULLIF(p.rate_limit_per_minute, 0)
             FROM projects p WHERE p.id = j.project_id
           ),
           $1::int
         )
       ORDER BY j.priority ASC, j.available_at ASC
       FOR UPDATE OF j SKIP LOCKED
       LIMIT 1`,
      [pacing.projectRatePerMinute, allowImageJobs],
    );

    if (selected.rows.length === 0) {
      await client.query("COMMIT");
      return { jobs: [], skippedReason: "empty_or_rate_limited" };
    }

    const selectedType = selected.rows[0]!.message_type;
    const effectiveLeaseSeconds =
      selectedType === "image"
        ? Math.max(leaseSeconds, opts.mediaLeaseSeconds ?? 180)
        : leaseSeconds;

    const leased = await client.query<OutboundJobRow>(
      `UPDATE outbound_jobs
       SET status = 'leased',
           attempts = attempts + 1,
           leased_until = now() + make_interval(secs => $2),
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [selected.rows[0]!.id, effectiveLeaseSeconds],
    );

    await client.query("COMMIT");
    return { jobs: leased.rows.map(mapJob) };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function ackJob(
  pool: Pool,
  id: string,
  input: { result: "sent" | "failed"; error?: string },
  pacing: PacingConfig,
): Promise<JobView | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (input.result === "sent") {
      const prev = await client.query<PacingStateRow>(
        `SELECT * FROM pacing_state WHERE id = 'global' FOR UPDATE`,
      );
      const lastSent = prev.rows[0]?.last_sent_at;
      const now = new Date();
      const intervalMs = lastSent
        ? Math.max(0, now.getTime() - lastSent.getTime())
        : 0;

      const result = await client.query<OutboundJobRow>(
        `UPDATE outbound_jobs
         SET status = 'sent',
             error = NULL,
             leased_until = NULL,
             sent_at = now(),
             updated_at = now()
         WHERE id = $1 AND status = 'leased'
         RETURNING *`,
        [id],
      );
      const row = result.rows[0];
      if (!row) {
        await client.query("ROLLBACK");
        return null;
      }

      const depth = await client.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM outbound_jobs WHERE status = 'queued'`,
      );
      const extra = depthExtraDelayMs(Number(depth.rows[0]?.c ?? 0), pacing);
      const jitter = randomJitterMs(pacing) + extra;
      const eligibleSec = Math.max(1, Math.ceil(jitter / 1000));

      await client.query(
        `INSERT INTO pacing_state (id, last_sent_at, next_eligible_at, updated_at)
         VALUES ('global', now(), now() + make_interval(secs => $1), now())
         ON CONFLICT (id) DO UPDATE SET
           last_sent_at = EXCLUDED.last_sent_at,
           next_eligible_at = EXCLUDED.next_eligible_at,
           updated_at = now()`,
        [eligibleSec],
      );

      if (intervalMs > 0) {
        await client.query(
          `INSERT INTO send_intervals (job_id, project_id, interval_ms)
           VALUES ($1, $2, $3)`,
          [row.id, row.project_id, intervalMs],
        );
      }

      await client.query("COMMIT");
      return mapJob(row);
    }

    const current = await client.query<OutboundJobRow>(
      `SELECT * FROM outbound_jobs WHERE id = $1 AND status = 'leased' FOR UPDATE`,
      [id],
    );
    const cur = current.rows[0];
    if (!cur) {
      await client.query("ROLLBACK");
      return null;
    }

    const dead = shouldDeadLetter(cur.attempts, pacing.maxAttempts);
    const backoff = retryBackoffSeconds(cur.attempts, pacing.maxAttempts);
    const result = await client.query<OutboundJobRow>(
      `UPDATE outbound_jobs
       SET status = $2,
           error = $3,
           available_at = CASE
             WHEN $2 = 'dead' THEN available_at
             ELSE now() + make_interval(secs => $4)
           END,
           leased_until = NULL,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, dead ? "dead" : "queued", input.error ?? "send_failed", backoff],
    );

    // Failed send: still apply a short gate so retries don't burst.
    const failJitter = Math.max(
      pacing.jitterMinMs,
      Math.floor(randomJitterMs(pacing) / 2),
    );
    await client.query(
      `INSERT INTO pacing_state (id, next_eligible_at, updated_at)
       VALUES ('global', now() + make_interval(secs => $1), now())
       ON CONFLICT (id) DO UPDATE SET
         next_eligible_at = EXCLUDED.next_eligible_at,
         updated_at = now()`,
      [Math.max(1, Math.ceil(failJitter / 1000))],
    );

    await client.query("COMMIT");
    return result.rows[0] ? mapJob(result.rows[0]) : null;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export type QueueMetrics = {
  depth: {
    queued: number;
    leased: number;
    sent: number;
    dead: number;
    failed: number;
  };
  pacing: {
    lastSentAt: string | null;
    nextEligibleAt: string | null;
    recentIntervalsMs: number[];
    avgIntervalMs: number | null;
  };
  config: PacingConfig;
};

export async function getQueueMetrics(
  pool: Pool,
  pacing: PacingConfig,
): Promise<QueueMetrics> {
  const counts = await pool.query<{ status: string; c: string }>(
    `SELECT status, COUNT(*)::text AS c FROM outbound_jobs GROUP BY status`,
  );
  const depth = {
    queued: 0,
    leased: 0,
    sent: 0,
    dead: 0,
    failed: 0,
  };
  for (const row of counts.rows) {
    const n = Number(row.c);
    if (row.status in depth) {
      (depth as Record<string, number>)[row.status] = n;
    }
  }

  const state = await pool.query<PacingStateRow>(
    `SELECT * FROM pacing_state WHERE id = 'global'`,
  );
  const intervals = await pool.query<{ interval_ms: number }>(
    `SELECT interval_ms FROM send_intervals ORDER BY sent_at DESC LIMIT 20`,
  );
  const recentIntervalsMs = intervals.rows.map((r) => Number(r.interval_ms));
  const avgIntervalMs =
    recentIntervalsMs.length > 0
      ? Math.round(
          recentIntervalsMs.reduce((a, b) => a + b, 0) /
            recentIntervalsMs.length,
        )
      : null;

  return {
    depth,
    pacing: {
      lastSentAt: state.rows[0]?.last_sent_at?.toISOString() ?? null,
      nextEligibleAt: state.rows[0]?.next_eligible_at?.toISOString() ?? null,
      recentIntervalsMs,
      avgIntervalMs,
    },
    config: pacing,
  };
}

/** Permanent failure (e.g. outbound image missing after restart). */
export async function deadLetterJob(
  pool: Pool,
  id: string,
  error: string,
): Promise<JobView | null> {
  const result = await pool.query<OutboundJobRow>(
    `UPDATE outbound_jobs
     SET status = 'dead',
         error = $2,
         leased_until = NULL,
         updated_at = now()
     WHERE id = $1 AND status IN ('queued', 'leased')
     RETURNING *`,
    [id, error],
  );
  return result.rows[0] ? mapJob(result.rows[0]) : null;
}

/** Clear the global jitter gate so the next lease can proceed immediately. */
export async function resetPacingGate(pool: Pool): Promise<{
  nextEligibleAt: string | null;
}> {
  const result = await pool.query<PacingStateRow>(
    `INSERT INTO pacing_state (id, next_eligible_at, updated_at)
     VALUES ('global', now(), now())
     ON CONFLICT (id) DO UPDATE SET
       next_eligible_at = now(),
       updated_at = now()
     RETURNING *`,
  );
  return {
    nextEligibleAt: result.rows[0]?.next_eligible_at?.toISOString() ?? null,
  };
}

/** Re-queue dead (or optionally failed) jobs so the agent can retry after WA recovery. */
export async function requeueDeadJobs(
  pool: Pool,
  input: { destination?: string; limit?: number } = {},
): Promise<{ requeued: number; ids: string[] }> {
  const limit = Math.min(200, Math.max(1, input.limit ?? 50));
  const destination = input.destination
    ? input.destination.replace(/\D/g, "")
    : null;
  const result = destination
    ? await pool.query<{ id: string }>(
        `UPDATE outbound_jobs
         SET status = 'queued',
             attempts = 0,
             error = NULL,
             leased_until = NULL,
             available_at = now(),
             updated_at = now()
         WHERE id IN (
           SELECT id FROM outbound_jobs
           WHERE status = 'dead'
             AND regexp_replace(destination, '\\D', '', 'g') = $1
           ORDER BY updated_at DESC
           LIMIT $2
         )
         RETURNING id`,
        [destination, limit],
      )
    : await pool.query<{ id: string }>(
        `UPDATE outbound_jobs
         SET status = 'queued',
             attempts = 0,
             error = NULL,
             leased_until = NULL,
             available_at = now(),
             updated_at = now()
         WHERE id IN (
           SELECT id FROM outbound_jobs
           WHERE status = 'dead'
           ORDER BY updated_at DESC
           LIMIT $1
         )
         RETURNING id`,
        [limit],
      );
  return {
    requeued: result.rows.length,
    ids: result.rows.map((r) => r.id),
  };
}
