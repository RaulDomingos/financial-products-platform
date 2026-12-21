import { describe, expect, it } from 'vitest';
import { ApiError } from './api/api-error';
import { createQueryClient, shouldRetry } from './query-client';

const failure = (status: number) => new ApiError({ status, slug: 'x', message: 'x' });

describe('shouldRetry', () => {
  it('retries an unreachable server', () => {
    expect(shouldRetry(0, failure(0))).toBe(true);
  });

  it('retries server errors', () => {
    expect(shouldRetry(0, failure(500))).toBe(true);
    expect(shouldRetry(1, failure(503))).toBe(true);
  });

  it('does not retry the answers a client error gives', () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      expect(shouldRetry(0, failure(status))).toBe(false);
    }
  });

  it('gives up after two retries', () => {
    expect(shouldRetry(2, failure(500))).toBe(false);
  });

  it('does not retry an error it does not recognise', () => {
    expect(shouldRetry(0, new Error('bug'))).toBe(false);
  });
});

describe('createQueryClient', () => {
  it('never retries mutations', () => {
    expect(createQueryClient().getDefaultOptions().mutations?.retry).toBe(false);
  });
});
