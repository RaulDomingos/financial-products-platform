import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { OrganizationRole } from '@fpp/contracts';
import type { Request } from 'express';
import { Problems } from '../http/problem.exception';

export interface ActiveOrganization {
  id: string;
  name: string;
  slug: string;
  role: OrganizationRole;
}

/**
 * The authenticated caller, rebuilt from the database on every request by the
 * auth guard. Tenant scope always comes from here, never from the URL or body
 * (ADR-005).
 */
export interface AuthContext {
  userId: string;
  sessionId: string;
  isPlatformAdmin: boolean;
  /** Null when the session has no active organization (none, removed or suspended). */
  organization: ActiveOrganization | null;
}

/**
 * The organization a tenant-scoped operation runs against. The permissions guard
 * already refuses callers without one, so this is a type-narrowing backstop:
 * if a route ever forgot its policy, the service still fails closed.
 */
export function requireOrganization(auth: AuthContext): ActiveOrganization {
  if (!auth.organization) throw Problems.forbidden();
  return auth.organization;
}

export type AuthenticatedRequest = Request & { auth?: AuthContext };

/** Injects the authenticated context into a controller method. */
export const Auth = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthContext => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.auth) throw Problems.unauthorized();
    return request.auth;
  },
);
