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

/** Phase 1 outbound types. `document` / `audio` / `video` reserved for later. */
export const OutboundMessageTypeSchema = z.enum(["text", "image"]);

export const OutboundImageMimeSchema = z.enum([
  "image/jpeg",
  "image/jpg",
  "image/png",
]);

export const TextOutboundPayloadSchema = z.object({
  text: z.string().min(1),
});

export const ImageOutboundPayloadSchema = z.object({
  mediaId: z.string().min(1),
  mimeType: OutboundImageMimeSchema,
  sizeBytes: z.number().int().positive(),
  caption: z.string().max(1024).optional(),
  contractVersion: z.literal(2).optional(),
});

export const OutboundJobSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  to: z.string().min(1),
  type: OutboundMessageTypeSchema,
  priority: z.enum(["conversation", "system", "broadcast"]).optional(),
  payload: z.union([TextOutboundPayloadSchema, ImageOutboundPayloadSchema]),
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

const TextCreateMessageRequestSchema = z.object({
  to: z.string().min(1),
  type: z.literal("text").optional(),
  text: z.string().min(1),
  idempotencyKey: z.string().min(1),
  priority: MessagePrioritySchema.optional().default("system"),
});

const ImageCreateMessageRequestSchema = z.object({
  to: z.string().min(1),
  type: z.literal("image"),
  mediaId: z.string().min(1),
  caption: z.string().max(1024).optional(),
  idempotencyKey: z.string().min(1),
  priority: MessagePrioritySchema.optional().default("system"),
});

/** Text stays the default: omit `type` and send `text` as before. */
export const CreateMessageRequestSchema = z.union([
  ImageCreateMessageRequestSchema,
  TextCreateMessageRequestSchema,
]);

export const UploadOutboundMediaResponseSchema = z.object({
  ok: z.literal(true),
  contractVersion: z.literal(2),
  mediaId: z.string().min(1),
  type: z.enum(["image/jpeg", "image/png"]),
  sizeBytes: z.number().int().positive(),
  expiresAt: z.string().datetime(),
});
