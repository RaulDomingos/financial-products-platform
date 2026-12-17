import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppConfig } from './config/app-config';

export const API_PREFIX = 'v1';

/**
 * HTTP-level configuration shared by `main.ts` and the integration test
 * harness, so tests exercise exactly the middleware stack production runs.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(AppConfig);
  const express = app as NestExpressApplication;

  app.useLogger(app.get(Logger));
  express.set('trust proxy', config.env.TRUST_PROXY_HOPS);
  express.disable('x-powered-by');
  express.useBodyParser('json', { limit: '256kb' });

  app.use(
    helmet({
      // The API serves JSON only; Swagger UI needs inline assets on /docs.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(cookieParser());
  app.enableCors({
    origin: config.env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });

  app.setGlobalPrefix(API_PREFIX, { exclude: ['health/live', 'health/ready'] });
  app.enableShutdownHooks();

  setupOpenApi(app);
}

function setupOpenApi(app: INestApplication): void {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Financial Products Platform API')
      .setDescription(
        'Multi-tenant API to configure, simulate and monitor structured financial products. ' +
          'All institutions, products and market data are fictional. Errors follow RFC 9457.',
      )
      .setVersion('0.1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
      .build(),
  );
  SwaggerModule.setup('docs', app, cleanupOpenApiDoc(document), {
    jsonDocumentUrl: 'docs/openapi.json',
  });
}
