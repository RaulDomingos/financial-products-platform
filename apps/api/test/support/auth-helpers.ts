import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { REFRESH_COOKIE } from '../../src/modules/identity/refresh-cookie';
import type { TestApp } from './test-app';

export const PASSWORD = 'correct horse battery staple';

export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}.${randomUUID().slice(0, 8)}@tests.example`;
}

export const bearer = (token: string): string => `Bearer ${token}`;
export const cookieHeader = (value: string): string => `${REFRESH_COOKIE}=${value}`;

/** Raw Set-Cookie line for the refresh cookie, if the response set it. */
export function refreshSetCookie(response: Response): string | undefined {
  const header = response.headers['set-cookie'] as string[] | string | undefined;
  const cookies = Array.isArray(header) ? header : header ? [header] : [];
  return cookies.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`));
}

/** The refresh token value carried by a response's Set-Cookie header. */
export function refreshTokenFrom(response: Response): string {
  const raw = refreshSetCookie(response);
  if (!raw) throw new Error('Response did not set the refresh cookie');
  return raw.slice(REFRESH_COOKIE.length + 1).split(';')[0] ?? '';
}

export interface Account {
  email: string;
  password: string;
  accessToken: string;
  refreshToken: string;
}

export async function registerAccount(
  t: TestApp,
  overrides: { email?: string; organizationName?: string } = {},
): Promise<Account> {
  const email = overrides.email ?? uniqueEmail();
  const response = await t.http
    .post('/v1/auth/register')
    .send({
      email,
      password: PASSWORD,
      displayName: 'Test User',
      organizationName: overrides.organizationName ?? 'Test Organization',
    })
    .expect(201);
  return {
    email,
    password: PASSWORD,
    accessToken: response.body.accessToken as string,
    refreshToken: refreshTokenFrom(response),
  };
}

export function loginRequest(t: TestApp, email: string, password: string) {
  return t.http.post('/v1/auth/login').send({ email, password });
}

export function refreshRequest(t: TestApp, refreshToken: string) {
  return t.http.post('/v1/auth/refresh').set('Cookie', cookieHeader(refreshToken));
}

export function meRequest(t: TestApp, accessToken: string) {
  return t.http.get('/v1/me').set('Authorization', bearer(accessToken));
}
