import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Client } from 'pg';
import type { TestProject } from 'vitest/node';

export const TEMPLATE_DATABASE = 'fpp_test_template';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Connection string to the maintenance database of the test cluster. */
    databaseAdminUrl: string;
  }
}

/**
 * Provides a real PostgreSQL for integration tests:
 * - CI sets TEST_DATABASE_ADMIN_URL (a postgres:18 service container);
 * - locally an ephemeral embedded PostgreSQL 18 cluster is started.
 * Migrations run once into a template database; each test file then clones it
 * (CREATE DATABASE ... TEMPLATE), which takes milliseconds and isolates files.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  let adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
  let embedded: EmbeddedPostgres | undefined;
  let dataDir: string | undefined;

  if (!adminUrl) {
    const port = await findFreePort();
    dataDir = mkdtempSync(join(tmpdir(), 'fpp-pg-'));
    embedded = new EmbeddedPostgres({
      databaseDir: dataDir,
      port,
      user: 'fpp',
      password: 'fpp',
      persistent: false,
      onLog: () => {},
    });
    await embedded.initialise();
    await embedded.start();
    adminUrl = `postgresql://fpp:fpp@localhost:${port}/postgres`;
  }

  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DATABASE} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEMPLATE_DATABASE}`);
  await admin.end();

  execSync('pnpm exec prisma migrate deploy', {
    cwd: resolve(import.meta.dirname, '../../../../packages/database'),
    env: { ...process.env, DATABASE_URL: withDatabase(adminUrl, TEMPLATE_DATABASE) },
    stdio: 'pipe',
  });

  project.provide('databaseAdminUrl', adminUrl);

  return async () => {
    await embedded?.stop();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  };
}

export function withDatabase(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

function findFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') resolvePort(address.port);
        else reject(new Error('Could not determine a free port'));
      });
    });
  });
}
