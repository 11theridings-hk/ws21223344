export type MessagePriority = "conversation" | "system" | "broadcast";

export type PacingConfig = {
  jitterMinMs: number;
  jitterMaxMs: number;
  minReplyDelayMs: number;
  projectRatePerMinute: number;
  globalRatePerHour: number;
  globalRatePerDay: number;
  maxAttempts: number;
  /** Always 1 — global serial send. */
  maxInFlight: 1;
  depthSlowdownEvery: number;
  depthSlowdownMs: number;
  depthSlowdownCapMs: number;
};

export function priorityRank(priority: MessagePriority): number {
  switch (priority) {
    case "conversation":
      return 1;
    case "system":
      return 2;
    case "broadcast":
      return 3;
    default:
      return 2;
  }
}

export function rankToPriority(rank: number): MessagePriority {
  if (rank <= 1) {
    return "conversation";
  }
  if (rank >= 3) {
    return "broadcast";
  }
  return "system";
}

export function loadPacingConfig(
  env: NodeJS.ProcessEnv = process.env,
): PacingConfig {
  const jitterMinMs = Math.max(0, Number(env.JITTER_MIN_MS ?? "2000"));
  const jitterMaxMs = Math.max(
    jitterMinMs,
    Number(env.JITTER_MAX_MS ?? "8000"),
  );
  // Default ≥ jitter min (plan §8.3). Explicit MIN_REPLY_DELAY_MS=0 allowed for CI.
  const minReplyDelayMs =
    env.MIN_REPLY_DELAY_MS !== undefined && env.MIN_REPLY_DELAY_MS !== ""
      ? Math.max(0, Number(env.MIN_REPLY_DELAY_MS))
      : jitterMinMs;

  return {
    jitterMinMs,
    jitterMaxMs,
    minReplyDelayMs,
    projectRatePerMinute: Math.max(
      1,
      Number(env.PROJECT_RATE_PER_MINUTE ?? "15"),
    ),
    globalRatePerHour: Math.max(1, Number(env.GLOBAL_RATE_PER_HOUR ?? "200")),
    globalRatePerDay: Math.max(1, Number(env.GLOBAL_RATE_PER_DAY ?? "1000")),
    maxAttempts: Math.max(1, Number(env.MAX_SEND_ATTEMPTS ?? "5")),
    maxInFlight: 1,
    depthSlowdownEvery: Math.max(
      1,
      Number(env.QUEUE_DEPTH_SLOWDOWN_EVERY ?? "10"),
    ),
    depthSlowdownMs: Math.max(0, Number(env.QUEUE_DEPTH_SLOWDOWN_MS ?? "500")),
    depthSlowdownCapMs: Math.max(
      0,
      Number(env.QUEUE_DEPTH_SLOWDOWN_CAP_MS ?? "5000"),
    ),
  };
}

/** Inclusive random integer delay for inter-send jitter. */
export function randomJitterMs(config: PacingConfig): number {
  const span = config.jitterMaxMs - config.jitterMinMs;
  if (span <= 0) {
    return config.jitterMinMs;
  }
  return config.jitterMinMs + Math.floor(Math.random() * (span + 1));
}

export function depthExtraDelayMs(
  queuedDepth: number,
  config: PacingConfig,
): number {
  if (config.depthSlowdownMs <= 0) {
    return 0;
  }
  const steps = Math.floor(queuedDepth / config.depthSlowdownEvery);
  return Math.min(config.depthSlowdownCapMs, steps * config.depthSlowdownMs);
}

export function retryBackoffSeconds(attempts: number, maxAttempts: number): number {
  // attempts is post-increment count on lease; after fail use it for backoff.
  const exp = Math.min(8, Math.max(0, attempts));
  return Math.min(300, Math.max(5, 2 ** exp * 5));
}

export function shouldDeadLetter(
  attempts: number,
  maxAttempts: number,
): boolean {
  return attempts >= maxAttempts;
}
