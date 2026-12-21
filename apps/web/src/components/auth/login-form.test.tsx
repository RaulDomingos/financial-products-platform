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
import { LoginForm } from './login-form';

const navigation = vi.hoisted(() => ({ router: { replace: vi.fn() }, search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const NO_SESSION: Route = () => problemResponse('invalid-refresh-token', 401);
const ME_OK: Route = () => jsonResponse(ME);

beforeEach(() => {
  navigation.router.replace.mockClear();
  navigation.search = '';
});

async function signInWith(email = 'ada@example.test', password = 'correct horse battery') {
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('LoginForm', () => {
  it('signs in and goes to the app', async () => {
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': ME_OK,
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith();

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
    expect(calls.find((c) => c.url === '/v1/auth/login')?.body).toEqual({
      email: 'ada@example.test',
      password: 'correct horse battery',
    });
  });

  it('follows a safe next parameter', async () => {
    navigation.search = 'next=/app/members';
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': ME_OK,
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith();

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app/members'));
  });

  it('ignores a next parameter that points off the site', async () => {
    navigation.search = 'next=//evil.test/phish';
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': ME_OK,
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith();

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
    expect(navigation.router.replace).not.toHaveBeenCalledWith('//evil.test/phish');
  });

  it('sends someone who is already signed in straight on, without asking for a password', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': () => jsonResponse(AUTHENTICATED),
      'GET /v1/me': ME_OK,
    });
    renderWithProviders(<LoginForm />, api);

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
  });

  it('checks the fields before bothering the server', async () => {
    const { api, calls } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<LoginForm />, api);
    await waitFor(() => expect(calls).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Must be a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Enter your password')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInvalid();
    expect(calls).toHaveLength(1);
  });

  it('explains a rejected password and keeps what was typed', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () => problemResponse('invalid-credentials', 401),
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith('ada@example.test', 'wrong password!');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The email or password is incorrect.',
    );
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.test');
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it("shows the server's own words for a locked account", async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () =>
        problemResponse('account-locked', 423, {
          detail: 'Too many failed attempts. Try again in 5 minutes.',
        }),
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many failed attempts. Try again in 5 minutes.',
    );
  });

  it('says how long to wait when rate limited', async () => {
    const { api } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () =>
        new Response(
          JSON.stringify({
            type: 'https://errors.fpp.dev/rate-limited',
            title: 'Too many requests',
            status: 429,
          }),
          {
            status: 429,
            headers: { 'content-type': 'application/problem+json', 'retry-after': '42' },
          },
        ),
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith();

    expect(await screen.findByRole('alert')).toHaveTextContent('try again in 42 seconds');
  });

  it('blocks a second submit while the first is in flight', async () => {
    let release: (response: Response) => void = () => undefined;
    const { api, calls } = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
      'GET /v1/me': ME_OK,
    });
    renderWithProviders(<LoginForm />, api);

    await signInWith();
    const button = await screen.findByRole('button', { name: 'Sign in' });
    await waitFor(() => expect(button).toBeDisabled());
    await userEvent.click(button);

    expect(calls.filter((c) => c.url === '/v1/auth/login')).toHaveLength(1);
    release(jsonResponse(AUTHENTICATED));
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalled());
  });

  it('links to password recovery', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<LoginForm />, api);

    expect(screen.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('links to account creation', () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': NO_SESSION });
    renderWithProviders(<LoginForm />, api);

    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute(
      'href',
      '/register',
    );
  });

  it('offers to retry when the session could not be checked', async () => {
    const { api } = routedApi({ 'POST /v1/auth/refresh': () => problemResponse('internal', 500) });
    renderWithProviders(<LoginForm />, api);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not reach the server');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('LoginForm with two-step verification', () => {
  const MFA_CHALLENGE: Route = () =>
    jsonResponse({ status: 'MFA_REQUIRED', mfaToken: 'challenge-1', expiresIn: 300 });

  async function reachCodeStep(routes: Record<string, Route> = {}) {
    const harness = routedApi({
      'POST /v1/auth/refresh': NO_SESSION,
      'POST /v1/auth/login': MFA_CHALLENGE,
      'GET /v1/me': ME_OK,
      ...routes,
    });
    renderWithProviders(<LoginForm />, harness.api);
    await signInWith();
    await screen.findByLabelText('Verification code');
    return harness;
  }

  it('asks for a code, and opens no session before it is accepted', async () => {
    const { api } = await reachCodeStep();

    expect(api.client.getAccessToken()).toBeNull();
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('signs in once the code is accepted', async () => {
    const { calls } = await reachCodeStep({
      'POST /v1/auth/mfa/verify': () => jsonResponse(AUTHENTICATED),
    });

    await userEvent.type(screen.getByLabelText('Verification code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
    expect(calls.find((c) => c.url === '/v1/auth/mfa/verify')?.body).toEqual({
      mfaToken: 'challenge-1',
      code: '123456',
    });
  });

  it('rejects a malformed code without calling the server', async () => {
    const { calls } = await reachCodeStep();
    const before = calls.length;

    await userEvent.type(screen.getByLabelText('Verification code'), '12ab');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('Must be a 6-digit code')).toBeInTheDocument();
    expect(calls).toHaveLength(before);
  });

  it('keeps the step open after a wrong code, so the user can try again', async () => {
    await reachCodeStep({
      'POST /v1/auth/mfa/verify': () => problemResponse('invalid-mfa-code', 401),
    });

    await userEvent.type(screen.getByLabelText('Verification code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not valid');
    expect(screen.getByLabelText('Verification code')).toBeInTheDocument();
  });

  it('goes back to the password step, with an explanation, when the challenge expired', async () => {
    await reachCodeStep({
      'POST /v1/auth/mfa/verify': () => problemResponse('mfa-token-expired', 401),
    });

    await userEvent.type(screen.getByLabelText('Verification code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Your sign-in took too long');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('lets the user go back to the password step on purpose', async () => {
    await reachCodeStep();

    await userEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('ada@example.test');
  });

  it('accepts a recovery code in place of the authenticator code', async () => {
    const { calls } = await reachCodeStep({
      'POST /v1/auth/mfa/recovery': () => jsonResponse(AUTHENTICATED),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));
    await userEvent.type(screen.getByLabelText('Recovery code'), 'ABCDEF-GHJKLM');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/app'));
    expect(calls.find((c) => c.url === '/v1/auth/mfa/recovery')?.body).toEqual({
      mfaToken: 'challenge-1',
      recoveryCode: 'ABCDEF-GHJKLM',
    });
  });

  it('rejects a malformed recovery code without calling the server', async () => {
    const { calls } = await reachCodeStep();
    await userEvent.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));
    const before = calls.length;

    await userEvent.type(screen.getByLabelText('Recovery code'), 'nope');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

    expect(await screen.findByText('Malformed recovery code')).toBeInTheDocument();
    expect(calls).toHaveLength(before);
  });

  it('can switch back from a recovery code to the authenticator code', async () => {
    await reachCodeStep();
    await userEvent.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));

    await userEvent.click(screen.getByRole('button', { name: 'Use my authenticator app instead' }));

    expect(await screen.findByLabelText('Verification code')).toBeInTheDocument();
  });
});
