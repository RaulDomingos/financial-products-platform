import { z } from 'zod';
import { organizationRoleSchema } from './authorization';
import {
  displayNameSchema,
  emailSchema,
  idSchema,
  isoDateTimeSchema,
  opaqueTokenSchema,
  passwordSchema,
} from './common';
import { organizationNameSchema } from './identity';

export const ORGANIZATION_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export const organizationStatusSchema = z.enum(ORGANIZATION_STATUSES);
export type OrganizationStatus = z.infer<typeof organizationStatusSchema>;

/** ISO 4217 codes supported by the fictional market data. */
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'BRL'] as const;
export const currencySchema = z.enum(CURRENCIES);

/** True when the runtime recognises the name as an IANA time zone (for example Europe/Lisbon or UTC). */
export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Reports and schedules are computed in the organization's time zone, so it must be a real one. */
export const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, 'Must be a valid IANA time zone, e.g. Europe/Lisbon');

export const organizationSettingsSchema = z.object({
  baseCurrency: currencySchema,
  timezone: timezoneSchema,
});
export type OrganizationSettings = z.infer<typeof organizationSettingsSchema>;

export const organizationSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  status: organizationStatusSchema,
  settings: organizationSettingsSchema,
  createdAt: isoDateTimeSchema,
});
export type Organization = z.infer<typeof organizationSchema>;

export const updateOrganizationRequestSchema = z
  .object({
    name: organizationNameSchema.optional(),
    settings: organizationSettingsSchema.partial().optional(),
  })
  .refine((body) => body.name !== undefined || body.settings !== undefined, {
    message: 'At least one field must be provided',
  });
export type UpdateOrganizationRequest = z.infer<typeof updateOrganizationRequestSchema>;

// -------------------------------------------------------------------- members

export const memberSchema = z.object({
  userId: idSchema,
  email: z.string(),
  displayName: z.string(),
  role: organizationRoleSchema,
  joinedAt: isoDateTimeSchema,
});
export type Member = z.infer<typeof memberSchema>;

export const updateMemberRoleRequestSchema = z.object({
  role: organizationRoleSchema,
});
export type UpdateMemberRoleRequest = z.infer<typeof updateMemberRoleRequestSchema>;

// ---------------------------------------------------------------- invitations

export const INVITATION_STATUSES = ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'] as const;
export const invitationStatusSchema = z.enum(INVITATION_STATUSES);
export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

export const createInvitationRequestSchema = z.object({
  email: emailSchema,
  role: organizationRoleSchema,
});
export type CreateInvitationRequest = z.infer<typeof createInvitationRequestSchema>;

export const invitationSchema = z.object({
  id: idSchema,
  email: z.string(),
  role: organizationRoleSchema,
  status: invitationStatusSchema,
  invitedBy: z.object({ userId: idSchema, displayName: z.string() }),
  expiresAt: isoDateTimeSchema,
  createdAt: isoDateTimeSchema,
});
export type Invitation = z.infer<typeof invitationSchema>;

/** Public, unauthenticated view of an invitation, shown on the acceptance page. */
export const invitationPreviewSchema = z.object({
  organizationName: z.string(),
  email: z.string(),
  role: organizationRoleSchema,
  expiresAt: isoDateTimeSchema,
  /** Whether the invited email already has an account (accept with existing password). */
  accountExists: z.boolean(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

export const invitationTokenQuerySchema = z.object({
  token: opaqueTokenSchema,
});

export const acceptInvitationRequestSchema = z.object({
  token: opaqueTokenSchema,
  /** Required only when creating a new account. */
  displayName: displayNameSchema.optional(),
  password: z.string().min(1).max(128),
});
export type AcceptInvitationRequest = z.infer<typeof acceptInvitationRequestSchema>;

/** Validates the password policy for new accounts created through an invitation. */
export const newAccountPasswordSchema = passwordSchema;

// ---------------------------------------------------------- platform administration

export const adminOrganizationSchema = organizationSchema.extend({
  memberCount: z.number().int().nonnegative(),
});
export type AdminOrganization = z.infer<typeof adminOrganizationSchema>;

export const adminOrganizationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: idSchema.optional(),
  status: organizationStatusSchema.optional(),
});
export type AdminOrganizationsQuery = z.infer<typeof adminOrganizationsQuerySchema>;

export const adminOrganizationsPageSchema = z.object({
  data: z.array(adminOrganizationSchema),
  nextCursor: idSchema.nullable(),
});
export type AdminOrganizationsPage = z.infer<typeof adminOrganizationsPageSchema>;

export const updateOrganizationStatusRequestSchema = z.object({
  status: organizationStatusSchema,
});
export type UpdateOrganizationStatusRequest = z.infer<typeof updateOrganizationStatusRequestSchema>;
