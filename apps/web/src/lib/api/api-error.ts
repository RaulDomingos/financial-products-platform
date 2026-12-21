import { problemDetailsSchema } from '@fpp/contracts';

const PROBLEM_TYPE_BASE = 'https://errors.fpp.dev/';

/** Slugs the client itself produces when there is no usable problem document to read. */
export const CLIENT_SLUGS = {
  network: 'network-error',
  invalidResponse: 'invalid-response',
} as const;

export interface ApiErrorInit {
  status: number;
  slug: string;
  message: string;
  requestId?: string | undefined;
  fieldErrors?: Record<string, string> | undefined;
  retryAfterSeconds?: number | undefined;
}

/**
 * Every failed call surfaces as this one type. Screens branch on `slug` (a stable
 * identifier from the problem `type`), never on message text, which is for people.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly slug: string;
  readonly requestId: string | undefined;
  /** First message per request field, keyed by the field path the server reported. */
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly retryAfterSeconds: number | undefined;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.slug = init.slug;
    this.requestId = init.requestId;
    this.fieldErrors = init.fieldErrors ?? {};
    this.retryAfterSeconds = init.retryAfterSeconds;
  }

  is(slug: string): boolean {
    return this.slug === slug;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/** "https://errors.fpp.dev/invalid-credentials" becomes "invalid-credentials". */
export function slugFromType(type: string): string {
  return type.startsWith(PROBLEM_TYPE_BASE) ? type.slice(PROBLEM_TYPE_BASE.length) : type;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : undefined;
}

/**
 * Builds an ApiError from a failed response. The API always answers with RFC 9457
 * problem details, but a proxy or load balancer in front of it may not (a 502 while
 * the API restarts), so anything unreadable degrades to a generic error keyed by status.
 */
export async function apiErrorFromResponse(response: Response): Promise<ApiError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'));

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }

  const parsed = problemDetailsSchema.safeParse(body);
  if (!parsed.success) {
    return new ApiError({
      status: response.status,
      slug: `http-${response.status}`,
      message: response.statusText || 'The request failed.',
      retryAfterSeconds,
    });
  }

  const problem = parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of problem.errors ?? []) {
    fieldErrors[issue.path] ??= issue.message;
  }

  return new ApiError({
    status: problem.status,
    slug: slugFromType(problem.type),
    message: problem.detail ?? problem.title,
    requestId: problem.requestId,
    fieldErrors,
    retryAfterSeconds,
  });
}

export function networkError(): ApiError {
  return new ApiError({
    status: 0,
    slug: CLIENT_SLUGS.network,
    message: 'The server could not be reached. Check your connection and try again.',
  });
}

export function invalidResponseError(requestId?: string): ApiError {
  return new ApiError({
    status: 502,
    slug: CLIENT_SLUGS.invalidResponse,
    message: 'The server sent a response this app does not understand.',
    requestId,
  });
}
