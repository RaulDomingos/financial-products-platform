import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { problemResponse, routedApi, type Route } from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import { ForgotPasswordForm } from './forgot-password-form';

const NO_SESSION: Route = () => problemResponse('invalid-refresh-token', 401);
const ACCEPTED: Route = () => new Response('', { status: 202 });

async function requestLink(email: string) {
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
}

describe('ForgotPasswordForm', () => {
  it('asks the server for a link and tells the user to check their email', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/forgot-password': ACCEPTED,
    });
    renderWithProviders(<ForgotPasswordForm />, api);

    await requestLink('Ada@Example.test');

    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/v1/auth/forgot-password')?.body).toEqual({
      email: 'ada@example.test',
    });
  });

  it('never claims the account exists', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/forgot-password': ACCEPTED,
    });
    renderWithProviders(<ForgotPasswordForm />, api);

    await requestLink('nobody@example.test');

    const message = await screen.findByText(/If an account exists for/);
    expect(message).toHaveTextContent('nobody@example.test');
    expect(message).not.toHaveTextContent(/we have found|your account/i);
  });

  it('checks the email before bothering the server', async () => {
    const { api, calls } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<ForgotPasswordForm />, api);

    await requestLink('not-an-email');

    expect(await screen.findByText('Must be a valid email address')).toBeInTheDocument();
    expect(calls.some((c) => c.url === '/v1/auth/forgot-password')).toBe(false);
  });

  it('says how long to wait when rate limited, and keeps the form', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/forgot-password': () =>
        new Response(
          JSON.stringify({
            type: 'https://errors.fpp.dev/rate-limited',
            title: 'Too many requests',
            status: 429,
          }),
          {
            status: 429,
            headers: { 'content-type': 'application/problem+json', 'retry-after': '60' },
          },
        ),
    });
    renderWithProviders(<ForgotPasswordForm />, api);

    await requestLink('ada@example.test');

    expect(await screen.findByRole('alert')).toHaveTextContent('try again in 60 seconds');
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.test');
  });

  it('reports an unreachable server instead of pretending the email was sent', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/forgot-password': () => {
        throw new TypeError('offline');
      },
    });
    renderWithProviders(<ForgotPasswordForm />, api);

    await requestLink('ada@example.test');

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be reached');
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument();
  });

  it('links back to sign in', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<ForgotPasswordForm />, api);

    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });
});
