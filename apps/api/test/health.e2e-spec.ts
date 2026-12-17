import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './support/test-app';

describe('health and platform conventions', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('reports liveness without the version prefix', async () => {
    await t.http.get('/health/live').expect(200, { status: 'ok' });
  });

  it('reports readiness after querying the database', async () => {
    const response = await t.http.get('/health/ready').expect(200);
    expect(response.body).toEqual({ status: 'ok', checks: { database: 'up' } });
  });

  it('renders unknown routes as RFC 9457 problem details with a request id', async () => {
    const response = await t.http
      .get('/v1/does-not-exist')
      .set('x-request-id', 'test-request-0001')
      .expect(404);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body).toMatchObject({
      type: 'https://errors.fpp.dev/not-found',
      status: 404,
      instance: '/v1/does-not-exist',
      requestId: 'test-request-0001',
    });
  });

  it('sets security headers and hides the framework', async () => {
    const response = await t.http.get('/health/live');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('serves the OpenAPI document', async () => {
    const response = await t.http.get('/docs/openapi.json').expect(200);
    expect(response.body.info.title).toBe('Financial Products Platform API');
  });
});
