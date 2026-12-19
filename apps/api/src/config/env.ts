import { z } from 'zod';

const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

const PLACEHOLDER_SECRET = 'change-me-to-a-long-random-secret-of-at-least-32-bytes';

/**
 * Environment contract. The process refuses to start on any violation, so a
 * misconfigured deployment fails loudly at boot instead of at the first request.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    WEB_APP_URL: z.url(),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    SESSION_MAX_AGE_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    MFA_ENCRYPTION_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, {
      message: 'MFA_ENCRYPTION_KEY must be exactly 32 bytes encoded as base64',
    }),
    COOKIE_SECURE: booleanFromString.default(true),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    /** log: print emails to the console (development). memory: keep them in an outbox (tests). smtp: deliver. */
    MAIL_TRANSPORT: z.enum(['log', 'memory', 'smtp']).default('log'),
    MAIL_FROM: z.string().min(3).default('Financial Products Platform <no-reply@fpp.example>'),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }).optional(),
    /** Requests per minute per client IP across the whole API. */
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
    /** Requests per minute per client IP on credential endpoints (register, login, refresh...). */
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
    /** How long an emailed invitation stays valid. */
    INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    /** Invitations one organization may issue per hour (re-sends count), so the endpoint cannot be used to flood third parties. */
    INVITATION_RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(20),
  })
  .superRefine((env, ctx) => {
    if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_URL'],
        message: 'SMTP_URL is required when MAIL_TRANSPORT=smtp',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.MAIL_TRANSPORT !== 'smtp') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_TRANSPORT'],
        message: 'Production must deliver email over smtp (log and memory drop messages)',
      });
    }
    if (env.JWT_ACCESS_SECRET === PLACEHOLDER_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_ACCESS_SECRET'],
        message: 'Placeholder secret in production',
      });
    }
    if (/^A+=*$/.test(env.MFA_ENCRYPTION_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY'],
        message: 'Placeholder key in production',
      });
    }
    if (!env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SECURE'],
        message: 'Cookies must be Secure in production',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
