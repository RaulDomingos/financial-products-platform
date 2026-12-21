import { describe, expect, it } from 'vitest';
import {
  apiErrorFromResponse,
  ApiError,
  isApiError,
  networkError,
  slugFromType,
} from './api-error';

function problem(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 400,
    headers: { 'content-type': 'application/problem+json' },
    ...init,
  });
}

describe('slugFromType', () => {
  it('strips the problem type base URL', () => {
    expect(slugFromType('https://errors.fpp.dev/invalid-credentials')).toBe('invalid-credentials');
  });

  it('leaves a type from another host untouched', () => {
    expect(slugFromType('https://example.test/x')).toBe('https://example.test/x');
  });
});

describe('apiErrorFromResponse', () => {
  it('reads the slug, detail and request id from problem details', async () => {
    const error = await apiErrorFromResponse(
      problem(
        {
          type: 'https://errors.fpp.dev/invalid-credentials',
          title: 'Unauthorized',
          status: 401,
          detail: 'Email or password is incorrect.',
          requestId: 'req-1',
        },
        { status: 401 },
      ),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(401);
    expect(error.slug).toBe('invalid-credentials');
    expect(error.message).toBe('Email or password is incorrect.');
    expect(error.requestId).toBe('req-1');
    expect(error.is('invalid-credentials')).toBe(true);
  });

  it('falls back to the title when there is no detail', async () => {
    const error = await apiErrorFromResponse(
      problem({ type: 'https://errors.fpp.dev/not-found', title: 'Not found', status: 404 }),
    );
    expect(error.message).toBe('Not found');
  });

  it('keeps the first message for each field', async () => {
    const error = await apiErrorFromResponse(
      problem({
        type: 'https://errors.fpp.dev/validation-failed',
        title: 'Validation failed',
        status: 400,
        errors: [
          { path: 'email', message: 'Invalid email' },
          { path: 'email', message: 'Too long' },
          { path: 'password', message: 'Too short' },
        ],
      }),
    );
    expect(error.fieldErrors).toEqual({ email: 'Invalid email', password: 'Too short' });
  });

  it('reads Retry-After in seconds and rounds up', async () => {
    const error = await apiErrorFromResponse(
      problem(
        { type: 'https://errors.fpp.dev/rate-limited', title: 'Too many requests', status: 429 },
        { status: 429, headers: { 'retry-after': '12.2', 'content-type': 'application/json' } },
      ),
    );
    expect(error.retryAfterSeconds).toBe(13);
  });

  it('ignores a Retry-After it cannot read', async () => {
    const error = await apiErrorFromResponse(
      problem(
        { type: 'https://errors.fpp.dev/rate-limited', title: 'Too many requests', status: 429 },
        { status: 429, headers: { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' } },
      ),
    );
    expect(error.retryAfterSeconds).toBeUndefined();
  });

  it('degrades to a status-keyed error when a proxy answers with HTML', async () => {
    const error = await apiErrorFromResponse(
      new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' }),
    );
    expect(error.status).toBe(502);
    expect(error.slug).toBe('http-502');
    expect(error.message).toBe('Bad Gateway');
  });

  it('degrades the same way when the JSON is not problem details', async () => {
    const error = await apiErrorFromResponse(
      new Response(JSON.stringify({ message: 'nope' }), { status: 500 }),
    );
    expect(error.slug).toBe('http-500');
  });
});

describe('networkError', () => {
  it('is a status-0 error with a stable slug', () => {
    const error = networkError();
    expect(error.status).toBe(0);
    expect(error.slug).toBe('network-error');
  });
});

describe('isApiError', () => {
  it('recognises ApiError and nothing else', () => {
    expect(isApiError(networkError())).toBe(true);
    expect(isApiError(new Error('x'))).toBe(false);
    expect(isApiError(undefined)).toBe(false);
  });
});
