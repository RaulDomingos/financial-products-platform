import type { MeResponse } from '@fpp/contracts';
import { vi } from 'vitest';
import { createWebApi, type WebApi } from '@/lib/api';

export const ORG_ID = '0190e6a0-0000-7000-8000-000000000001';
export const USER_ID = '0190e6a0-0000-7000-8000-000000000002';

export const ME: MeResponse = {
  user: {
    id: USER_ID,
    email: 'ada@example.test',
    displayName: 'Ada Lovelace',
    isPlatformAdmin: false,
    mfaEnabled: false,
    createdAt: '2026-12-01T10:00:00.000Z',
  },
  activeOrganization: {
    organizationId: ORG_ID,
    organizationName: 'Analytical Engines',
    organizationSlug: 'analytical-engines',
    role: 'ORG_ADMIN',
  },
  permissions: ['organization:read', 'members:read', 'members:manage'],
  memberships: [
    {
      organizationId: ORG_ID,
      organizationName: 'Analytical Engines',
      organizationSlug: 'analytical-engines',
      role: 'ORG_ADMIN',
    },
  ],
};

export const AUTHENTICATED = {
  status: 'AUTHENTICATED',
  accessToken: 'access-1',
  tokenType: 'Bearer',
  expiresIn: 900,
} as const;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function emptyResponse(status = 204): Response {
  return new Response(null, { status });
}

export function problemResponse(
  slug: string,
  status: number,
  extra: { detail?: string; errors?: { path: string; message: string }[] } = {},
): Response {
  return new Response(
    JSON.stringify({ type: `https://errors.fpp.dev/${slug}`, title: slug, status, ...extra }),
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

export interface RecordedCall {
  method: string;
  url: string;
  body: unknown;
  authorization: string | null;
}

export type Route = (call: RecordedCall) => Response | Promise<Response>;

/**
 * A WebApi whose network is a table of "METHOD /path" routes. A request to a route that is not
 * in the table fails the test loudly, so no call can slip through unnoticed.
 */
export function routedApi(routes: Record<string, Route>): { api: WebApi; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init.headers);
    const call: RecordedCall = {
      method: init.method ?? 'GET',
      url,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      authorization: headers.get('authorization'),
    };
    calls.push(call);
    const path = url.split('?')[0] ?? url;
    const route = routes[`${call.method} ${path}`];
    if (route === undefined) throw new Error(`Unexpected request: ${call.method} ${url}`);
    return route(call);
  });
  return { api: createWebApi({ fetch: fetchFn as unknown as typeof fetch }), calls };
}
