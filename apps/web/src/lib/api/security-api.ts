import {
  mfaSetupResponseSchema,
  recoveryCodesResponseSchema,
  type ChangePasswordRequest,
  type MfaCodeRequest,
  type MfaReauthRequest,
  type MfaSetupRequest,
  type MfaSetupResponse,
  type RecoveryCodesResponse,
} from '@fpp/contracts';
import type { ApiClient } from './client';

/** Account security: password and two-step verification. Every call needs the current password. */
export function createSecurityApi(client: ApiClient) {
  return {
    /** Starts enrollment. Needs the password, so a stolen access token cannot add a factor. */
    setupMfa(input: MfaSetupRequest): Promise<MfaSetupResponse> {
      return client.request('/v1/auth/mfa/setup', {
        method: 'POST',
        body: input,
        schema: mfaSetupResponseSchema,
      });
    },

    /** Confirms enrollment with a code from the app. The recovery codes come back once. */
    enableMfa(input: MfaCodeRequest): Promise<RecoveryCodesResponse> {
      return client.request('/v1/auth/mfa/enable', {
        method: 'POST',
        body: input,
        schema: recoveryCodesResponseSchema,
      });
    },

    disableMfa: (input: MfaReauthRequest) =>
      client.request<void>('/v1/auth/mfa/disable', { method: 'POST', body: input }),

    regenerateRecoveryCodes(input: MfaReauthRequest): Promise<RecoveryCodesResponse> {
      return client.request('/v1/auth/mfa/recovery-codes', {
        method: 'POST',
        body: input,
        schema: recoveryCodesResponseSchema,
      });
    },

    /** Signs every other device out and keeps this one. */
    changePassword: (input: ChangePasswordRequest) =>
      client.request<void>('/v1/auth/change-password', { method: 'POST', body: input }),
  };
}

export type SecurityApi = ReturnType<typeof createSecurityApi>;
