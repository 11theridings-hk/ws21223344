import type { Pool } from "pg";
import type { PacingConfig } from "../pacing.js";

export type AlertSettings = {
  enabled: boolean;
  resendApiKeySet: boolean;
  /** Plaintext only when writing; never returned after store. */
  resendApiKey?: string;
  fromEmail: string;
  toEmails: string[];
  notifyAgentOffline: boolean;
  notifyQrNeeded: boolean;
  notifyDeadLetter: boolean;
  cooldownMinutes: number;
};

export type StoredAlertSettings = {
  enabled: boolean;
  resendApiKey: string;
  fromEmail: string;
  toEmails: string[];
  notifyAgentOffline: boolean;
  notifyQrNeeded: boolean;
  notifyDeadLetter: boolean;
  cooldownMinutes: number;
};

const DEFAULT_ALERTS: StoredAlertSettings = {
  enabled: false,
  resendApiKey: "",
  fromEmail: "",
  toEmails: [],
  notifyAgentOffline: true,
  notifyQrNeeded: true,
  notifyDeadLetter: true,
  cooldownMinutes: 15,
};

export type PacingPatch = Partial<{
  jitterMinMs: number;
  jitterMaxMs: number;
  minReplyDelayMs: number;
  projectRatePerMinute: number;
  globalRatePerHour: number;
  globalRatePerDay: number;
  maxAttempts: number;
  depthSlowdownEvery: number;
  depthSlowdownMs: number;
  depthSlowdownCapMs: number;
}>;

function normalizePacing(
  base: PacingConfig,
  patch: PacingPatch | Record<string, unknown> | null | undefined,
): PacingConfig {
  const p = (patch ?? {}) as PacingPatch;
  const jitterMinMs = Math.max(
    0,
    Number(p.jitterMinMs ?? base.jitterMinMs),
  );
  const jitterMaxMs = Math.max(
    jitterMinMs,
    Number(p.jitterMaxMs ?? base.jitterMaxMs),
  );
  return {
    jitterMinMs,
    jitterMaxMs,
    minReplyDelayMs: Math.max(
      0,
      Number(p.minReplyDelayMs ?? base.minReplyDelayMs),
    ),
    projectRatePerMinute: Math.max(
      1,
      Number(p.projectRatePerMinute ?? base.projectRatePerMinute),
    ),
    globalRatePerHour: Math.max(
      1,
      Number(p.globalRatePerHour ?? base.globalRatePerHour),
    ),
    globalRatePerDay: Math.max(
      1,
      Number(p.globalRatePerDay ?? base.globalRatePerDay),
    ),
    maxAttempts: Math.max(1, Number(p.maxAttempts ?? base.maxAttempts)),
    maxInFlight: 1,
    depthSlowdownEvery: Math.max(
      1,
      Number(p.depthSlowdownEvery ?? base.depthSlowdownEvery),
    ),
    depthSlowdownMs: Math.max(
      0,
      Number(p.depthSlowdownMs ?? base.depthSlowdownMs),
    ),
    depthSlowdownCapMs: Math.max(
      0,
      Number(p.depthSlowdownCapMs ?? base.depthSlowdownCapMs),
    ),
  };
}

