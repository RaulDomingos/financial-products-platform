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

export const organizationNameSchema = z.string().trim().min(2).max(120);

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
  password: z.string().min(1).max(128),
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
