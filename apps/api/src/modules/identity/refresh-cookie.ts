import type { Response } from 'express';
import type { AppConfig } from '../../config/app-config';
import type { IssuedRefreshToken } from './session.service';

export const REFRESH_COOKIE = 'fpp_refresh';

/**
 * The refresh token lives in an HttpOnly, SameSite=Strict cookie scoped to the
 * auth routes: JavaScript cannot read it (XSS), other sites cannot trigger a
 * request that carries it (CSRF), and the browser sends it nowhere else.
 */
function cookieOptions(config: AppConfig) {
  return {
    httpOnly: true,
    secure: config.env.COOKIE_SECURE,
    sameSite: 'strict',
    path: '/v1/auth',
  } as const;
}

export function setRefreshCookie(
  response: Response,
  config: AppConfig,
  refresh: IssuedRefreshToken,
): void {
  response.cookie(REFRESH_COOKIE, refresh.token, {
    ...cookieOptions(config),
    expires: refresh.expiresAt,
  });
}

export function clearRefreshCookie(response: Response, config: AppConfig): void {
  response.clearCookie(REFRESH_COOKIE, cookieOptions(config));
}
