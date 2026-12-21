import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api/api-error';

const MAX_RETRIES = 2;

/**
 * Retry only what could succeed on a second try: an unreachable server or a 5xx.
 * A 4xx is the server's considered answer (not found, forbidden, invalid), and asking
 * again would only repeat it, and for auth failures would add load.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES) return false;
  if (error instanceof ApiError) return error.status === 0 || error.status >= 500;
  return false;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 30_000 },
      // A mutation is a user action with side effects: never repeat it on their behalf.
      mutations: { retry: false },
    },
  });
}
