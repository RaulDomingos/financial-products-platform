import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, problemResponse, routedApi, type Route } from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import { AcceptInvitation } from './accept-invitation';

// The mock reads the real address bar, so removing the token from it is observable.
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const TOKEN = 'b'.repeat(43);
const NO_SESSION: Route = () => problemResponse('invalid-refresh-token', 401);
const NO_CONTENT: Route = () => new Response(null, { status: 204 });

const PREVIEW = {
  organizationName: 'Analytical Engines',
  email: 'grace@example.test',
  role: 'FINANCIAL_ANALYST',
  expiresAt: '2026-12-27T10:00:00.000Z',
  accountExists: false,
};

const previewOf =
  (overrides: Partial<typeof PREVIEW> = {}): Route =>
  () =>
    jsonResponse({ ...PREVIEW, ...overrides });

function openLink(query: string) {
  window.history.replaceState(null, '', `/invitations/accept${query}`);
}

beforeEach(() => {
  openLink(`?token=${TOKEN}`);
});

describe('AcceptInvitation for a new account', () => {
  it('shows who is inviting, to what, and with which role', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
    });
    renderWithProviders(<AcceptInvitation />, api);

    expect(
      await screen.findByRole('heading', { name: 'Join Analytical Engines' }),
    ).toBeInTheDocument();
    expect(screen.getByText('You were invited as Financial Analyst.')).toBeInTheDocument();
    expect(screen.getByText('grace@example.test')).toBeInTheDocument();
  });

  it('asks for a name and a new password, then accepts', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
      'POST /v1/invitations/accept': NO_CONTENT,
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your name'), 'Grace Hopper');
    await userEvent.type(screen.getByLabelText('Choose a password'), 'a brand new passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(
      await screen.findByRole('heading', { name: 'You joined Analytical Engines' }),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/v1/invitations/accept')?.body).toEqual({
      token: TOKEN,
      displayName: 'Grace Hopper',
      password: 'a brand new passphrase',
    });
  });

  it('does not sign the user in: they go to the sign-in screen', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
      'POST /v1/invitations/accept': NO_CONTENT,
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your name'), 'Grace Hopper');
    await userEvent.type(screen.getByLabelText('Choose a password'), 'a brand new passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByRole('link', { name: 'Go to sign in' })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(api.client.getAccessToken()).toBeNull();
    expect(calls.some((c) => c.url === '/v1/auth/login')).toBe(false);
  });

  it('checks the name and password policy before bothering the server', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your name'), 'G');
    await userEvent.type(screen.getByLabelText('Choose a password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText('Must be at least 2 characters')).toBeInTheDocument();
    expect(screen.getByText('Must be at least 12 characters')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/v1/invitations/accept')).toBe(false);
  });
});

describe('AcceptInvitation when the server fails on a new account', () => {
  async function submitNewAccount() {
    await userEvent.type(await screen.findByLabelText('Your name'), 'Grace Hopper');
    await userEvent.type(screen.getByLabelText('Choose a password'), 'a brand new passphrase');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));
  }

  it('shows only a reference for a server error, and keeps the form', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
      'POST /v1/invitations/accept': () =>
        new Response(
          JSON.stringify({
            type: 'https://errors.fpp.dev/internal-error',
            title: 'Internal server error',
            status: 500,
            detail: 'relation "memberships" does not exist',
            requestId: 'req-77',
          }),
          { status: 500, headers: { 'content-type': 'application/problem+json' } },
        ),
    });
    renderWithProviders(<AcceptInvitation />, api);

    await submitNewAccount();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('reference req-77');
    expect(alert).not.toHaveTextContent('relation');
    expect(screen.getByLabelText('Your name')).toHaveValue('Grace Hopper');
  });

  it('places a server validation error on its field', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
      'POST /v1/invitations/accept': () =>
        problemResponse('validation-failed', 400, {
          errors: [{ path: 'displayName', message: 'That name is not allowed' }],
        }),
    });
    renderWithProviders(<AcceptInvitation />, api);

    await submitNewAccount();

    expect(await screen.findByText('That name is not allowed')).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInvalid();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('AcceptInvitation for an existing account', () => {
  const existing = previewOf({ accountExists: true });

  it('asks only for the existing password, and sends no display name', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': existing,
      'POST /v1/invitations/accept': NO_CONTENT,
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your password'), 'my current password');
    expect(screen.queryByLabelText('Your name')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await screen.findByRole('heading', { name: 'You joined Analytical Engines' });
    expect(calls.find((c) => c.url === '/v1/invitations/accept')?.body).toEqual({
      token: TOKEN,
      password: 'my current password',
    });
  });

  it('asks for the password before bothering the server', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': existing,
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.click(await screen.findByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText('Enter your password')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/v1/invitations/accept')).toBe(false);
  });

  it('puts a wrong password on the field and lets the user retry', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': existing,
      'POST /v1/invitations/accept': () => problemResponse('invalid-credentials', 401),
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByText('That password is not correct.')).toBeInTheDocument();
    expect(screen.getByLabelText('Your password')).toBeInvalid();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("shows the server's wording when the person is already a member", async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': existing,
      'POST /v1/invitations/accept': () =>
        problemResponse('already-a-member', 409, {
          detail: 'This person is already a member of the organization.',
        }),
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your password'), 'my current password');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already a member');
  });
});

