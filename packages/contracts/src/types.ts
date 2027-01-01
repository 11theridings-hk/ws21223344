import type { z } from "zod";
import type {
  ProjectStatusSchema,
  ProjectSchema,
  GroupBindingSchema,
  RoutingSnapshotSchema,
  OutboundJobStatusSchema,
  OutboundMessageTypeSchema,
  OutboundJobSchema,
  InboundEventSchema,
  HealthResponseSchema,
  MessagePrioritySchema,
  CreateMessageRequestSchema,
  UploadOutboundMediaResponseSchema,
  TextOutboundPayloadSchema,
  ImageOutboundPayloadSchema,
} from "./schemas.js";

export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type GroupBinding = z.infer<typeof GroupBindingSchema>;
export type RoutingSnapshot = z.infer<typeof RoutingSnapshotSchema>;
export type OutboundJobStatus = z.infer<typeof OutboundJobStatusSchema>;
export type OutboundMessageType = z.infer<typeof OutboundMessageTypeSchema>;
export type OutboundJob = z.infer<typeof OutboundJobSchema>;
export type InboundEvent = z.infer<typeof InboundEventSchema>;
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
export type MessagePriority = z.infer<typeof MessagePrioritySchema>;
export type CreateMessageRequest = z.infer<typeof CreateMessageRequestSchema>;
export type UploadOutboundMediaResponse = z.infer<
  typeof UploadOutboundMediaResponseSchema
>;
export type TextOutboundPayload = z.infer<typeof TextOutboundPayloadSchema>;
export type ImageOutboundPayload = z.infer<typeof ImageOutboundPayloadSchema>;
