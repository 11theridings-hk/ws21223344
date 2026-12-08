import type { AgentConfig } from "./config.js";
import type { GatewayClient } from "./gateway-client.js";
import type { WhatsAppRuntime } from "./wa-client.js";

/**
 * Serial lease → send → ack loop.
 * No bypass send path: outbound only originates from cloud leases.
 */
export function startOutboundLoop(
  config: AgentConfig,
  gateway: GatewayClient,
  wa: WhatsAppRuntime,
): { stop: () => void } {
  let stopped = false;
  let busy = false;

  async function tick(): Promise<void> {
    if (stopped || busy) {
      return;
    }
    const state = wa.getState();
    if (!state.ready && !config.dryRun) {
      return;
    }
    busy = true;
    try {
      const jobs = await gateway.leaseOutbound(config.leaseLimit);
      for (const job of jobs) {
        if (stopped) {
          break;
        }
        const text = job.payload?.text?.trim() || "";
        if (!text) {
          await gateway.ackOutbound(job.id, "failed", "empty_text");
          continue;
        }
        if (config.dryRun) {
          console.log("[outbound] dry-run ack sent", job.id, job.to);
          await gateway.ackOutbound(job.id, "sent");
          continue;
        }
        const result = await wa.sendText(job.to, text);
        if (result.ok) {
          await gateway.ackOutbound(job.id, "sent");
          console.log("[outbound] sent", job.id, job.to);
        } else {
          await gateway.ackOutbound(
            job.id,
            "failed",
            result.error || "send_failed",
          );
          console.warn("[outbound] failed", job.id, result.error);
        }
      }
    } catch (e) {
      console.warn(
        "[outbound] poll error",
        e instanceof Error ? e.message : e,
      );
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => {
    void tick();
  }, config.leasePollIntervalMs);
  void tick();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

export function startHeartbeatLoop(
  config: AgentConfig,
  gateway: GatewayClient,
  wa: WhatsAppRuntime,
): { stop: () => void } {
  let stopped = false;
  let groupsCache: Array<{ jid: string; name?: string }> | null = null;
  let groupsUpdatedAt: string | null = null;
  let lastGroupsRefreshAt = 0;
  let groupsRefreshBusy = false;

  async function refreshGroupsIfDue(): Promise<void> {
    const state = wa.getState();
    if (!state.ready || config.dryRun || groupsRefreshBusy) {
      return;
    }
    const due =
      lastGroupsRefreshAt === 0 ||
      Date.now() - lastGroupsRefreshAt >= config.groupsRefreshMs;
    if (!due) {
      return;
    }
    groupsRefreshBusy = true;
    try {
      const groups = await wa.listKnownGroups();
      groupsCache = groups;
      groupsUpdatedAt = new Date().toISOString();
      lastGroupsRefreshAt = Date.now();
      console.log("[groups] refreshed", groups.length);
    } catch (e) {
      console.warn(
        "[groups] refresh failed",
        e instanceof Error ? e.message : e,
      );
    } finally {
      groupsRefreshBusy = false;
    }
  }

  async function tick(): Promise<void> {
    if (stopped) {
      return;
    }
    await refreshGroupsIfDue();
    const state = wa.getState();
    try {
      await gateway.heartbeat({
        sessionStatus: state.sessionStatus,
        qrNeeded: state.qrNeeded,
        detail: state.lastError || state.me || undefined,
        ...(groupsCache
          ? {
              groups: groupsCache,
              groupsUpdatedAt: groupsUpdatedAt || undefined,
            }
          : {}),
      });
    } catch (e) {
      console.warn(
        "[heartbeat] failed",
        e instanceof Error ? e.message : e,
      );
    }
  }

  const timer = setInterval(() => {
    void tick();
  }, config.heartbeatIntervalMs);
  void tick();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
