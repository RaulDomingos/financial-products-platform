import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
import { useAuth } from '@/lib/auth/auth-provider';
import { Welcome } from './welcome';

/** Welcome reads the signed-in user, so wait for the provider before asserting on it. */
function Ready() {
  const { status } = useAuth();
  return status === 'signed-in' ? <Welcome /> : <p>waiting</p>;
}

const signedIn = {
  'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
  'GET /v1/me': () => jsonResponse(ME),
};

describe('Welcome', () => {
  it('greets the user and names their organization and role', async () => {
    const { api } = routedApi(signedIn);
    renderWithProviders(<Ready />, api);

    expect(
      await screen.findByRole('heading', { name: 'Welcome, Ada Lovelace' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Analytical Engines · Organization Administrator')).toBeInTheDocument();
  });

  it('says so when the user belongs to no organization', async () => {
    const { api } = routedApi({
      ...signedIn,
      'GET /v1/me': () => jsonResponse({ ...ME, activeOrganization: null, memberships: [] }),
    });
    renderWithProviders(<Ready />, api);

    expect(
      await screen.findByText('You do not belong to an organization yet.'),
    ).toBeInTheDocument();
  });

  it('signs out through the server and forgets the user', async () => {
    const { api, calls } = routedApi({
      ...signedIn,
      'POST /v1/auth/logout': () => emptyResponse(),
    });
    renderWithProviders(<Ready />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(screen.getByText('waiting')).toBeInTheDocument());
    expect(calls.some((c) => c.url === '/v1/auth/logout')).toBe(true);
    expect(api.client.getAccessToken()).toBeNull();
  });

  it('stays signed in and says why when the server could not confirm the sign-out', async () => {
    const { api } = routedApi({
      ...signedIn,
      'POST /v1/auth/logout': () => problemResponse('internal-error', 500),
    });
    renderWithProviders(<Ready />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
    expect(api.client.getAccessToken()).toBe('access-1');
  });
});
