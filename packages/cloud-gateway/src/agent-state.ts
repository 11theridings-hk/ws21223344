export type AgentRuntimeState = {
  lastHeartbeatAt: string | null;
};

const state: AgentRuntimeState = {
  lastHeartbeatAt: null,
};

/** Phase 0 stub: heartbeat endpoint arrives in Phase 1. */
export function getAgentState(): AgentRuntimeState {
  return state;
}

export function recordHeartbeat(at: Date = new Date()): void {
  state.lastHeartbeatAt = at.toISOString();
}
