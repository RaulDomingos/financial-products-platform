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
