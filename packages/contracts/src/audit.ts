import { z } from 'zod';
import { idSchema, isoDateTimeSchema } from './common';

/**
 * Audit actions use `<context>.<entity>.<verb>` naming so they can be filtered
 * by prefix (e.g. everything under `identity.`).
 */
export const AUDIT_ACTIONS = [
  'identity.user.registered',
  'identity.login.succeeded',
  'identity.login.failed',
  'identity.login.locked',
  'identity.session.revoked',
  'identity.session.reuse_detected',
  'identity.session.organization_switched',
  'identity.password.reset_requested',
  'identity.password.reset',
  'identity.password.changed',
  'identity.password.change_rejected',
  'identity.mfa.setup_started',
  'identity.mfa.enabled',
  'identity.mfa.disabled',
  'identity.mfa.recovery_code_used',
  'identity.mfa.recovery_codes_regenerated',
  'identity.mfa.reset_by_admin',
  'identity.reauth.failed',
  'organizations.organization.created',
  'organizations.organization.updated',
  'organizations.organization.status_changed',
  'organizations.invitation.created',
  'organizations.invitation.revoked',
  'organizations.invitation.accepted',
  'organizations.member.role_changed',
  'organizations.member.removed',
] as const;

export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditLogEntrySchema = z.object({
  id: idSchema,
  action: auditActionSchema,
  actor: z.object({ userId: idSchema, displayName: z.string() }).nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  ipAddress: z.string().nullable(),
  createdAt: isoDateTimeSchema,
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const auditLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.uuid().optional(),
  actionPrefix: z
    .string()
    .regex(/^[a-z_.]+$/)
    .max(64)
    .optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

export const auditLogPageSchema = z.object({
  data: z.array(auditLogEntrySchema),
  nextCursor: z.uuid().nullable(),
});
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;
