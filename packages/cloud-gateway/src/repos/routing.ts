import type { Pool } from "pg";
import type { GroupBindingRow, RoutingRow } from "../types-db.js";
import { normalizePhone, normalizePhones } from "../phone.js";
import { HttpError } from "../errors.js";

export type RoutingSnapshot = {
  projectId: string;
  version: number;
  updatedAt: string;
  allowedPhones: string[];
  groups: Array<{ jid: string; label?: string; enabled: boolean }>;
};

function mapRouting(row: RoutingRow): RoutingSnapshot {
  const phones = Array.isArray(row.allowed_phones)
    ? (row.allowed_phones as string[])
    : [];
  const groupsRaw = Array.isArray(row.groups)
    ? (row.groups as GroupBindingRow[])
    : [];
  return {
    projectId: row.project_id,
    version: Number(row.version),
    updatedAt: row.updated_at.toISOString(),
    allowedPhones: phones,
    groups: groupsRaw.map((g) => ({
      jid: g.jid,
      label: g.label,
      enabled: g.enabled !== false,
    })),
  };
}

export async function getRouting(
  pool: Pool,
  projectId: string,
): Promise<RoutingSnapshot | null> {
  const result = await pool.query<RoutingRow>(
    `SELECT * FROM routing_snapshots WHERE project_id = $1`,
    [projectId],
  );
  const row = result.rows[0];
  return row ? mapRouting(row) : null;
}

export async function listActiveRouting(
  pool: Pool,
): Promise<RoutingSnapshot[]> {
  const result = await pool.query<RoutingRow>(
    `SELECT r.*
     FROM routing_snapshots r
     INNER JOIN projects p ON p.id = r.project_id
     WHERE p.status = 'active'`,
  );
  return result.rows.map(mapRouting);
}

type Conflict = {
  kind: "phone" | "group";
  value: string;
  existingProjectId: string;
};

export async function findRoutingConflicts(
  pool: Pool,
  projectId: string,
  phones: string[],
  groupJids: string[],
): Promise<Conflict[]> {
  const others = await pool.query<{
    project_id: string;
    allowed_phones: unknown;
    groups: unknown;
  }>(
    `SELECT r.project_id, r.allowed_phones, r.groups
     FROM routing_snapshots r
     INNER JOIN projects p ON p.id = r.project_id
     WHERE p.status = 'active' AND r.project_id <> $1`,
    [projectId],
  );

  const phoneOwners = new Map<string, string>();
  const groupOwners = new Map<string, string>();

  for (const row of others.rows) {
    const allowed = Array.isArray(row.allowed_phones)
      ? (row.allowed_phones as string[])
      : [];
    for (const phone of allowed) {
      phoneOwners.set(normalizePhone(phone), row.project_id);
    }
    const groups = Array.isArray(row.groups)
      ? (row.groups as GroupBindingRow[])
      : [];
    for (const g of groups) {
      if (g.enabled === false) {
        continue;
      }
      groupOwners.set(g.jid, row.project_id);
    }
  }

  const conflicts: Conflict[] = [];
  for (const phone of phones) {
    const owner = phoneOwners.get(phone);
    if (owner) {
      conflicts.push({
        kind: "phone",
        value: phone,
        existingProjectId: owner,
      });
    }
  }
  for (const jid of groupJids) {
    const owner = groupOwners.get(jid);
    if (owner) {
      conflicts.push({
        kind: "group",
        value: jid,
        existingProjectId: owner,
      });
    }
  }
  return conflicts;
}

export async function upsertRouting(
  pool: Pool,
  projectId: string,
  input: {
    allowedPhones: string[];
    groups: Array<{ jid: string; label?: string; enabled?: boolean }>;
  },
): Promise<RoutingSnapshot> {
  const phones = normalizePhones(input.allowedPhones);
  const groups = input.groups.map((g) => ({
    jid: g.jid.trim(),
    label: g.label,
    enabled: g.enabled !== false,
  }));
  const enabledJids = groups.filter((g) => g.enabled).map((g) => g.jid);

  const conflicts = await findRoutingConflicts(
    pool,
    projectId,
    phones,
    enabledJids,
  );
  if (conflicts.length > 0) {
    throw new HttpError(
      409,
      "routing_conflict",
      "Phone or group already bound to another active project",
      { conflicts },
    );
  }

  const result = await pool.query<RoutingRow>(
    `INSERT INTO routing_snapshots (
       project_id, version, updated_at, allowed_phones, groups
     ) VALUES ($1, 1, now(), $2::jsonb, $3::jsonb)
     ON CONFLICT (project_id) DO UPDATE SET
       version = routing_snapshots.version + 1,
       updated_at = now(),
       allowed_phones = EXCLUDED.allowed_phones,
       groups = EXCLUDED.groups
     RETURNING *`,
    [projectId, JSON.stringify(phones), JSON.stringify(groups)],
  );
  return mapRouting(result.rows[0]!);
}

export async function resolveProjectForInbound(
  pool: Pool,
  input: { chatType: "dm" | "group"; chatId: string; senderPhone?: string | null },
): Promise<string | null> {
  const snapshots = await listActiveRouting(pool);
  if (input.chatType === "group") {
    for (const snap of snapshots) {
      const hit = snap.groups.find(
        (g) => g.enabled && g.jid === input.chatId,
      );
      if (hit) {
        return snap.projectId;
      }
    }
    return null;
  }

  const phone = normalizePhone(input.senderPhone ?? input.chatId);
  if (!phone) {
    return null;
  }
  for (const snap of snapshots) {
    if (snap.allowedPhones.includes(phone)) {
      return snap.projectId;
    }
  }
  return null;
}

export function mergeRoutingForAgent(snapshots: RoutingSnapshot[]) {
  const phones: Record<string, string> = {};
  const groups: Record<string, { projectId: string; label?: string }> = {};
  for (const snap of snapshots) {
    for (const phone of snap.allowedPhones) {
      phones[phone] = snap.projectId;
    }
    for (const g of snap.groups) {
      if (!g.enabled) {
        continue;
      }
      groups[g.jid] = { projectId: snap.projectId, label: g.label };
    }
  }
  return {
    version: snapshots.reduce((max, s) => Math.max(max, s.version), 0),
    updatedAt: new Date().toISOString(),
    phones,
    groups,
    projects: snapshots.map((s) => ({
      projectId: s.projectId,
      version: s.version,
      updatedAt: s.updatedAt,
    })),
  };
}
