import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTHENTICATED,
  ME,
  jsonResponse,
  problemResponse,
  routedApi,
  type Route,
} from '../../../test/fixtures';
import { renderWithProviders } from '../../../test/render';
import { RegisterForm } from './register-form';

const navigation = vi.hoisted(() => ({ router: { replace: vi.fn() }, search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const NO_SESSION: Route = () => problemResponse('invalid-refresh-token', 401);

beforeEach(() => {
  navigation.router.replace.mockClear();
  navigation.search = '';
});

async function fillIn(
  values: { name?: string; organization?: string; email?: string; password?: string } = {},
) {
  const {
    name = 'Ada Lovelace',
    organization = 'Analytical Engines',
    email = 'ada@example.test',
    password = 'correct horse battery',
  } = values;
  await userEvent.type(screen.getByLabelText('Your name'), name);
  await userEvent.type(screen.getByLabelText('Organization name'), organization);
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('RegisterForm', () => {
  it('creates the account, signs in and goes to the app', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/register': () => jsonResponse(AUTHENTICATED, 201),
      'GET /v1/me': () => jsonResponse(ME),
    });
    renderWithProviders(<RegisterForm />, api);

    await fillIn();

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
    expect(calls.find((c) => c.url === '/v1/auth/register')?.body).toEqual({
      email: 'ada@example.test',
      password: 'correct horse battery',
      displayName: 'Ada Lovelace',
      organizationName: 'Analytical Engines',
    });
  });

  it('checks every field before bothering the server', async () => {
    const { api, calls } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<RegisterForm />, api);
    await waitFor(() => expect(calls).toHaveLength(1));

    await fillIn({ name: 'A', organization: 'B', email: 'not-an-email', password: 'short' });

    expect(await screen.findByText('Must be a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Must be at least 12 characters')).toBeInTheDocument();
    expect(screen.getAllByText('Must be at least 2 characters')).toHaveLength(2);
    expect(calls).toHaveLength(1);
  });

  it('puts a taken email on the email field and keeps the rest', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/register': () => problemResponse('email-already-registered', 409),
    });
    renderWithProviders(<RegisterForm />, api);

    await fillIn();

    expect(await screen.findByText(/already exists/)).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInvalid();
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.test');
    expect(screen.getByLabelText('Organization name')).toHaveValue('Analytical Engines');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows validation errors the server reports on their own fields', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/register': () =>
        problemResponse('validation-failed', 400, {
          errors: [{ path: 'organizationName', message: 'Organization name is reserved' }],
        }),
    });
    renderWithProviders(<RegisterForm />, api);

    await fillIn();

    expect(await screen.findByText('Organization name is reserved')).toBeInTheDocument();
    expect(screen.getByLabelText('Organization name')).toBeInvalid();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('gives only a reference, not server wording, when the server fails', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/register': () =>
        new Response(
          JSON.stringify({
            type: 'https://errors.fpp.dev/internal-error',
            title: 'Internal server error',
            status: 500,
            detail: 'relation "users" does not exist',
            requestId: 'req-42',
          }),
          { status: 500, headers: { 'content-type': 'application/problem+json' } },
        ),
    });
    renderWithProviders(<RegisterForm />, api);

    await fillIn();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('reference req-42');
    expect(alert).not.toHaveTextContent('relation');
  });

  it('sends someone who is already signed in straight on', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': () => jsonResponse(ME),
    });
    renderWithProviders(<RegisterForm />, api);

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
  });

  it('tells password managers this is a new password, so they offer to generate one', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<RegisterForm />, api);

    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password');
  });

  it('links to the sign-in screen', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<RegisterForm />, api);

    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });
});
