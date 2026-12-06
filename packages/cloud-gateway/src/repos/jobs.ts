import type { Pool } from "pg";
import type { OutboundJobRow } from "../types-db.js";

export type JobView = {
  id: string;
  projectId: string;
  idempotencyKey: string;
  to: string;
  type: "text";
  payload: { text: string };
  status: OutboundJobRow["status"];
  attempts: number;
  availableAt: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

function mapJob(row: OutboundJobRow): JobView {
  const text =
    typeof row.payload?.text === "string" ? row.payload.text : "";
  return {
    id: row.id,
    projectId: row.project_id,
    idempotencyKey: row.idempotency_key,
    to: row.destination,
    type: "text",
    payload: { text },
    status: row.status,
    attempts: row.attempts,
    availableAt: row.available_at.toISOString(),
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
    text: string;
  },
): Promise<{ job: JobView; created: boolean }> {
  const inserted = await pool.query<OutboundJobRow>(
    `INSERT INTO outbound_jobs (
       project_id, idempotency_key, destination, message_type, payload, status
     ) VALUES ($1, $2, $3, 'text', $4::jsonb, 'queued')
     ON CONFLICT (project_id, idempotency_key) DO NOTHING
     RETURNING *`,
    [
      input.projectId,
      input.idempotencyKey,
      input.to,
      JSON.stringify({ text: input.text }),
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

export async function leaseJobs(
  pool: Pool,
  limit: number,
  leaseSeconds: number,
): Promise<JobView[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query<{ id: string }>(
      `SELECT id
       FROM outbound_jobs
       WHERE (
         (status = 'queued' AND available_at <= now())
         OR (status = 'leased' AND leased_until IS NOT NULL AND leased_until < now())
       )
       ORDER BY available_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT $1`,
      [limit],
    );

    if (selected.rows.length === 0) {
      await client.query("COMMIT");
      return [];
    }

    const ids = selected.rows.map((r) => r.id);
    const leased = await client.query<OutboundJobRow>(
      `UPDATE outbound_jobs
       SET status = 'leased',
           attempts = attempts + 1,
           leased_until = now() + make_interval(secs => $2),
           updated_at = now()
       WHERE id = ANY($1::uuid[])
       RETURNING *`,
      [ids, leaseSeconds],
    );
    await client.query("COMMIT");
    return leased.rows.map(mapJob);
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
): Promise<JobView | null> {
  if (input.result === "sent") {
    const result = await pool.query<OutboundJobRow>(
      `UPDATE outbound_jobs
       SET status = 'sent',
           error = NULL,
           leased_until = NULL,
           updated_at = now()
       WHERE id = $1 AND status = 'leased'
       RETURNING *`,
      [id],
    );
    return result.rows[0] ? mapJob(result.rows[0]) : null;
  }

  const result = await pool.query<OutboundJobRow>(
    `UPDATE outbound_jobs
     SET status = CASE WHEN attempts >= 5 THEN 'dead' ELSE 'queued' END,
         error = $2,
         available_at = CASE
           WHEN attempts >= 5 THEN available_at
           ELSE now() + make_interval(secs => LEAST(300, POWER(2, attempts)::int * 5))
         END,
         leased_until = NULL,
         updated_at = now()
     WHERE id = $1 AND status = 'leased'
     RETURNING *`,
    [id, input.error ?? "send_failed"],
  );
  return result.rows[0] ? mapJob(result.rows[0]) : null;
}
