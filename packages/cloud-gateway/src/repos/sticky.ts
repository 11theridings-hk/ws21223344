import type { Pool } from "pg";
import { normalizePhone } from "../phone.js";

export type StickyBinding = {
  phone: string;
  projectId: string;
  updatedAt: string;
};

export async function getStickyProjectId(
  pool: Pool,
  phone: string,
): Promise<string | null> {
  const normalized = normalizePhone(phone);
  if (!normalized) {
    return null;
  }
  const result = await pool.query<{ project_id: string }>(
    `SELECT project_id FROM phone_sticky_bindings WHERE phone = $1`,
    [normalized],
  );
  return result.rows[0]?.project_id ?? null;
}

export async function setStickyBinding(
  pool: Pool,
  phone: string,
  projectId: string,
): Promise<StickyBinding> {
  const normalized = normalizePhone(phone);
  const result = await pool.query<{
    phone: string;
    project_id: string;
    updated_at: Date;
  }>(
    `INSERT INTO phone_sticky_bindings (phone, project_id, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (phone) DO UPDATE SET
       project_id = EXCLUDED.project_id,
       updated_at = now()
     RETURNING phone, project_id, updated_at`,
    [normalized, projectId],
  );
  const row = result.rows[0]!;
  return {
    phone: row.phone,
    projectId: row.project_id,
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function clearStickyBinding(
  pool: Pool,
  phone: string,
): Promise<void> {
  const normalized = normalizePhone(phone);
  if (!normalized) {
    return;
  }
  await pool.query(`DELETE FROM phone_sticky_bindings WHERE phone = $1`, [
    normalized,
  ]);
}

export async function listStickyBindings(
  pool: Pool,
): Promise<StickyBinding[]> {
  const result = await pool.query<{
    phone: string;
    project_id: string;
    updated_at: Date;
  }>(
    `SELECT phone, project_id, updated_at
     FROM phone_sticky_bindings
     ORDER BY phone ASC`,
  );
  return result.rows.map((row) => ({
    phone: row.phone,
    projectId: row.project_id,
    updatedAt: row.updated_at.toISOString(),
  }));
}

/** Drop sticky when it no longer points at an eligible project. */
export async function ensureStickyStillEligible(
  pool: Pool,
  phone: string,
  stickyProjectId: string | null,
  eligibleIds: Set<string>,
): Promise<string | null> {
  if (!stickyProjectId) {
    return null;
  }
  if (eligibleIds.has(stickyProjectId)) {
    return stickyProjectId;
  }
  await clearStickyBinding(pool, phone);
  return null;
}

export function stickyMapFromList(
  bindings: StickyBinding[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of bindings) {
    out[b.phone] = b.projectId;
  }
  return out;
}
