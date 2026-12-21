import { accessTokenResponseSchema } from '@fpp/contracts';
import type { ZodType } from 'zod';
import { apiErrorFromResponse, invalidResponseError, networkError } from './api-error';

export interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /**
   * Validates the response. A server that drifts from the contract then fails here, with a
   * clear error, instead of three components away with `undefined is not a function`.
   */
  schema?: ZodType<T>;
  /**
   * Whether the call carries the access token and may trigger a refresh. Public endpoints
   * (login, register, password reset) turn it off: a 401 there is an answer, not an expiry.
   */
  auth?: boolean;
  signal?: AbortSignal;
}

export interface ApiClient {
  request<T = void>(path: string, options?: RequestOptions<T>): Promise<T>;
  getAccessToken(): string | null;
  setAccessToken(token: string | null): void;
  /**
   * Trades the HttpOnly refresh cookie for a new access token. Resolves true when signed in
   * and false when there is no valid session; rejects when the server cannot be asked (network,
   * 5xx), which says nothing about whether the session is still good.
   */
  refresh(): Promise<boolean>;
  /** Called when a request proves the session is gone. Returns an unsubscribe function. */
  onSessionExpired(listener: () => void): () => void;
}

export interface ApiClientOptions {
  fetch?: typeof fetch;
}

/**
 * The access token lives in this closure and nowhere else (ADR-011): not in storage, not in a
 * cookie. A script injected into the page can use it while the page is open but cannot take it
 * away, and cannot get a new one without the HttpOnly refresh cookie.
 */
export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  let accessToken: string | null = null;
  let inflightRefresh: Promise<boolean> | null = null;
  const expiredListeners = new Set<() => void>();

  function expireSession(): void {
    accessToken = null;
    for (const listener of expiredListeners) listener();
  }

  async function send(
    path: string,
    {
      method,
      body,
      auth,
      signal,
    }: Required<Pick<RequestOptions<unknown>, 'method' | 'auth'>> &
      Pick<RequestOptions<unknown>, 'body' | 'signal'>,
  ): Promise<Response> {
    const headers = new Headers({ Accept: 'application/json' });
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    if (auth && accessToken !== null) headers.set('Authorization', `Bearer ${accessToken}`);

    try {
      return await doFetch(path, {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
        credentials: 'same-origin',
        signal: signal ?? null,
      });
    } catch (error) {
      // An aborted request is the caller cancelling (React Query does this), not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw networkError();
    }
  }

  async function performRefresh(): Promise<boolean> {
    const response = await send('/v1/auth/refresh', { method: 'POST', auth: false });
    if (response.status === 401) {
      accessToken = null;
      return false;
    }
    if (!response.ok) throw await apiErrorFromResponse(response);

    const parsed = accessTokenResponseSchema.safeParse(await readJson(response));
    if (!parsed.success) throw invalidResponseError(requestIdOf(response));
    accessToken = parsed.data.accessToken;
    return true;
  }

  /**
   * One refresh at a time. Rotation makes a refresh token single-use, so two concurrent
   * refreshes would present the same token twice, which the API treats as theft and answers
   * by revoking the whole session. Every caller waits for the same promise instead.
   */
  function refresh(): Promise<boolean> {
    inflightRefresh ??= performRefresh().finally(() => {
      inflightRefresh = null;
    });
    return inflightRefresh;
  }

  async function request<T = void>(path: string, opts: RequestOptions<T> = {}): Promise<T> {
    const { method = 'GET', body, schema, auth = true, signal } = opts;
    const sendOptions = { method, body, auth, signal };

    const tokenSent = accessToken;
    let response = await send(path, sendOptions);

    if (response.status === 401 && auth) {
      if (accessToken !== null && accessToken !== tokenSent) {
        // Another request already renewed the token while this one was in flight.
        response = await send(path, sendOptions);
      } else if (await refresh()) {
        response = await send(path, sendOptions);
      } else {
        expireSession();
        throw await apiErrorFromResponse(response);
      }
      if (response.status === 401) {
        expireSession();
        throw await apiErrorFromResponse(response);
      }
    }

    if (!response.ok) throw await apiErrorFromResponse(response);

    const json = await readJson(response);
    if (schema === undefined) return json as T;

    const parsed = schema.safeParse(json);
    if (!parsed.success) throw invalidResponseError(requestIdOf(response));
    return parsed.data;
  }

  return {
    request,
    getAccessToken: () => accessToken,
    setAccessToken: (token) => {
      accessToken = token;
    },
    refresh,
    onSessionExpired(listener) {
      expiredListeners.add(listener);
      return () => expiredListeners.delete(listener);
    },
  };
}

/** Reads a body that may legitimately be empty (204, or 202 with no content). */
async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function requestIdOf(response: Response): string | undefined {
  return response.headers.get('x-request-id') ?? undefined;
}
