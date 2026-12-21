import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import {
  AUTHENTICATED,
  ME,
  emptyResponse,
  jsonResponse,
  problemResponse,
  routedApi,
} from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import { useAuth } from './auth-provider';

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="status">{auth.status}</p>
      <p data-testid="name">{auth.me?.user.displayName ?? '-'}</p>
      <p data-testid="error">{auth.error?.message ?? '-'}</p>
      <button type="button" onClick={() => void auth.completeSignIn()}>
        complete
      </button>
      <button type="button" onClick={() => void auth.signOut().catch(() => undefined)}>
        sign out
      </button>
      <button type="button" onClick={() => void auth.retry()}>
        retry
      </button>
    </div>
  );
}

const status = () => screen.getByTestId('status').textContent;

describe('AuthProvider', () => {
  it('starts loading, then signed out when the browser has no session', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => problemResponse('invalid-refresh-token', 401),
    });

    renderWithProviders(<Probe />, api);
    expect(status()).toBe('loading');

    await waitFor(() => expect(status()).toBe('signed-out'));
    expect(calls.map((c) => c.url)).toEqual(['/v1/auth/refresh']);
  });

  it('restores the session from the refresh cookie and loads the profile', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
    });

    renderWithProviders(<Probe />, api);

    await waitFor(() => expect(status()).toBe('signed-in'));
    expect(screen.getByTestId('name')).toHaveTextContent('Ada Lovelace');
    expect(calls[1]!.authorization).toBe('Bearer access-1');
  });

  it('asks the server only once even when React mounts the tree twice', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
    });

    renderWithProviders(
      <StrictMode>
        <Probe />
      </StrictMode>,
      api,
    );

    await waitFor(() => expect(status()).toBe('signed-in'));
    expect(calls.filter((c) => c.url === '/v1/auth/refresh')).toHaveLength(1);
  });

  it('reports unavailable, not signed out, when the server cannot be reached', async () => {
    let up = false;
    const { api } = routedApi({
      'POST /v1/auth/refresh': () =>
        up ? jsonResponse(AUTHENTICATED) : problemResponse('internal-error', 500),
      'GET /v1/me': () => jsonResponse(ME),
    });

    renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('unavailable'));
    expect(screen.getByTestId('error')).toHaveTextContent(/^internal-error$/);

    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(status()).toBe('signed-in'));
  });

  it('loads the profile after a sign-in has stored the token', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => problemResponse('invalid-refresh-token', 401),
      'POST /v1/auth/login': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
    });
    renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('signed-out'));

    await api.auth.login({ email: 'ada@example.test', password: 'secret' });
    await userEvent.click(screen.getByRole('button', { name: 'complete' }));

    await waitFor(() => expect(status()).toBe('signed-in'));
    // The token was already there, so no second refresh is needed to load the profile.
    expect(calls.filter((c) => c.url === '/v1/auth/refresh')).toHaveLength(1);
  });

  it('signs out: tells the server, then forgets the user', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'POST /v1/auth/logout': () => emptyResponse(),
    });
    renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('signed-in'));

    await userEvent.click(screen.getByRole('button', { name: 'sign out' }));

    await waitFor(() => expect(status()).toBe('signed-out'));
    expect(screen.getByTestId('name')).toHaveTextContent(/^-$/);
    expect(api.client.getAccessToken()).toBeNull();
    expect(calls.some((c) => c.url === '/v1/auth/logout')).toBe(true);
  });

  it('discards what was cached for the previous user when signing out', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'POST /v1/auth/logout': () => emptyResponse(),
    });
    const { queryClient } = renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('signed-in'));
    queryClient.setQueryData(['members'], [{ displayName: 'Someone else' }]);

    await userEvent.click(screen.getByRole('button', { name: 'sign out' }));

    await waitFor(() => expect(status()).toBe('signed-out'));
    expect(queryClient.getQueryData(['members'])).toBeUndefined();
  });

  it("switches organization, takes the new profile and discards the old organization's cache", async () => {
    const OTHER = '0190e6a0-0000-7000-8000-000000000009';
    const switched = {
      ...ME,
      activeOrganization: {
        organizationId: OTHER,
        organizationName: 'Babbage Works',
        organizationSlug: 'babbage-works',
        role: 'VIEWER' as const,
      },
    };
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'POST /v1/auth/switch-organization': () => jsonResponse(switched),
    });
    function Switcher() {
      const auth = useAuth();
      return (
        <>
          <p data-testid="org">{auth.me?.activeOrganization?.organizationName ?? '-'}</p>
          <button type="button" onClick={() => void auth.switchOrganization(OTHER)}>
            switch
          </button>
        </>
      );
    }
    const { queryClient } = renderWithProviders(<Switcher />, api);
    await waitFor(() => expect(screen.getByTestId('org')).toHaveTextContent('Analytical Engines'));
    queryClient.setQueryData(['members'], [{ displayName: 'Of the old organization' }]);

    await userEvent.click(screen.getByRole('button', { name: 'switch' }));

    await waitFor(() => expect(screen.getByTestId('org')).toHaveTextContent('Babbage Works'));
    expect(queryClient.getQueryData(['members'])).toBeUndefined();
    expect(calls.find((c) => c.url === '/v1/auth/switch-organization')?.body).toEqual({
      organizationId: OTHER,
    });
  });

  it('keeps the current organization and its cache when switching fails', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'POST /v1/auth/switch-organization': () => problemResponse('not-found', 404),
    });
    function Switcher() {
      const auth = useAuth();
      return (
        <>
          <p data-testid="org">{auth.me?.activeOrganization?.organizationName ?? '-'}</p>
          <button
            type="button"
            onClick={() => void auth.switchOrganization('x').catch(() => undefined)}
          >
            switch
          </button>
        </>
      );
    }
    const { queryClient } = renderWithProviders(<Switcher />, api);
    await waitFor(() => expect(screen.getByTestId('org')).toHaveTextContent('Analytical Engines'));
    queryClient.setQueryData(['members'], [{ displayName: 'Still relevant' }]);

    await userEvent.click(screen.getByRole('button', { name: 'switch' }));
    await waitFor(() =>
      expect(calls.some((c) => c.url === '/v1/auth/switch-organization')).toBe(true),
    );
    // Let the rejection be handled before looking at what survived.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByTestId('org')).toHaveTextContent('Analytical Engines');
    expect(queryClient.getQueryData(['members'])).toBeDefined();
  });

  it('stays signed in when sign-out could not reach the server', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'POST /v1/auth/logout': () => problemResponse('internal-error', 500),
    });
    renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('signed-in'));

    await userEvent.click(screen.getByRole('button', { name: 'sign out' }));

    await waitFor(() => expect(api.client.getAccessToken()).toBe('access-1'));
    expect(status()).toBe('signed-in');
  });

  it('drops to signed out when a later request proves the session was revoked', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': (call) =>
        // The first refresh restores the session; once it was revoked elsewhere, it is refused.
        call.authorization === null && api.client.getAccessToken() === null && revoked
          ? problemResponse('invalid-refresh-token', 401)
          : jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'GET /v1/auth/sessions': () => problemResponse('unauthorized', 401),
    });
    let revoked = false;
    renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('signed-in'));

    revoked = true;
    api.client.setAccessToken('stale');
    await api.client.request('/v1/auth/sessions').catch(() => undefined);

    await waitFor(() => expect(status()).toBe('signed-out'));
  });

  it('discards cached data when the session is revoked elsewhere', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
      'GET /v1/auth/sessions': () => problemResponse('unauthorized', 401),
    });
    const { queryClient } = renderWithProviders(<Probe />, api);
    await waitFor(() => expect(status()).toBe('signed-in'));
    queryClient.setQueryData(['members'], [{ displayName: 'Someone else' }]);

    // A 401 that survives a refresh means the server no longer accepts this session.
    api.client.setAccessToken('stale');
    await api.client.request('/v1/auth/sessions').catch(() => undefined);

    await waitFor(() => expect(status()).toBe('signed-out'));
    expect(queryClient.getQueryData(['members'])).toBeUndefined();
  });
});
