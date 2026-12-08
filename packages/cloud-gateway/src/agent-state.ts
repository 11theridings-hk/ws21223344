export type AgentKnownGroup = {
  jid: string;
  name?: string;
};

export type AgentRuntimeState = {
  lastHeartbeatAt: string | null;
  sessionStatus: "connected" | "qr" | "disconnected" | "starting" | null;
  qrNeeded: boolean;
  /** Last groups list reported by local-agent (member chats ending in @g.us). */
  knownGroups: AgentKnownGroup[];
  groupsUpdatedAt: string | null;
};

const state: AgentRuntimeState = {
  lastHeartbeatAt: null,
  sessionStatus: null,
  qrNeeded: false,
  knownGroups: [],
  groupsUpdatedAt: null,
};

export function getAgentState(): AgentRuntimeState {
  return {
    ...state,
    knownGroups: state.knownGroups.map((g) => ({ ...g })),
  };
}

export function recordHeartbeat(
  input: {
    sessionStatus?: AgentRuntimeState["sessionStatus"];
    qrNeeded?: boolean;
    /** When present (including empty), replace the cached known-groups list. */
    groups?: AgentKnownGroup[];
    groupsUpdatedAt?: string;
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
  if (input.groups !== undefined) {
    state.knownGroups = input.groups.map((g) => ({
      jid: g.jid,
      ...(g.name ? { name: g.name } : {}),
    }));
    state.groupsUpdatedAt =
      input.groupsUpdatedAt || at.toISOString();
  }
}
