import type { AccessTokenResponse } from '@fpp/contracts';
import type { Response } from 'express';
import type { AppConfig } from '../../config/app-config';
import type { AuthTokens } from './auth.service';
import { setRefreshCookie } from './refresh-cookie';

/**
 * The one place that turns a completed authentication into an HTTP response:
 * the refresh token goes into its HttpOnly cookie and never into the body.
 */
export function authenticatedResponse(
  response: Response,
  config: AppConfig,
  tokens: AuthTokens,
): AccessTokenResponse {
  setRefreshCookie(response, config, tokens.refresh);
  return {
    status: 'AUTHENTICATED',
    accessToken: tokens.accessToken,
    tokenType: 'Bearer',
    expiresIn: tokens.expiresIn,
  };
}
