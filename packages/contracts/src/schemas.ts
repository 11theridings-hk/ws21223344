import { z } from "zod";

export const ProjectStatusSchema = z.enum(["active", "paused", "revoked"]);

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tokenHash: z.string().min(1),
  inboundWebhookUrl: z.string().url(),
  inboundWebhookSecret: z.string().min(1),
  status: ProjectStatusSchema,
  rateLimitPerMinute: z.number().int().positive().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const GroupBindingSchema = z.object({
  jid: z.string().min(1),
  label: z.string().optional(),
  enabled: z.boolean().default(true),
});

export const RoutingSnapshotSchema = z.object({
  projectId: z.string().min(1),
  version: z.number().int().nonnegative(),
  updatedAt: z.string().datetime(),
  allowedPhones: z.array(z.string().min(1)),
  groups: z.array(GroupBindingSchema),
});

export const OutboundJobStatusSchema = z.enum([
  "queued",
  "leased",
  "sent",
  "failed",
  "dead",
]);

export const OutboundMessageTypeSchema = z.enum(["text"]);

export const OutboundJobSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  to: z.string().min(1),
  type: OutboundMessageTypeSchema,
  priority: z.enum(["conversation", "system", "broadcast"]).optional(),
  payload: z.object({
    text: z.string().min(1),
  }),
  status: OutboundJobStatusSchema,
  attempts: z.number().int().nonnegative(),
  availableAt: z.string().datetime(),
  sentAt: z.string().datetime().nullable().optional(),
  error: z.string().nullable().optional(),
});

export const InboundEventSchema = z.object({
  eventId: z.string().min(1),
  projectId: z.string().min(1),
  chatType: z.enum(["dm", "group"]),
  chatId: z.string().min(1),
  senderPhone: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  timestamp: z.string().datetime(),
  raw: z.unknown().optional(),
});

export const HealthResponseSchema = z.object({
  ok: z.boolean(),
  service: z.literal("cloud-gateway"),
  version: z.string(),
  queueBackend: z.enum(["postgres", "redis"]),
  gateway: z.object({
    status: z.enum(["up", "degraded", "down"]),
  }),
  agent: z.object({
    connected: z.boolean(),
    lastHeartbeatAt: z.string().datetime().nullable(),
  }),
  database: z.object({
    ok: z.boolean(),
  }),
  time: z.string().datetime(),
});

export const MessagePrioritySchema = z.enum([
  "conversation",
  "system",
  "broadcast",
]);

export const CreateMessageRequestSchema = z.object({
  to: z.string().min(1),
  text: z.string().min(1),
  idempotencyKey: z.string().min(1),
  priority: MessagePrioritySchema.optional().default("system"),
});
