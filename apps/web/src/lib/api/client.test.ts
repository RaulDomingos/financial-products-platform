import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from './api-error';
import { createApiClient } from './client';

const TOKEN_RESPONSE = (accessToken: string) => ({
  status: 'AUTHENTICATED',
  accessToken,
  tokenType: 'Bearer',
  expiresIn: 900,
});

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function problem(slug: string, status: number): Response {
  return json(
    { type: `https://errors.fpp.dev/${slug}`, title: slug, status, detail: `${slug} happened` },
    status,
    { 'content-type': 'application/problem+json' },
  );
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

/** A fetch whose answers are decided per URL, recording every call that reaches it. */
function scriptedFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = urlOf(input);
    calls.push({ url, init });
    // A client that retries forever must fail the test, not hang it.
    if (calls.length > 20) throw new Error('runaway request loop');
    return Promise.resolve(handler(url, init));
  });
  return { fetchFn: fetchFn as unknown as typeof fetch, calls };
}

function authorizationOf(call: { init: RequestInit }): string | null {
  return new Headers(call.init.headers).get('authorization');
}

describe('request', () => {
  it('sends the access token and parses the response with the schema', async () => {
    const { fetchFn, calls } = scriptedFetch(() => json({ name: 'Ada' }));
    const client = createApiClient({ fetch: fetchFn });
    client.setAccessToken('token-1');

    const result = await client.request('/v1/me', { schema: z.object({ name: z.string() }) });

    expect(result).toEqual({ name: 'Ada' });
    expect(authorizationOf(calls[0]!)).toBe('Bearer token-1');
    expect(calls[0]!.init.credentials).toBe('same-origin');
  });

  it('serializes the body as JSON with a content type', async () => {
    const { fetchFn, calls } = scriptedFetch(() => json({}));
    const client = createApiClient({ fetch: fetchFn });

    await client.request('/v1/auth/login', {
      method: 'POST',
      body: { email: 'a@b.example' },
      auth: false,
    });

    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.body).toBe('{"email":"a@b.example"}');
    expect(new Headers(calls[0]!.init.headers).get('content-type')).toBe('application/json');
  });

  it('does not attach the token to public calls', async () => {
    const { fetchFn, calls } = scriptedFetch(() => json({}));
    const client = createApiClient({ fetch: fetchFn });
    client.setAccessToken('token-1');

    await client.request('/v1/auth/login', { method: 'POST', body: {}, auth: false });

    expect(authorizationOf(calls[0]!)).toBeNull();
  });

  it('returns undefined for 204 and for an empty 202', async () => {
    const { fetchFn } = scriptedFetch((url) =>
      url.endsWith('/a') ? new Response(null, { status: 204 }) : new Response('', { status: 202 }),
    );
    const client = createApiClient({ fetch: fetchFn });

    await expect(client.request('/a', { method: 'DELETE' })).resolves.toBeUndefined();
    await expect(client.request('/b', { method: 'POST' })).resolves.toBeUndefined();
  });

  it('throws an ApiError carrying the problem slug and message', async () => {
    const { fetchFn } = scriptedFetch(() => problem('invalid-credentials', 401));
    const client = createApiClient({ fetch: fetchFn });

    const error = await client
      .request('/v1/auth/login', { method: 'POST', auth: false })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).slug).toBe('invalid-credentials');
    expect((error as ApiError).message).toBe('invalid-credentials happened');
  });

  it('reports an unreachable server as a network error', async () => {
    const fetchFn = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    const client = createApiClient({ fetch: fetchFn as unknown as typeof fetch });

    const error = await client.request('/v1/me').catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('network-error');
  });

  it('lets an aborted request surface as an abort, not a network error', async () => {
    const controller = new AbortController();
    const fetchFn = vi.fn(() => {
      controller.abort();
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    });
    const client = createApiClient({ fetch: fetchFn as unknown as typeof fetch });

    const error = await client
      .request('/v1/me', { signal: controller.signal })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('AbortError');
  });

  it('rejects a response that does not match the schema', async () => {
    const { fetchFn } = scriptedFetch(() => json({ name: 42 }, 200, { 'x-request-id': 'req-9' }));
    const client = createApiClient({ fetch: fetchFn });

    const error = await client
      .request('/v1/me', { schema: z.object({ name: z.string() }) })
      .catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-response');
    expect((error as ApiError).requestId).toBe('req-9');
  });
});

