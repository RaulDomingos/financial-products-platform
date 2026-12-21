import { createAuthApi, type AuthApi } from './auth-api';
import { createApiClient, type ApiClient, type ApiClientOptions } from './client';
import { createSecurityApi, type SecurityApi } from './security-api';
import { createSessionsApi, type SessionsApi } from './sessions-api';

export interface WebApi {
  client: ApiClient;
  auth: AuthApi;
  sessions: SessionsApi;
  security: SecurityApi;
}

/** Wires every endpoint group to one client, so they share a single access token. */
export function createWebApi(options?: ApiClientOptions): WebApi {
  const client = createApiClient(options);
  return {
    client,
    auth: createAuthApi(client),
    sessions: createSessionsApi(client),
    security: createSecurityApi(client),
  };
}

/** The instance the running app uses. Tests build their own with a fake fetch. */
export const webApi = createWebApi();

export { ApiError, isApiError } from './api-error';
