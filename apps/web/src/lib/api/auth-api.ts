import {
  accessTokenResponseSchema,
  invitationPreviewSchema,
  loginResponseSchema,
  meResponseSchema,
  type AcceptInvitationRequest,
  type ForgotPasswordRequest,
  type InvitationPreview,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type MfaRecoveryLoginRequest,
  type RegisterRequest,
  type ResetPasswordRequest,
  type VerifyMfaLoginRequest,
} from '@fpp/contracts';
import type { ApiClient } from './client';

/**
 * Authentication endpoints. Calls that complete a sign-in store the access token on the
 * client; the refresh token never reaches JavaScript, the browser keeps it as a cookie.
 */
export function createAuthApi(client: ApiClient) {
  async function startSession(path: string, body: unknown): Promise<void> {
    const response = await client.request(path, {
      method: 'POST',
      body,
      auth: false,
      schema: accessTokenResponseSchema,
    });
    client.setAccessToken(response.accessToken);
  }

  return {
    /** Creates the account and organization, and signs the new user in. */
    register: (input: RegisterRequest) => startSession('/v1/auth/register', input),

    /**
     * Returns MFA_REQUIRED, with a short-lived challenge token, when the account has a second
     * factor; no session exists until that challenge is completed.
     */
    async login(input: LoginRequest): Promise<LoginResponse> {
      const response = await client.request('/v1/auth/login', {
        method: 'POST',
        body: input,
        auth: false,
        schema: loginResponseSchema,
      });
      if (response.status === 'AUTHENTICATED') client.setAccessToken(response.accessToken);
      return response;
    },

    verifyMfa: (input: VerifyMfaLoginRequest) => startSession('/v1/auth/mfa/verify', input),

    recoverWithCode: (input: MfaRecoveryLoginRequest) =>
      startSession('/v1/auth/mfa/recovery', input),

    /**
     * The local token is dropped only once the server confirms. If the request fails the session
     * still exists on the server and in the cookie, so pretending to be signed out would let the
     * next page load quietly sign the user back in.
     */
    async logout(): Promise<void> {
      await client.request('/v1/auth/logout', { method: 'POST', auth: false });
      client.setAccessToken(null);
    },

    /** Always succeeds (202), whether or not the account exists. */
    forgotPassword: (input: ForgotPasswordRequest) =>
      client.request<void>('/v1/auth/forgot-password', {
        method: 'POST',
        body: input,
        auth: false,
      }),

    /** Does not sign in: the user returns to the login screen with the new password. */
    resetPassword: (input: ResetPasswordRequest) =>
      client.request<void>('/v1/auth/reset-password', {
        method: 'POST',
        body: input,
        auth: false,
      }),

    previewInvitation(token: string): Promise<InvitationPreview> {
      return client.request(`/v1/invitations/preview?token=${encodeURIComponent(token)}`, {
        auth: false,
        schema: invitationPreviewSchema,
      });
    },

    /** Does not sign in either: an invitation must never skip an existing account's MFA. */
    acceptInvitation: (input: AcceptInvitationRequest) =>
      client.request<void>('/v1/invitations/accept', {
        method: 'POST',
        body: input,
        auth: false,
      }),

    me(): Promise<MeResponse> {
      return client.request('/v1/me', { schema: meResponseSchema });
    },
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