describe('AcceptInvitation with a link that cannot work', () => {
  it('refuses a link with no token without asking the server', () => {
    openLink('');
    const { api, calls } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<AcceptInvitation />, api);

    expect(
      screen.getByRole('heading', { name: 'This invitation cannot be used' }),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.url.startsWith('/v1/invitations'))).toBe(false);
  });

  it('refuses a token that cannot be one, without asking the server', () => {
    openLink('?token=short');
    const { api, calls } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<AcceptInvitation />, api);

    expect(
      screen.getByRole('heading', { name: 'This invitation cannot be used' }),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.url.startsWith('/v1/invitations'))).toBe(false);
  });

  it('refuses an expired or unknown invitation', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': () => problemResponse('invalid-invitation', 404),
    });
    renderWithProviders(<AcceptInvitation />, api);

    expect(
      await screen.findByRole('heading', { name: 'This invitation cannot be used' }),
    ).toBeInTheDocument();
  });

  it('refuses an invitation that was used between the preview and the click', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf({ accountExists: true }),
      'POST /v1/invitations/accept': () => problemResponse('invalid-invitation', 404),
    });
    renderWithProviders(<AcceptInvitation />, api);

    await userEvent.type(await screen.findByLabelText('Your password'), 'my current password');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    expect(
      await screen.findByRole('heading', { name: 'This invitation cannot be used' }),
    ).toBeInTheDocument();
  });

  it('offers to retry when the invitation could not be loaded', async () => {
    let up = false;
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': () =>
        up ? jsonResponse(PREVIEW) : problemResponse('internal-error', 500),
    });
    renderWithProviders(<AcceptInvitation />, api);

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      await screen.findByRole('heading', { name: 'Join Analytical Engines' }),
    ).toBeInTheDocument();
  });
});

describe('AcceptInvitation and the address bar', () => {
  it('previews with the token and without credentials', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf(),
    });
    renderWithProviders(<AcceptInvitation />, api);
    await screen.findByRole('heading', { name: 'Join Analytical Engines' });

    const preview = calls.find((c) => c.url.startsWith('/v1/invitations/preview'));
    expect(preview?.url).toBe(`/v1/invitations/preview?token=${TOKEN}`);
    expect(preview?.authorization).toBeNull();
  });

  it('removes the token from the address bar but still uses it', async () => {
    openLink(`?token=${TOKEN}&keep=1`);
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'GET /v1/invitations/preview': previewOf({ accountExists: true }),
      'POST /v1/invitations/accept': NO_CONTENT,
    });
    renderWithProviders(<AcceptInvitation />, api);

    await waitFor(() => expect(window.location.search).toBe('?keep=1'));
    await userEvent.type(await screen.findByLabelText('Your password'), 'my current password');
    await userEvent.click(screen.getByRole('button', { name: 'Accept invitation' }));

    await screen.findByRole('heading', { name: 'You joined Analytical Engines' });
    expect(calls.find((c) => c.url === '/v1/invitations/accept')?.body).toMatchObject({
      token: TOKEN,
    });
  });
});