async function getJson(
  pool: Pool,
  key: string,
): Promise<Record<string, unknown> | null> {
  const result = await pool.query<{ value: unknown }>(
    `SELECT value FROM gateway_settings WHERE key = $1`,
    [key],
  );
  const value = result.rows[0]?.value;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

async function putJson(
  pool: Pool,
  key: string,
  value: unknown,
): Promise<void> {
  await pool.query(
    `INSERT INTO gateway_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

export async function loadPacingOverrides(
  pool: Pool,
  envDefaults: PacingConfig,
): Promise<PacingConfig> {
  const stored = await getJson(pool, "pacing");
  return normalizePacing(envDefaults, stored);
}

export async function savePacingOverrides(
  pool: Pool,
  envDefaults: PacingConfig,
  patch: PacingPatch,
): Promise<PacingConfig> {
  const current = await loadPacingOverrides(pool, envDefaults);
  const next = normalizePacing(current, patch);
  const { maxInFlight: _ignored, ...persistable } = next;
  await putJson(pool, "pacing", persistable);
  return next;
}

export function publicAlertSettings(
  stored: StoredAlertSettings,
): AlertSettings {
  return {
    enabled: stored.enabled,
    resendApiKeySet: Boolean(stored.resendApiKey),
    fromEmail: stored.fromEmail,
    toEmails: stored.toEmails,
    notifyAgentOffline: stored.notifyAgentOffline,
    notifyQrNeeded: stored.notifyQrNeeded,
    notifyDeadLetter: stored.notifyDeadLetter,
    cooldownMinutes: stored.cooldownMinutes,
  };
}

export async function loadAlertSettings(
  pool: Pool,
): Promise<StoredAlertSettings> {
  const stored = await getJson(pool, "alerts");
  if (!stored) {
    return { ...DEFAULT_ALERTS };
  }
  const toEmails = Array.isArray(stored.toEmails)
    ? stored.toEmails.filter((e): e is string => typeof e === "string")
    : DEFAULT_ALERTS.toEmails;
  return {
    enabled: Boolean(stored.enabled),
    resendApiKey:
      typeof stored.resendApiKey === "string"
        ? stored.resendApiKey
        : DEFAULT_ALERTS.resendApiKey,
    fromEmail:
      typeof stored.fromEmail === "string"
        ? stored.fromEmail
        : DEFAULT_ALERTS.fromEmail,
    toEmails,
    notifyAgentOffline:
      stored.notifyAgentOffline === undefined
        ? DEFAULT_ALERTS.notifyAgentOffline
        : Boolean(stored.notifyAgentOffline),
    notifyQrNeeded:
      stored.notifyQrNeeded === undefined
        ? DEFAULT_ALERTS.notifyQrNeeded
        : Boolean(stored.notifyQrNeeded),
    notifyDeadLetter:
      stored.notifyDeadLetter === undefined
        ? DEFAULT_ALERTS.notifyDeadLetter
        : Boolean(stored.notifyDeadLetter),
    cooldownMinutes: Math.max(
      1,
      Number(stored.cooldownMinutes ?? DEFAULT_ALERTS.cooldownMinutes),
    ),
  };
}

export type AlertPatch = Partial<{
  enabled: boolean;
  resendApiKey: string | null;
  fromEmail: string;
  toEmails: string[];
  notifyAgentOffline: boolean;
  notifyQrNeeded: boolean;
  notifyDeadLetter: boolean;
  cooldownMinutes: number;
}>;

export async function saveAlertSettings(
  pool: Pool,
  patch: AlertPatch,
): Promise<StoredAlertSettings> {
  const current = await loadAlertSettings(pool);
  const next: StoredAlertSettings = {
    ...current,
    enabled: patch.enabled ?? current.enabled,
    fromEmail:
      patch.fromEmail !== undefined ? patch.fromEmail.trim() : current.fromEmail,
    toEmails: patch.toEmails ?? current.toEmails,
    notifyAgentOffline: patch.notifyAgentOffline ?? current.notifyAgentOffline,
    notifyQrNeeded: patch.notifyQrNeeded ?? current.notifyQrNeeded,
    notifyDeadLetter: patch.notifyDeadLetter ?? current.notifyDeadLetter,
    cooldownMinutes: Math.max(
      1,
      Number(patch.cooldownMinutes ?? current.cooldownMinutes),
    ),
    resendApiKey: current.resendApiKey,
  };
  if (patch.resendApiKey === null) {
    next.resendApiKey = "";
  } else if (
    typeof patch.resendApiKey === "string" &&
    patch.resendApiKey.trim()
  ) {
    next.resendApiKey = patch.resendApiKey.trim();
  }
  await putJson(pool, "alerts", next);
  return next;
}

export async function recentlyAlerted(
  pool: Pool,
  kind: string,
  cooldownMinutes: number,
): Promise<boolean> {
  const result = await pool.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM alert_log
     WHERE kind = $1 AND sent_at >= now() - make_interval(mins => $2)`,
    [kind, cooldownMinutes],
  );
  return Number(result.rows[0]?.c ?? 0) > 0;
}

export async function recordAlert(
  pool: Pool,
  kind: string,
  detail: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO alert_log (kind, detail) VALUES ($1, $2)`,
    [kind, detail],
  );
}
