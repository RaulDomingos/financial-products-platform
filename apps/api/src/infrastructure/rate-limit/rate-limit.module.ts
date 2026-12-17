import { Module } from '@nestjs/common';
import { SetMetadata } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfig } from '../../config/app-config';

const STRICT_KEY = 'rateLimit:strict';

/** Applies the strict credential-endpoint budget to a controller or route. */
export const StrictRateLimit = () => SetMetadata(STRICT_KEY, true);

const isStrict = (context: { getHandler: () => object; getClass: () => object }): boolean =>
  Reflect.getMetadata(STRICT_KEY, context.getHandler()) === true ||
  Reflect.getMetadata(STRICT_KEY, context.getClass()) === true;

/**
 * Two per-IP budgets, counted in memory (ADR note: moves to Redis in Milestone 4
 * so limits hold across API instances):
 * - `default`: every route, generous;
 * - `strict`: only routes marked @StrictRateLimit(), where guessing attacks concentrate.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        errorMessage: 'Too many requests. Please slow down and try again shortly.',
        throttlers: [
          { name: 'default', ttl: 60_000, limit: config.env.RATE_LIMIT_PER_MINUTE },
          {
            name: 'strict',
            ttl: 60_000,
            limit: config.env.AUTH_RATE_LIMIT_PER_MINUTE,
            skipIf: (context) => !isStrict(context),
          },
        ],
      }),
    }),
  ],
  exports: [ThrottlerModule],
})
export class RateLimitModule {}
