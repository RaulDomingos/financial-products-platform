import { z } from 'zod';

export const idSchema = z.uuid();

/** Emails are compared case-insensitively, so they are normalized at the boundary. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Must be a valid email address' }).max(254));

/**
 * NIST SP 800-63B: favor length over composition rules. The upper bound keeps
 * Argon2 hashing cost predictable and blocks oversized-payload DoS attempts.
 */
export const passwordSchema = z
  .string()
  .min(12, 'Must be at least 12 characters')
  .max(128, 'Must be at most 128 characters');

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, 'Must be at least 2 characters')
  .max(80, 'Must be at most 80 characters');

export const isoDateTimeSchema = z.iso.datetime({ offset: true });

/** Opaque, URL-safe random tokens (invitations, password reset). */
export const opaqueTokenSchema = z
  .string()
  .min(32)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/, 'Malformed token');

/** Six-digit TOTP code (RFC 6238). */
export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Must be a 6-digit code');

/** RFC 9457 Problem Details returned by every API error. */
export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string().optional(),
  requestId: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;
