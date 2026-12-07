import type { Pool } from "pg";
import type { ProjectRow } from "../types-db.js";

export async function insertProject(
  pool: Pool,
  input: {
    id: string;
    name: string;
    tokenHash: string;
    inboundWebhookUrl: string;
    inboundWebhookSecret: string;
    status?: ProjectRow["status"];
    rateLimitPerMinute?: number | null;
  },
): Promise<ProjectRow> {
  const result = await pool.query<ProjectRow>(
    `INSERT INTO projects (
       id, name, token_hash, inbound_webhook_url, inbound_webhook_secret,
       status, rate_limit_per_minute
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      input.id,
      input.name,
      input.tokenHash,
      input.inboundWebhookUrl,
      input.inboundWebhookSecret,
      input.status ?? "active",
      input.rateLimitPerMinute ?? null,
    ],
  );
  return result.rows[0]!;
}

export async function listProjects(pool: Pool): Promise<ProjectRow[]> {
  const result = await pool.query<ProjectRow>(
    `SELECT * FROM projects ORDER BY id ASC`,
  );
  return result.rows;
}

export async function getProjectById(
  pool: Pool,
  id: string,
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `SELECT * FROM projects WHERE id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function getProjectByTokenHash(
  pool: Pool,
  tokenHash: string,
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `SELECT * FROM projects WHERE token_hash = $1 AND status <> 'revoked'`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function updateProjectStatus(
  pool: Pool,
  id: string,
  status: ProjectRow["status"],
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `UPDATE projects
     SET status = $2, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [id, status],
  );
  return result.rows[0] ?? null;
}

export async function updateProject(
  pool: Pool,
  id: string,
  patch: {
    status?: ProjectRow["status"];
    name?: string;
    inboundWebhookUrl?: string;
    rateLimitPerMinute?: number | null;
  },
): Promise<ProjectRow | null> {
  const current = await getProjectById(pool, id);
  if (!current) {
    return null;
  }
  const result = await pool.query<ProjectRow>(
    `UPDATE projects
     SET status = $2,
         name = $3,
         inbound_webhook_url = $4,
         rate_limit_per_minute = $5,
         updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      patch.status ?? current.status,
      patch.name ?? current.name,
      patch.inboundWebhookUrl ?? current.inbound_webhook_url,
      patch.rateLimitPerMinute !== undefined
        ? patch.rateLimitPerMinute
        : current.rate_limit_per_minute,
    ],
  );
  return result.rows[0] ?? null;
}

export async function rotateProjectToken(
  pool: Pool,
  id: string,
  tokenHash: string,
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `UPDATE projects
     SET token_hash = $2, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [id, tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function rotateWebhookSecret(
  pool: Pool,
  id: string,
  secret: string,
): Promise<ProjectRow | null> {
  const result = await pool.query<ProjectRow>(
    `UPDATE projects
     SET inbound_webhook_secret = $2, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [id, secret],
  );
  return result.rows[0] ?? null;
}

/**
 * Hard-delete a revoked project. Cascades routing / sticky / jobs / usage via FK.
 * Also clears orphan send_intervals rows (no FK on project_id).
 * Returns null when the project is missing or not revoked.
 */
export async function deleteRevokedProject(
  pool: Pool,
  id: string,
): Promise<ProjectRow | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<ProjectRow>(
      `DELETE FROM projects
       WHERE id = $1 AND status = 'revoked'
       RETURNING *`,
      [id],
    );
    const row = result.rows[0] ?? null;
    if (!row) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(`DELETE FROM send_intervals WHERE project_id = $1`, [
      id,
    ]);
    await client.query("COMMIT");
    return row;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
