'use client';

import type { MeResponse } from '@fpp/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { webApi, type WebApi } from '@/lib/api';

export const SESSION_KEY = ['session'] as const;

/**
 * loading      working out whether the browser holds a session
 * signed-out   no session
 * signed-in    session, with the signed-in user's profile loaded
 * unavailable  could not find out (server unreachable or failing); says nothing about the session
 */
export type AuthStatus = 'loading' | 'signed-out' | 'signed-in' | 'unavailable';

export interface AuthContextValue {
  status: AuthStatus;
  me: MeResponse | undefined;
  /** Why the session could not be determined, when status is "unavailable". */
  error: Error | null;
  api: WebApi;
  /** Asks again after "unavailable". */
  retry: () => Promise<void>;
  /** Call once a login, registration or MFA step has stored the access token. */
  completeSignIn: () => Promise<void>;
  /** Reloads the profile, for example after switching organization or changing MFA. */
  reloadMe: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Acts in another organization. Everything cached for the previous one is discarded. */
  switchOrganization: (organizationId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error('useAuth must be used inside <AuthProvider>.');
  return value;
}

/**
 * Owns the answer to "who is signed in". On load it trades the HttpOnly refresh cookie for an
 * access token (kept in memory only, ADR-011), then loads the profile. Everything else in the app
 * reads this instead of asking the API itself.
 */
export function AuthProvider({ children, api = webApi }: { children: ReactNode; api?: WebApi }) {
  const queryClient = useQueryClient();

  const session = useQuery({
    queryKey: SESSION_KEY,
    queryFn: async (): Promise<MeResponse | null> => {
      // After a login the token is already there; a page load starts without one.
      if (api.client.getAccessToken() === null && !(await api.client.refresh())) return null;
      return api.auth.me();
    },
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  /** Forget everything cached for the previous user, then record that nobody is signed in. */
  const clearSession = useCallback(() => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
    queryClient.setQueryData(SESSION_KEY, null);
  }, [queryClient]);

  // A request somewhere proved the session is gone (revoked elsewhere, account disabled).
  useEffect(() => api.client.onSessionExpired(clearSession), [api, clearSession]);

  const reloadMe = useCallback(async () => {
    await queryClient.refetchQueries({ queryKey: SESSION_KEY });
  }, [queryClient]);

  const signOut = useCallback(async () => {
    await api.auth.logout();
    clearSession();
  }, [api, clearSession]);

  const switchOrganization = useCallback(
    async (organizationId: string) => {
      const me = await api.sessions.switchOrganization(organizationId);
      // Members, invitations and audit entries belong to the organization just left.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
      queryClient.setQueryData(SESSION_KEY, me);
    },
    [api, queryClient],
  );

  const status: AuthStatus = session.isPending
    ? 'loading'
    : session.isError
      ? 'unavailable'
      : session.data === null
        ? 'signed-out'
        : 'signed-in';

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me: session.data ?? undefined,
      error: session.error,
      api,
      retry: reloadMe,
      completeSignIn: reloadMe,
      reloadMe,
      signOut,
      switchOrganization,
    }),
    [status, session.data, session.error, api, reloadMe, signOut, switchOrganization],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
