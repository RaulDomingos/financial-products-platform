import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@fpp/contracts';

export const ROUTE_POLICY_KEY = 'authz:policy';

/**
 * What a route requires beyond a valid sign-in. Every non-public route declares
 * exactly one (ADR-009); the permissions guard denies any that does not.
 */
export type RoutePolicy =
  | { kind: 'permission'; permission: Permission }
  | { kind: 'any_authenticated' }
  | { kind: 'platform_admin' };

/** The caller's role in the ACTIVE organization must grant this permission. */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(ROUTE_POLICY_KEY, { kind: 'permission', permission } satisfies RoutePolicy);

/** Any signed-in user, whatever their organization: own profile, sessions, password, MFA. */
export const AnyAuthenticated = () =>
  SetMetadata(ROUTE_POLICY_KEY, { kind: 'any_authenticated' } satisfies RoutePolicy);

/** The platform-operator flag. It grants no access to tenant data. */
export const PlatformAdminOnly = () =>
  SetMetadata(ROUTE_POLICY_KEY, { kind: 'platform_admin' } satisfies RoutePolicy);
