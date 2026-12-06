import type { Pool } from "pg";
import { normalizePhone } from "./phone.js";
import { createOrGetJob } from "./repos/jobs.js";
import {
  listEligibleProjectsForPhone,
  type EligibleProject,
} from "./repos/routing.js";
import { setStickyBinding } from "./repos/sticky.js";

export type SwitchCommand =
  | { type: "list" }
  | { type: "code"; code: string };

export type SwitchHandleResult = {
  action: "list" | "bound" | "invalid" | "ignored";
  projectId?: string;
  eligibleProjectIds: string[];
  replyText?: string;
  queued?: boolean;
};

const LIST_ALIASES = new Set(["列表", "list", "ls", "?"]);

/** Parse DM text like `轉#SK11` or `轉#列表`. Returns null if not a switch command. */
export function parseProjectSwitchCommand(
  text: string | null | undefined,
): SwitchCommand | null {
  if (!text) {
    return null;
  }
  const trimmed = text.trim();
  const match = /^轉\s*#\s*(.+)$/u.exec(trimmed);
  if (!match) {
    return null;
  }
  const raw = match[1]!.trim();
  if (!raw) {
    return null;
  }
  if (LIST_ALIASES.has(raw.toLowerCase()) || LIST_ALIASES.has(raw)) {
    return { type: "list" };
  }
  return { type: "code", code: raw };
}

function formatEligibleList(eligible: EligibleProject[]): string {
  if (eligible.length === 0) {
    return "(none)";
  }
  return eligible.map((p) => `• ${p.id} — ${p.name}`).join("\n");
}

export function formatSwitchListReply(eligible: EligibleProject[]): string {
  return [
    "📋 可切換專案 / Available projects:",
    formatEligibleList(eligible),
    "傳送 轉#代碼 切換（例：轉#SK11）。Send 轉#CODE to switch.",
  ].join("\n");
}

export function formatSwitchSuccessReply(project: EligibleProject): string {
  return [
    `✅ 已切換至 ${project.id}（${project.name}）。之後訊息會送到此專案，直到再次傳送 轉#…`,
    `Switched to ${project.id}. Messages stay here until the next 轉#…`,
  ].join("\n");
}

export function formatSwitchInvalidReply(
  code: string,
  eligible: EligibleProject[],
): string {
  const codes = eligible.map((p) => p.id).join(", ") || "(none)";
  return [
    `❌ 無效或無權使用「${code}」。Invalid or unauthorized code.`,
    `可切換 / available: ${codes}`,
    "傳送 轉#列表 查看。Send 轉#列表 for the list.",
  ].join("\n");
}

export function formatNeedsSwitchReply(eligible: EligibleProject[]): string {
  return [
    "⚠ 此號碼可用於多個專案，請先選擇。This number is multi-eligible — pick a project first.",
    formatEligibleList(eligible),
    "傳送 轉#代碼 切換，或 轉#列表。Send 轉#CODE or 轉#列表.",
  ].join("\n");
}

function matchEligible(
  eligible: EligibleProject[],
  code: string,
): EligibleProject | undefined {
  const needle = code.toLowerCase();
  return eligible.find((p) => p.id.toLowerCase() === needle);
}

async function enqueueSystemReply(
  pool: Pool,
  input: {
    projectId: string;
    to: string;
    text: string;
    idempotencyKey: string;
  },
): Promise<boolean> {
  const { created } = await createOrGetJob(pool, {
    projectId: input.projectId,
    idempotencyKey: input.idempotencyKey,
    to: input.to,
    text: input.text,
    priority: "system",
    minReplyDelayMs: 0,
  });
  return created;
}

/**
 * Handle 轉#… in cloud-gateway before webhook forward.
 * Only for phones with ≥1 eligible active project.
 */
export async function handleProjectSwitchCommand(
  pool: Pool,
  input: {
    phone: string;
    command: SwitchCommand;
    eventId: string;
  },
): Promise<SwitchHandleResult> {
  const phone = normalizePhone(input.phone);
  const eligible = await listEligibleProjectsForPhone(pool, phone);
  const eligibleProjectIds = eligible.map((p) => p.id);

  if (eligible.length === 0) {
    return { action: "ignored", eligibleProjectIds: [] };
  }

  const billingProjectId = eligible[0]!.id;

  if (input.command.type === "list") {
    const replyText = formatSwitchListReply(eligible);
    const queued = await enqueueSystemReply(pool, {
      projectId: billingProjectId,
      to: phone,
      text: replyText,
      idempotencyKey: `switch-list:${phone}:${input.eventId}`,
    });
    return {
      action: "list",
      eligibleProjectIds,
      replyText,
      queued,
    };
  }

  const target = matchEligible(eligible, input.command.code);
  if (!target) {
    const replyText = formatSwitchInvalidReply(input.command.code, eligible);
    const queued = await enqueueSystemReply(pool, {
      projectId: billingProjectId,
      to: phone,
      text: replyText,
      idempotencyKey: `switch-invalid:${phone}:${input.eventId}`,
    });
    return {
      action: "invalid",
      eligibleProjectIds,
      replyText,
      queued,
    };
  }

  await setStickyBinding(pool, phone, target.id);
  const replyText = formatSwitchSuccessReply(target);
  const queued = await enqueueSystemReply(pool, {
    projectId: target.id,
    to: phone,
    text: replyText,
    idempotencyKey: `switch-bound:${phone}:${target.id}:${input.eventId}`,
  });
  return {
    action: "bound",
    projectId: target.id,
    eligibleProjectIds,
    replyText,
    queued,
  };
}

/** Multi-eligible DM with no valid sticky: prompt + do not forward. */
export async function enqueueNeedsSwitchPrompt(
  pool: Pool,
  input: { phone: string; eventId: string; eligible: EligibleProject[] },
): Promise<{ replyText: string; queued: boolean; billingProjectId: string }> {
  const phone = normalizePhone(input.phone);
  const replyText = formatNeedsSwitchReply(input.eligible);
  const billingProjectId = input.eligible[0]!.id;
  const queued = await enqueueSystemReply(pool, {
    projectId: billingProjectId,
    to: phone,
    text: replyText,
    idempotencyKey: `switch-need:${phone}:${input.eventId}`,
  });
  return { replyText, queued, billingProjectId };
}

