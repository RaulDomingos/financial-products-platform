import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AUTHENTICATED, ME, jsonResponse, routedApi } from '../../../test/fixtures';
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
  it('invites the user to turn on two-step verification while it is off', async () => {
    const { api } = routedApi(signedIn);
    renderWithProviders(<Ready />, api);

    const link = await screen.findByRole('link', { name: 'Turn on two-step verification' });
    expect(link).toHaveAttribute('href', '/app/security');
  });

  it('stops nagging once it is on', async () => {
    const { api } = routedApi({
      ...signedIn,
      'GET /v1/me': () => jsonResponse({ ...ME, user: { ...ME.user, mfaEnabled: true } }),
    });
    renderWithProviders(<Ready />, api);

    await screen.findByRole('heading', { name: 'Welcome, Ada Lovelace' });
    expect(screen.queryByRole('link', { name: /two-step verification/ })).not.toBeInTheDocument();
  });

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
});
