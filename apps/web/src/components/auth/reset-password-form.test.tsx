import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { problemResponse, routedApi, type Route } from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import { ResetPasswordForm } from './reset-password-form';

// The mock reads the real address bar, so removing the token from it is observable.
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const TOKEN = 'a'.repeat(43);
const NO_SESSION: Route = () => problemResponse('invalid-refresh-token', 401);
const NO_CONTENT: Route = () => new Response(null, { status: 204 });

function openLink(query: string) {
  window.history.replaceState(null, '', `/reset-password${query}`);
}

beforeEach(() => {
  openLink('');
});

async function chooseNewPassword(password = 'a brand new passphrase') {
  await userEvent.type(screen.getByLabelText('New password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
}

describe('ResetPasswordForm', () => {
  it('changes the password with the token from the link', async () => {
    openLink(`?token=${TOKEN}`);
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/reset-password': NO_CONTENT,
    });
    renderWithProviders(<ResetPasswordForm />, api);

    await chooseNewPassword();

    expect(await screen.findByRole('heading', { name: 'Password changed' })).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/v1/auth/reset-password')?.body).toEqual({
      token: TOKEN,
      newPassword: 'a brand new passphrase',
    });
  });

  it('does not sign the user in: they return to the sign-in screen', async () => {
    openLink(`?token=${TOKEN}`);
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/reset-password': NO_CONTENT,
    });
    renderWithProviders(<ResetPasswordForm />, api);

    await chooseNewPassword();

    expect(await screen.findByRole('link', { name: 'Go to sign in' })).toHaveAttribute(
      'href',
      '/login',
    );
    expect(api.client.getAccessToken()).toBeNull();
    expect(calls.some((c) => c.url === '/v1/auth/login')).toBe(false);
  });

  it('removes the token from the address bar but still uses it', async () => {
    openLink(`?token=${TOKEN}&keep=1`);
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/reset-password': NO_CONTENT,
    });
    renderWithProviders(<ResetPasswordForm />, api);

    await waitFor(() => expect(window.location.search).toBe('?keep=1'));
    await chooseNewPassword();

    await screen.findByRole('heading', { name: 'Password changed' });
    expect(calls.find((c) => c.url === '/v1/auth/reset-password')?.body).toMatchObject({
      token: TOKEN,
    });
  });

  it('refuses a link with no token without offering a form', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<ResetPasswordForm />, api);

    expect(screen.getByRole('heading', { name: 'This link cannot be used' })).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new reset link' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('refuses a token that cannot be one, without asking the server', () => {
    openLink('?token=short');
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<ResetPasswordForm />, api);

    expect(screen.getByRole('heading', { name: 'This link cannot be used' })).toBeInTheDocument();
  });

  it('explains an expired or used link and offers a new one', async () => {
    openLink(`?token=${TOKEN}`);
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/reset-password': () => problemResponse('invalid-reset-token', 400),
    });
    renderWithProviders(<ResetPasswordForm />, api);

    await chooseNewPassword();

    expect(
      await screen.findByRole('heading', { name: 'This link cannot be used' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new reset link' })).toBeInTheDocument();
  });

  it('checks the password policy before bothering the server', async () => {
    openLink(`?token=${TOKEN}`);
    const { api, calls } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<ResetPasswordForm />, api);

    await chooseNewPassword('short');

    expect(await screen.findByText('Must be at least 12 characters')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/v1/auth/reset-password')).toBe(false);
  });

  it('keeps the form after a failure that is not about the link', async () => {
    openLink(`?token=${TOKEN}`);
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/reset-password': () => problemResponse('internal-error', 500),
    });
    renderWithProviders(<ResetPasswordForm />, api);

    await chooseNewPassword();

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByLabelText('New password')).toBeInTheDocument();
  });
});
