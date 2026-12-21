import { z } from 'zod';
import {
  displayNameSchema,
  emailSchema,
  idSchema,
  isoDateTimeSchema,
  opaqueTokenSchema,
  passwordSchema,
  totpCodeSchema,
} from './common';

export const organizationNameSchema = z
  .string()
  .trim()
  .min(2, 'Must be at least 2 characters')
  .max(120, 'Must be at most 120 characters');

// ---------------------------------------------------------------- registration

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  organizationName: organizationNameSchema,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

// ----------------------------------------------------------------------- login

export const loginRequestSchema = z.object({
  email: emailSchema,
  // Login does not re-apply the length policy: an old password that predates a
  // policy change must still be able to authenticate.
  password: z.string().min(1, 'Enter your password').max(128, 'Must be at most 128 characters'),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** Access token issued after full authentication. The refresh token travels in an HttpOnly cookie. */
export const accessTokenResponseSchema = z.object({
  status: z.literal('AUTHENTICATED'),
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
});
export type AccessTokenResponse = z.infer<typeof accessTokenResponseSchema>;

/** Password accepted, but the account has MFA enabled: a short-lived challenge must be completed. */
export const mfaChallengeResponseSchema = z.object({
  status: z.literal('MFA_REQUIRED'),
  mfaToken: z.string(),
  expiresIn: z.number().int().positive(),
});
export type MfaChallengeResponse = z.infer<typeof mfaChallengeResponseSchema>;

export const loginResponseSchema = z.discriminatedUnion('status', [
  accessTokenResponseSchema,
  mfaChallengeResponseSchema,
]);
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const verifyMfaLoginRequestSchema = z.object({
  mfaToken: z.string().min(1).max(2048),
  code: totpCodeSchema,
});
export type VerifyMfaLoginRequest = z.infer<typeof verifyMfaLoginRequestSchema>;

// ------------------------------------------------------------------- sessions

export const switchOrganizationRequestSchema = z.object({
  organizationId: idSchema,
});
export type SwitchOrganizationRequest = z.infer<typeof switchOrganizationRequestSchema>;

export const sessionSummarySchema = z.object({
  id: idSchema,
  userAgent: z.string().nullable(),
  ipAddress: z.string().nullable(),
  createdAt: isoDateTimeSchema,
  lastUsedAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  current: z.boolean(),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

// ---------------------------------------------------------- password recovery

export const forgotPasswordRequestSchema = z.object({
  email: emailSchema,
});
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  token: opaqueTokenSchema,
  newPassword: passwordSchema,
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

// ------------------------------------------------------------------------ MFA

export const mfaSetupResponseSchema = z.object({
  /** Base32 secret for manual entry in an authenticator app. */
  secret: z.string(),
  /** otpauth:// URI to render as a QR code. */
  otpauthUrl: z.string(),
});
export type MfaSetupResponse = z.infer<typeof mfaSetupResponseSchema>;

export const mfaCodeRequestSchema = z.object({
  code: totpCodeSchema,
});
export type MfaCodeRequest = z.infer<typeof mfaCodeRequestSchema>;

/** Starting enrollment re-authenticates with the password: a stolen access token must not add a factor. */
export const mfaSetupRequestSchema = z.object({
  currentPassword: z.string().min(1).max(128),
});
export type MfaSetupRequest = z.infer<typeof mfaSetupRequestSchema>;

/** Disabling MFA or regenerating recovery codes needs both the password and a current code. */
export const mfaReauthRequestSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  code: totpCodeSchema,
});
export type MfaReauthRequest = z.infer<typeof mfaReauthRequestSchema>;

/**
 * Recovery codes are 12 characters in two groups of six, from an alphabet
 * without look-alikes (no 0, 1, I or O). The dash is optional and case is
 * ignored when the code is checked.
 */
export const recoveryCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-HJ-NP-Za-hj-np-z2-9]{6}-?[A-HJ-NP-Za-hj-np-z2-9]{6}$/, 'Malformed recovery code');

export const mfaRecoveryLoginRequestSchema = z.object({
  mfaToken: z.string().min(1).max(2048),
  recoveryCode: recoveryCodeSchema,
});
export type MfaRecoveryLoginRequest = z.infer<typeof mfaRecoveryLoginRequestSchema>;

export const RECOVERY_CODE_COUNT = 10;

/**
 * A platform administrator resetting someone else's MFA must say why (ADR-010).
 * The reason is stored in the audit log and read by the user's organization
 * administrators and by whoever reviews the action later, so it has a floor
 * that rules out "x" and a ceiling that keeps the log row small.
 */
export const mfaResetReasonSchema = z.string().trim().min(10).max(500);

export const adminResetMfaRequestSchema = z.object({
  reason: mfaResetReasonSchema,
});
export type AdminResetMfaRequest = z.infer<typeof adminResetMfaRequestSchema>;

/** Shown exactly once, when MFA is enabled or the codes are regenerated. */
export const recoveryCodesResponseSchema = z.object({
  recoveryCodes: z.array(z.string()).length(RECOVERY_CODE_COUNT),
});
export type RecoveryCodesResponse = z.infer<typeof recoveryCodesResponseSchema>;
