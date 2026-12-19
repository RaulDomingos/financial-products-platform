import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication, Type } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { PrismaClient } from '@fpp/database';
import { Client } from 'pg';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { inject } from 'vitest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { AppConfig } from '../../src/config/app-config';
import { parseEnv } from '../../src/config/env';
import { TEMPLATE_DATABASE, withDatabase } from './global-setup';

export interface TestApp {
  app: INestApplication;
  http: TestAgent;
  prisma: PrismaClient;
  close: () => Promise<void>;
}

export interface TestAppOptions {
  env?: Record<string, string>;
  /** Extra modules, for test-only controllers that probe framework behaviour. */
  imports?: Type<unknown>[];
  override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}

export const TEST_ENV = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WEB_APP_URL: 'http://localhost:3000',
  JWT_ACCESS_SECRET: 'integration-test-secret-that-is-long-enough-123',
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  COOKIE_SECURE: 'false',
  MAIL_TRANSPORT: 'memory',
  // Generous by default so suites can log in repeatedly; the rate-limit suite lowers it.
  RATE_LIMIT_PER_MINUTE: '100000',
  AUTH_RATE_LIMIT_PER_MINUTE: '100000',
} as const;

/**
 * Boots the real AppModule against a fresh database cloned from the migrated
 * template. Only configuration and outbound adapters are overridden.
 */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const adminUrl = inject('databaseAdminUrl');
  const database = `fpp_test_${randomUUID().replaceAll('-', '')}`;
  await runAdminQuery(adminUrl, `CREATE DATABASE ${database} TEMPLATE ${TEMPLATE_DATABASE}`);

  const config = new AppConfig(
    parseEnv({ ...TEST_ENV, DATABASE_URL: withDatabase(adminUrl, database), ...options.env }),
  );

  let builder = Test.createTestingModule({ imports: [AppModule, ...(options.imports ?? [])] })
    .overrideProvider(AppConfig)
    .useValue(config);
  if (options.override) builder = options.override(builder);

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();

  return {
    app,
    http: request(app.getHttpServer() as Server),
    prisma: app.get(PrismaClient),
    close: async () => {
      await app.close();
      await runAdminQuery(adminUrl, `DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    },
  };
}

async function runAdminQuery(adminUrl: string, sql: string): Promise<void> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}
