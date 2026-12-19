import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRoutes, type RouteInfo } from './support/routes';
import { createTestApp, type TestApp } from './support/test-app';

/**
 * The API reference is generated from the code, so it can only drift in two
 * ways: a route that is missing or wrongly described in the document, or a
 * committed copy that is out of date. Both fail here (criterion 1.13).
 *
 * The committed copy lets someone browsing the repository read the API without
 * running anything. After an intentional API change, regenerate it with
 *   UPDATE_OPENAPI=1 pnpm --filter @fpp/api test:integration -- openapi
 */
const SNAPSHOT = fileURLToPath(new URL('../../../docs/api/openapi.json', import.meta.url));

interface Operation {
  summary?: string;
  tags?: string[];
  security?: Record<string, unknown>[];
  responses?: Record<string, unknown>;
}
type Spec = {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, Operation>>;
  components?: { securitySchemes?: Record<string, unknown> };
};

/** "/v1/organization/members/:userId/role" becomes "/v1/organization/members/{userId}/role". */
const toOpenApiPath = (path: string): string => path.replaceAll(/:([A-Za-z]+)/g, '{$1}');

describe('OpenAPI document', () => {
  let t: TestApp;
  let spec: Spec;
  let routes: RouteInfo[];

  beforeAll(async () => {
    t = await createTestApp();
    routes = listRoutes(t.app);
    spec = (await t.http.get('/docs/openapi.json').expect(200)).body as Spec;
  });
  afterAll(async () => {
    await t.close();
  });

  const operationOf = (route: RouteInfo): Operation | undefined => {
    const [method = '', path = ''] = route.signature.split(' ');
    return spec.paths[toOpenApiPath(path)]?.[method.toLowerCase()];
  };

  it('describes the API and declares the bearer scheme', () => {
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe('Financial Products Platform API');
    expect(spec.components?.securitySchemes).toHaveProperty('bearer');
  });

  it('documents every route the application registers', () => {
    expect(routes.length).toBeGreaterThanOrEqual(34);
    const missing = routes.filter((route) => !operationOf(route)).map((route) => route.signature);
    expect(missing, 'routes missing from the OpenAPI document').toEqual([]);
  });

  it('documents nothing that is not a real route', () => {
    const real = new Set(
      routes.map((route) => {
        const [method = '', path = ''] = route.signature.split(' ');
        return `${method.toLowerCase()} ${toOpenApiPath(path)}`;
      }),
    );
    const documented = Object.entries(spec.paths).flatMap(([path, operations]) =>
      Object.keys(operations).map((method) => `${method} ${path}`),
    );
    expect(documented.filter((entry) => !real.has(entry))).toEqual([]);
  });

  it('gives every operation a summary and a tag, so the reference reads as documentation', () => {
    const undocumented = routes
      .filter((route) => {
        const operation = operationOf(route);
        return !operation?.summary?.trim() || !operation.tags?.length;
      })
      .map((route) => route.signature);
    expect(undocumented).toEqual([]);
  });

  it('marks exactly the authenticated routes as requiring a bearer token', () => {
    const wrong = routes
      .filter((route) => {
        const requiresBearer = (operationOf(route)?.security ?? []).some(
          (entry) => 'bearer' in entry,
        );
        return requiresBearer === route.isPublic;
      })
      .map(
        (route) =>
          `${route.signature} (${route.isPublic ? 'public but secured' : 'protected but not marked secured'})`,
      );
    expect(wrong).toEqual([]);
  });

  it('documents the success response of every operation', () => {
    const lacking = routes
      .filter((route) => {
        const codes = Object.keys(operationOf(route)?.responses ?? {});
        return !codes.some((code) => code.startsWith('2'));
      })
      .map((route) => route.signature);
    expect(lacking).toEqual([]);
  });

  describe('committed snapshot (docs/api/openapi.json)', () => {
    it('matches what the application emits', () => {
      if (process.env.UPDATE_OPENAPI === '1') {
        mkdirSync(dirname(SNAPSHOT), { recursive: true });
        writeFileSync(SNAPSHOT, `${JSON.stringify(spec, null, 2)}\n`);
      }

      let committed: unknown;
      try {
        committed = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
      } catch {
        throw new Error('docs/api/openapi.json is missing. Generate it with UPDATE_OPENAPI=1.');
      }
      // Compared as data, so formatting never causes a false alarm; the message says how to fix a real one.
      expect(
        committed,
        'docs/api/openapi.json is out of date. Regenerate it with UPDATE_OPENAPI=1 and commit it.',
      ).toEqual(spec);
    });
  });
});
