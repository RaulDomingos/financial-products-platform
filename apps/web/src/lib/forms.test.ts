import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api/api-error';
import { applyApiError, describeError, safeNext } from './forms';

const failure = (init: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) =>
  new ApiError({ status: 400, slug: 'x', message: 'server words', ...init });

describe('describeError', () => {
  it('translates a known slug into plain language', () => {
    expect(describeError(failure({ status: 401, slug: 'invalid-credentials' }))).toBe(
      'The email or password is incorrect.',
    );
  });

  it('falls back to the server message for an unknown client error', () => {
    expect(describeError(failure({ status: 409, slug: 'some-new-rule', message: 'Taken.' }))).toBe(
      'Taken.',
    );
  });

  it('says how long to wait when the server tells us', () => {
    expect(
      describeError(failure({ status: 429, slug: 'rate-limited', retryAfterSeconds: 30 })),
    ).toBe('Too many attempts. Please try again in 30 seconds.');
  });

  it('still reports a rate limit when there is no Retry-After', () => {
    expect(describeError(failure({ status: 429, slug: 'rate-limited' }))).toBe(
      'Too many attempts. Please wait a moment and try again.',
    );
  });

  it('never shows server wording for a 5xx, only the reference', () => {
    const text = describeError(
      failure({
        status: 500,
        slug: 'internal-error',
        message: 'stack trace here',
        requestId: 'req-7',
      }),
    );
    expect(text).toContain('reference req-7');
    expect(text).not.toContain('stack trace');
  });

  it('handles a failure that is not an ApiError', () => {
    expect(describeError(new Error('boom'))).toBe('Something went wrong. Please try again.');
  });
});

describe('applyApiError', () => {
  type Form = { email: string; password: string };
  const fields = ['email', 'password'] as const;

  it('puts field errors on their fields and has no form-level message', () => {
    const setError = vi.fn();
    const message = applyApiError<Form>(
      failure({ fieldErrors: { email: 'Invalid email', password: 'Too short' } }),
      setError,
      fields,
    );

    expect(message).toBeNull();
    expect(setError).toHaveBeenCalledWith('email', { type: 'server', message: 'Invalid email' });
    expect(setError).toHaveBeenCalledWith('password', { type: 'server', message: 'Too short' });
  });

  it('describes the error for the form when a complaint has no field to land on', () => {
    const setError = vi.fn();
    const message = applyApiError<Form>(
      failure({ fieldErrors: { email: 'Invalid email', '(root)': 'Body is not an object' } }),
      setError,
      fields,
    );

    expect(setError).toHaveBeenCalledOnce();
    expect(message).toBe('server words');
  });

  it('describes the error for the form when there are no field errors at all', () => {
    const setError = vi.fn();
    const message = applyApiError<Form>(
      failure({ status: 401, slug: 'invalid-credentials' }),
      setError,
      fields,
    );

    expect(setError).not.toHaveBeenCalled();
    expect(message).toBe('The email or password is incorrect.');
  });
});

describe('applyApiError with slug owners', () => {
  type Form = { currentPassword: string; newPassword: string };
  const fields = ['currentPassword', 'newPassword'] as const;
  const owners = { 'invalid-current-password': 'currentPassword' } as const;

  it('places a known problem under the field that owns it, and shows nothing above the form', () => {
    const setError = vi.fn();
    const message = applyApiError<Form>(
      failure({ status: 422, slug: 'invalid-current-password' }),
      setError,
      fields,
      owners,
    );

    expect(message).toBeNull();
    expect(setError).toHaveBeenCalledWith('currentPassword', {
      type: 'server',
      message: 'The current password is incorrect.',
    });
  });

  it('still describes a problem nobody owns for the form as a whole', () => {
    const setError = vi.fn();
    const message = applyApiError<Form>(
      failure({ status: 500, slug: 'internal-error', requestId: 'req-3' }),
      setError,
      fields,
      owners,
    );

    expect(setError).not.toHaveBeenCalled();
    expect(message).toContain('reference req-3');
  });
});

describe('safeNext', () => {
  it('keeps a path on this site, with its query', () => {
    expect(safeNext('/app/members?page=2')).toBe('/app/members?page=2');
  });

  it('defaults to the app when there is nothing to follow', () => {
    expect(safeNext(null)).toBe('/app');
    expect(safeNext(undefined)).toBe('/app');
    expect(safeNext('')).toBe('/app');
  });

  it.each([
    ['an absolute URL', 'https://evil.test/phish'],
    ['a protocol-relative URL', '//evil.test'],
    ['a backslash host', '/\\evil.test'],
    ['a scheme', 'javascript:alert(1)'],
    ['a relative path', 'app/members'],
    ['a newline smuggled in', '/app\n//evil.test'],
    ['a tab smuggled in', '/\t/evil.test'],
  ])('refuses %s', (_label, value) => {
    expect(safeNext(value)).toBe('/app');
  });
});
