export type AgentRuntimeState = {
  lastHeartbeatAt: string | null;
  sessionStatus: "connected" | "qr" | "disconnected" | "starting" | null;
  qrNeeded: boolean;
};

const state: AgentRuntimeState = {
  lastHeartbeatAt: null,
  sessionStatus: null,
  qrNeeded: false,
};

export function getAgentState(): AgentRuntimeState {
  return state;
}

export function recordHeartbeat(
  input: {
    sessionStatus?: AgentRuntimeState["sessionStatus"];
    qrNeeded?: boolean;
  } = {},
  at: Date = new Date(),
): void {
  state.lastHeartbeatAt = at.toISOString();
  if (input.sessionStatus) {
    state.sessionStatus = input.sessionStatus;
  }
  if (typeof input.qrNeeded === "boolean") {
    state.qrNeeded = input.qrNeeded;
  }
}
