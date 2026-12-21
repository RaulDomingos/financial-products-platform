import {
  meResponseSchema,
  sessionSummarySchema,
  type MeResponse,
  type SessionSummary,
} from '@fpp/contracts';
import { z } from 'zod';
import type { ApiClient } from './client';

/** The signed-in user's own devices, and which organization they are acting in. */
export function createSessionsApi(client: ApiClient) {
  return {
    list(): Promise<SessionSummary[]> {
      return client.request('/v1/auth/sessions', { schema: z.array(sessionSummarySchema) });
    },

    /** Signs one of the user's other devices out. The server answers 404 for anything that is not theirs. */
    revoke: (sessionId: string) =>
      client.request<void>(`/v1/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      }),

    /** Signs out every device except this one. */
    revokeOthers: () => client.request<void>('/v1/auth/sessions/revoke-others', { method: 'POST' }),

    /** Changes the organization this session acts in; the answer is the refreshed profile. */
    switchOrganization(organizationId: string): Promise<MeResponse> {
      return client.request('/v1/auth/switch-organization', {
        method: 'POST',
        body: { organizationId },
        schema: meResponseSchema,
      });
    },
  };
}

export type SessionsApi = ReturnType<typeof createSessionsApi>;
