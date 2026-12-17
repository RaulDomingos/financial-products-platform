import { z } from 'zod';
import { PERMISSIONS, organizationRoleSchema } from './authorization';
import { displayNameSchema, idSchema, isoDateTimeSchema } from './common';

export const membershipSummarySchema = z.object({
  organizationId: idSchema,
  organizationName: z.string(),
  organizationSlug: z.string(),
  role: organizationRoleSchema,
});
export type MembershipSummary = z.infer<typeof membershipSummarySchema>;

/** Everything the web app needs to render the shell for the signed-in user. */
export const meResponseSchema = z.object({
  user: z.object({
    id: idSchema,
    email: z.string(),
    displayName: z.string(),
    isPlatformAdmin: z.boolean(),
    mfaEnabled: z.boolean(),
    createdAt: isoDateTimeSchema,
  }),
  activeOrganization: membershipSummarySchema.nullable(),
  permissions: z.array(z.enum(PERMISSIONS)),
  memberships: z.array(membershipSummarySchema),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const updateProfileRequestSchema = z.object({
  displayName: displayNameSchema,
});
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;
