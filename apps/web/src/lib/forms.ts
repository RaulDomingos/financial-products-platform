import type { Route } from 'next';
import type { FieldPath, FieldValues, UseFormSetError } from 'react-hook-form';
import { ApiError } from './api/api-error';

/**
 * Plain-language messages for the error slugs screens are likely to meet. The server's own
 * `detail` is written for developers; these are written for the person at the keyboard.
 * Anything not listed falls back to the server's message.
 */
const MESSAGES: Readonly<Record<string, string>> = {
  'invalid-credentials': 'The email or password is incorrect.',
  'email-already-registered': 'An account with this email already exists. Try signing in instead.',
  'invalid-mfa-code': 'That code is not valid. Check your authenticator app and try again.',
  'invalid-mfa-token': 'This sign-in attempt is no longer valid. Please start again.',
  'mfa-token-expired': 'Your sign-in took too long. Please start again.',
  'invalid-reset-token': 'This reset link is invalid or has expired. Request a new one.',
  'invalid-invitation': 'This invitation is invalid, has expired, or was already used.',
  'invalid-current-password': 'The current password is incorrect.',
  'password-unchanged': 'Choose a password different from your current one.',
  'network-error': 'The server could not be reached. Check your connection and try again.',
  'invalid-response': 'The server sent a response this app could not read. Try again shortly.',
};

/**
 * The text to show for a failed action. 5xx errors never expose server wording, only the request
 * id support can look up; rate limits say how long to wait when the server tells us.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Please try again.';

  if (error.status === 429) {
    return error.retryAfterSeconds === undefined
      ? 'Too many attempts. Please wait a moment and try again.'
      : `Too many attempts. Please try again in ${error.retryAfterSeconds} seconds.`;
  }

  const known = MESSAGES[error.slug];
  if (known !== undefined) return known;

  if (error.status >= 500) {
    const reference = error.requestId === undefined ? '' : ` (reference ${error.requestId})`;
    return `Something went wrong on our side. Please try again shortly${reference}.`;
  }

  return error.message;
}

/**
 * Copies server-side field errors onto the matching form fields. Returns the message to show for
 * the form as a whole: the description of the error when no field could take it (a rejected
 * login, an expired token), and null when every complaint landed on a field.
 *
 * `slugFields` names the field that owns a given error slug, for failures the server reports as one
 * problem rather than as a field list (a wrong current password belongs under that field).
 */
export function applyApiError<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly FieldPath<T>[],
  slugFields: Readonly<Record<string, FieldPath<T>>> = {},
): string | null {
  if (!(error instanceof ApiError)) return describeError(error);

  const owner = slugFields[error.slug];
  if (owner !== undefined) {
    setError(owner, { type: 'server', message: describeError(error) });
    return null;
  }

  let placed = 0;
  for (const [path, message] of Object.entries(error.fieldErrors)) {
    const field = fields.find((candidate) => candidate === path);
    if (field === undefined) continue;
    setError(field, { type: 'server', message });
    placed += 1;
  }

  const complaints = Object.keys(error.fieldErrors).length;
  return complaints > 0 && placed === complaints ? null : describeError(error);
}

const DEFAULT_DESTINATION: Route = '/app';

/**
 * Where to send the user after signing in. The `next` parameter comes from the address bar, so it
 * is attacker-controlled: only a path on this site is accepted. "//evil.test" and "/\evil.test"
 * look like paths but browsers treat them as another host, which would turn the login page into
 * an open redirect that lends this site's credibility to a phishing page.
 */
export function safeNext(next: string | null | undefined): Route {
  if (typeof next !== 'string') return DEFAULT_DESTINATION;
  const isLocalPath = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\');
  const hasControlCharacter = [...next].some((char) => char.charCodeAt(0) < 0x20);
  // next/navigation cannot prove a runtime string is a route, so the one cast lives here, after the checks.
  return isLocalPath && !hasControlCharacter ? (next as Route) : DEFAULT_DESTINATION;
}