describe('automatic refresh', () => {
  /** An API where the first token is expired and refreshing yields a good one. */
  function expiringApi() {
    return scriptedFetch((url, init) => {
      if (url === '/v1/auth/refresh') return json(TOKEN_RESPONSE('fresh'));
      const auth = new Headers(init.headers).get('authorization');
      return auth === 'Bearer fresh' ? json({ ok: true }) : problem('unauthorized', 401);
    });
  }

  it('refreshes once on a 401 and retries the request with the new token', async () => {
    const { fetchFn, calls } = expiringApi();
    const client = createApiClient({ fetch: fetchFn });
    client.setAccessToken('stale');

    await expect(client.request('/v1/me')).resolves.toEqual({ ok: true });

    expect(calls.map((c) => c.url)).toEqual(['/v1/me', '/v1/auth/refresh', '/v1/me']);
    expect(authorizationOf(calls[2]!)).toBe('Bearer fresh');
    expect(client.getAccessToken()).toBe('fresh');
  });

  it('shares a single refresh between concurrent requests', async () => {
    const { fetchFn, calls } = expiringApi();
    const client = createApiClient({ fetch: fetchFn });
    client.setAccessToken('stale');

    const results = await Promise.all([
      client.request('/v1/me'),
      client.request('/v1/auth/sessions'),
      client.request('/v1/organization/members'),
    ]);

    expect(results).toHaveLength(3);
    expect(calls.filter((c) => c.url === '/v1/auth/refresh')).toHaveLength(1);
  });

  it('retries without refreshing when another request already renewed the token', async () => {
    let releaseFirst: (response: Response) => void = () => undefined;
    const calls: string[] = [];
    const fetchFn = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = urlOf(input);
      calls.push(url);
      const auth = new Headers(init.headers).get('authorization');
      if (auth === 'Bearer renewed') return Promise.resolve(json({ ok: true }));
      return new Promise<Response>((resolve) => {
        releaseFirst = resolve;
      });
    });
    const client = createApiClient({ fetch: fetchFn as unknown as typeof fetch });
    client.setAccessToken('stale');

    const pending = client.request('/v1/me');
    client.setAccessToken('renewed');
    releaseFirst(problem('unauthorized', 401));

    await expect(pending).resolves.toEqual({ ok: true });
    expect(calls).toEqual(['/v1/me', '/v1/me']);
  });

  it('can refresh again after the previous refresh settled', async () => {
    const { fetchFn, calls } = expiringApi();
    const client = createApiClient({ fetch: fetchFn });

    client.setAccessToken('stale');
    await client.request('/v1/me');
    client.setAccessToken('stale');
    await client.request('/v1/me');

    expect(calls.filter((c) => c.url === '/v1/auth/refresh')).toHaveLength(2);
  });

  it('signs out and throws the original error when the refresh is refused', async () => {
    const { fetchFn } = scriptedFetch((url) =>
      url === '/v1/auth/refresh'
        ? problem('invalid-refresh-token', 401)
        : problem('unauthorized', 401),
    );
    const client = createApiClient({ fetch: fetchFn });
    const expired = vi.fn();
    client.onSessionExpired(expired);
    client.setAccessToken('stale');

    const error = await client.request('/v1/me').catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('unauthorized');
    expect(expired).toHaveBeenCalledOnce();
    expect(client.getAccessToken()).toBeNull();
  });

  it('does not loop: a 401 that survives a refresh ends the session', async () => {
    const { fetchFn, calls } = scriptedFetch((url) =>
      url === '/v1/auth/refresh' ? json(TOKEN_RESPONSE('fresh')) : problem('unauthorized', 401),
    );
    const client = createApiClient({ fetch: fetchFn });
    const expired = vi.fn();
    client.onSessionExpired(expired);
    client.setAccessToken('stale');

    await expect(client.request('/v1/me')).rejects.toBeInstanceOf(ApiError);

    expect(calls.map((c) => c.url)).toEqual(['/v1/me', '/v1/auth/refresh', '/v1/me']);
    expect(expired).toHaveBeenCalledOnce();
  });

  it('keeps the session when the refresh fails for a reason that proves nothing', async () => {
    const { fetchFn } = scriptedFetch((url) =>
      url === '/v1/auth/refresh' ? problem('internal-error', 500) : problem('unauthorized', 401),
    );
    const client = createApiClient({ fetch: fetchFn });
    const expired = vi.fn();
    client.onSessionExpired(expired);
    client.setAccessToken('stale');

    const error = await client.request('/v1/me').catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('internal-error');
    expect(expired).not.toHaveBeenCalled();
    expect(client.getAccessToken()).toBe('stale');
  });

  it('treats a 401 on a public call as an answer, without refreshing', async () => {
    const { fetchFn, calls } = scriptedFetch(() => problem('invalid-credentials', 401));
    const client = createApiClient({ fetch: fetchFn });
    const expired = vi.fn();
    client.onSessionExpired(expired);

    await expect(
      client.request('/v1/auth/login', { method: 'POST', auth: false }),
    ).rejects.toBeInstanceOf(ApiError);

    expect(calls).toHaveLength(1);
    expect(expired).not.toHaveBeenCalled();
  });

  it('stops notifying a listener after it unsubscribes', async () => {
    const { fetchFn } = scriptedFetch(() => problem('unauthorized', 401));
    const client = createApiClient({ fetch: fetchFn });
    const expired = vi.fn();
    const unsubscribe = client.onSessionExpired(expired);
    unsubscribe();

    await client.request('/v1/me').catch(() => undefined);

    expect(expired).not.toHaveBeenCalled();
  });
});

describe('refresh', () => {
  it('stores the new access token and resolves true', async () => {
    const { fetchFn, calls } = scriptedFetch(() => json(TOKEN_RESPONSE('from-cookie')));
    const client = createApiClient({ fetch: fetchFn });

    await expect(client.refresh()).resolves.toBe(true);

    expect(client.getAccessToken()).toBe('from-cookie');
    expect(calls[0]!.init.method).toBe('POST');
    expect(authorizationOf(calls[0]!)).toBeNull();
  });

  it('resolves false when there is no session', async () => {
    const { fetchFn } = scriptedFetch(() => problem('invalid-refresh-token', 401));
    const client = createApiClient({ fetch: fetchFn });
    client.setAccessToken('stale');

    await expect(client.refresh()).resolves.toBe(false);
    expect(client.getAccessToken()).toBeNull();
  });

  it('rejects when the server cannot be asked', async () => {
    const fetchFn = vi.fn(() => Promise.reject(new TypeError('offline')));
    const client = createApiClient({ fetch: fetchFn as unknown as typeof fetch });

    const error = await client.refresh().catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('network-error');
  });

  it('rejects a refresh response that is not an access token', async () => {
    const { fetchFn } = scriptedFetch(() => json({ hello: 'world' }));
    const client = createApiClient({ fetch: fetchFn });

    const error = await client.refresh().catch((e: unknown) => e);

    expect((error as ApiError).slug).toBe('invalid-response');
    expect(client.getAccessToken()).toBeNull();
  });
});
