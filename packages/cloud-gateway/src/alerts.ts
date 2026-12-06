import type { Pool } from "pg";
import { getAgentState } from "./agent-state.js";
import { recentlyAlerted, recordAlert } from "./repos/settings.js";
import { getStoredAlerts } from "./runtime-settings.js";

const HEARTBEAT_STALE_MS = 60_000;

async function sendResendEmail(input: {
  apiKey: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: input.from,
        to: input.to,
        subject: input.subject,
        text: input.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, error: `resend_${res.status}:${body.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "resend_failed",
    };
  }
}

async function maybeSend(
  pool: Pool,
  kind: string,
  subject: string,
  text: string,
): Promise<void> {
  const alerts = getStoredAlerts();
  if (!alerts.enabled) {
    return;
  }
  if (!alerts.resendApiKey || !alerts.fromEmail || alerts.toEmails.length === 0) {
    return;
  }
  if (await recentlyAlerted(pool, kind, alerts.cooldownMinutes)) {
    return;
  }
  const result = await sendResendEmail({
    apiKey: alerts.resendApiKey,
    from: alerts.fromEmail,
    to: alerts.toEmails,
    subject,
    text,
  });
  if (result.ok) {
    await recordAlert(pool, kind, text);
  } else {
    // eslint-disable-next-line no-console
    console.warn("[alerts] send failed", kind, result.error);
  }
}

export async function evaluateAlerts(pool: Pool): Promise<void> {
  const alerts = getStoredAlerts();
  if (!alerts.enabled) {
    return;
  }

  const agent = getAgentState();
  const connected =
    agent.lastHeartbeatAt !== null &&
    Date.now() - Date.parse(agent.lastHeartbeatAt) < HEARTBEAT_STALE_MS;

  if (alerts.notifyAgentOffline && !connected) {
    await maybeSend(
      pool,
      "agent_offline",
      "[WA Gateway] Agent offline / heartbeat stale",
      `Local agent heartbeat is stale or missing.\nlastHeartbeatAt=${agent.lastHeartbeatAt ?? "null"}\nsessionStatus=${agent.sessionStatus ?? "null"}`,
    );
  }

  if (alerts.notifyQrNeeded && (agent.qrNeeded || agent.sessionStatus === "qr")) {
    await maybeSend(
      pool,
      "qr_needed",
      "[WA Gateway] QR / re-pair needed",
      `Agent reports QR needed or sessionStatus=qr.\nlastHeartbeatAt=${agent.lastHeartbeatAt ?? "null"}`,
    );
  }

  if (alerts.notifyDeadLetter) {
    const dead = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM outbound_jobs WHERE status = 'dead'`,
    );
    const count = Number(dead.rows[0]?.c ?? 0);
    if (count > 0) {
      await maybeSend(
        pool,
        "dead_letter",
        "[WA Gateway] Dead-letter jobs present",
        `outbound_jobs with status=dead: ${count}. Inspect admin Overview / metrics.`,
      );
    }
  }
}

/** Immediate hooks from request paths (still respect cooldown). */
export async function notifyAlertEvent(
  pool: Pool,
  kind: "qr_needed" | "agent_offline" | "dead_letter",
  detail: string,
): Promise<void> {
  const alerts = getStoredAlerts();
  if (!alerts.enabled) {
    return;
  }
  if (kind === "qr_needed" && !alerts.notifyQrNeeded) return;
  if (kind === "agent_offline" && !alerts.notifyAgentOffline) return;
  if (kind === "dead_letter" && !alerts.notifyDeadLetter) return;

  const titles: Record<typeof kind, string> = {
    qr_needed: "[WA Gateway] QR / re-pair needed",
    agent_offline: "[WA Gateway] Agent offline",
    dead_letter: "[WA Gateway] Job dead-lettered",
  };
  await maybeSend(pool, kind, titles[kind], detail);
}

export function startAlertWatcher(pool: Pool, intervalMs = 30_000): NodeJS.Timeout {
  const tick = () => {
    void evaluateAlerts(pool).catch((err) => {
      // eslint-disable-next-line no-console
      console.warn("[alerts] evaluate failed", err);
    });
  };
  tick();
  return setInterval(tick, intervalMs);
}
