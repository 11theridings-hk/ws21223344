import type { Pool } from "pg";
import type { PacingConfig } from "./pacing.js";
import {
  loadAlertSettings,
  loadPacingOverrides,
  publicAlertSettings,
  saveAlertSettings,
  savePacingOverrides,
  type AlertPatch,
  type AlertSettings,
  type PacingPatch,
  type StoredAlertSettings,
} from "./repos/settings.js";

let envPacingDefaults: PacingConfig | null = null;
let effectivePacing: PacingConfig | null = null;
let storedAlerts: StoredAlertSettings | null = null;

export async function initRuntimeSettings(
  pool: Pool,
  envDefaults: PacingConfig,
): Promise<void> {
  envPacingDefaults = envDefaults;
  effectivePacing = await loadPacingOverrides(pool, envDefaults);
  storedAlerts = await loadAlertSettings(pool);
}

export function getEffectivePacing(): PacingConfig {
  if (!effectivePacing) {
    throw new Error("runtime settings not initialized");
  }
  return effectivePacing;
}

export function getPublicAlerts(): AlertSettings {
  if (!storedAlerts) {
    throw new Error("runtime settings not initialized");
  }
  return publicAlertSettings(storedAlerts);
}

export function getStoredAlerts(): StoredAlertSettings {
  if (!storedAlerts) {
    throw new Error("runtime settings not initialized");
  }
  return storedAlerts;
}

export async function applyPacingPatch(
  pool: Pool,
  patch: PacingPatch,
): Promise<PacingConfig> {
  if (!envPacingDefaults) {
    throw new Error("runtime settings not initialized");
  }
  effectivePacing = await savePacingOverrides(pool, envPacingDefaults, patch);
  return effectivePacing;
}

export async function applyAlertPatch(
  pool: Pool,
  patch: AlertPatch,
): Promise<AlertSettings> {
  storedAlerts = await saveAlertSettings(pool, patch);
  return publicAlertSettings(storedAlerts);
}

export function pacingSourceNote(): string {
  return "Effective pacing merges DB overrides (admin) over process env defaults.";
}
