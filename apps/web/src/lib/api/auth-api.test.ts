import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api-error';
import { createWebApi } from './index';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const AUTHENTICATED = {
  status: 'AUTHENTICATED',
  accessToken: 'access-1',
  tokenType: 'Bearer',
  expiresIn: 900,
};

function apiWith(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return Promise.resolve(handler(url, init));
  });
  return { api: createWebApi({ fetch: fetchFn as unknown as typeof fetch }), calls };
}

describe('login', () => {
  it('stores the access token when the account has no second factor', async () => {
    const { api } = apiWith(() => json(AUTHENTICATED));

    const result = await api.auth.login({ email: 'ada@example.test', password: 'secret' });

    expect(result.status).toBe('AUTHENTICATED');
    expect(api.client.getAccessToken()).toBe('access-1');
  });

  it('stores nothing when a second factor is required, and hands back the challenge', async () => {
    const { api } = apiWith(() =>
      json({ status: 'MFA_REQUIRED', mfaToken: 'challenge-1', expiresIn: 300 }),
    );

    const result = await api.auth.login({ email: 'ada@example.test', password: 'secret' });

    expect(result).toEqual({ status: 'MFA_REQUIRED', mfaToken: 'challenge-1', expiresIn: 300 });
    expect(api.client.getAccessToken()).toBeNull();
  });

  it('surfaces the server error without a token', async () => {
    const { api } = apiWith(
      () =>
        new Response(
          JSON.stringify({
            type: 'https://errors.fpp.dev/invalid-credentials',
            title: 'Unauthorized',
            status: 401,
          }),
          { status: 401, headers: { 'content-type': 'application/problem+json' } },
        ),
    );

    const error = await api.auth
      .login({ email: 'ada@example.test', password: 'wrong' })
      .catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-credentials');
    expect(api.client.getAccessToken()).toBeNull();
  });
});

describe('completing a sign-in', () => {
  it('registers and stores the token', async () => {
    const { api, calls } = apiWith(() => json(AUTHENTICATED, 201));

    await api.auth.register({
      email: 'ada@example.test',
      password: 'correct horse battery',
      displayName: 'Ada',
      organizationName: 'Analytical Engines',
    });

    expect(calls[0]!.url).toBe('/v1/auth/register');
    expect(api.client.getAccessToken()).toBe('access-1');
  });

  it('stores the token after the MFA code is accepted', async () => {
    const { api, calls } = apiWith(() => json(AUTHENTICATED));

    await api.auth.verifyMfa({ mfaToken: 'challenge-1', code: '123456' });

    expect(calls[0]!.url).toBe('/v1/auth/mfa/verify');
    expect(api.client.getAccessToken()).toBe('access-1');
  });

  it('stores the token after a recovery code is accepted', async () => {
    const { api, calls } = apiWith(() => json(AUTHENTICATED));

    await api.auth.recoverWithCode({ mfaToken: 'challenge-1', recoveryCode: 'ABCDEF-GHJKLM' });

    expect(calls[0]!.url).toBe('/v1/auth/mfa/recovery');
    expect(api.client.getAccessToken()).toBe('access-1');
  });
});

describe('logout', () => {
  it('drops the token once the server confirms', async () => {
    const { api } = apiWith(() => new Response(null, { status: 204 }));
    api.client.setAccessToken('access-1');

    await api.auth.logout();

    expect(api.client.getAccessToken()).toBeNull();
  });

  it('keeps the token when the server could not be reached, so the user can try again', async () => {
    const fetchFn = vi.fn(() => Promise.reject(new TypeError('offline')));
    const api = createWebApi({ fetch: fetchFn as unknown as typeof fetch });
    api.client.setAccessToken('access-1');

    await expect(api.auth.logout()).rejects.toBeInstanceOf(ApiError);

    expect(api.client.getAccessToken()).toBe('access-1');
  });
});

describe('public endpoints', () => {
  it('never attach the access token', async () => {
    const { api, calls } = apiWith(() => new Response('', { status: 202 }));
    api.client.setAccessToken('access-1');

    await api.auth.forgotPassword({ email: 'ada@example.test' });
    await api.auth.resetPassword({ token: 'x'.repeat(43), newPassword: 'correct horse battery' });
    await api.auth.acceptInvitation({ token: 'x'.repeat(43), password: 'correct horse battery' });

    for (const call of calls) {
      expect(new Headers(call.init.headers).get('authorization')).toBeNull();
    }
    expect(calls.map((c) => c.url)).toEqual([
      '/v1/auth/forgot-password',
      '/v1/auth/reset-password',
      '/v1/invitations/accept',
    ]);
  });

  it('previews an invitation by an encoded token', async () => {
    const { api, calls } = apiWith(() =>
      json({
        organizationName: 'Analytical Engines',
        email: 'ada@example.test',
        role: 'FINANCIAL_ANALYST',
        expiresAt: '2026-12-27T10:00:00.000Z',
        accountExists: false,
      }),
    );

    const preview = await api.auth.previewInvitation('a b+c');

    expect(calls[0]!.url).toBe('/v1/invitations/preview?token=a%20b%2Bc');
    expect(preview.organizationName).toBe('Analytical Engines');
  });
});
