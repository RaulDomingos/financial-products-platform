import type { Env } from './env';

/**
 * Typed configuration injected through DI. Wrapping the parsed env in a class
 * gives Nest a stable injection token and keeps `process.env` out of business code.
 */
export class AppConfig {
  constructor(readonly env: Env) {}

  get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }
}
