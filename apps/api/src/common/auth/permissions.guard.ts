import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { roleHasPermission } from '@fpp/contracts';
import { ProblemException, Problems } from '../http/problem.exception';
import type { AuthenticatedRequest } from './auth-context';
import { IS_PUBLIC_KEY } from './public.decorator';
import { ROUTE_POLICY_KEY, type RoutePolicy } from './route-policy';

/**
 * Enforces the policy each route declares (ADR-009). Runs after the
 * authentication guard, so it decides on the AuthContext rebuilt from the
 * database for THIS request.
 *
 * It is deny-by-default: a route that is neither public nor annotated is
 * refused and reported, so a forgotten annotation fails closed.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  private readonly logger = new Logger(PermissionsGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true;

    const policy = this.reflector.getAllAndOverride<RoutePolicy | undefined>(
      ROUTE_POLICY_KEY,
      targets,
    );
    if (!policy) {
      this.logger.error(
        `${context.getClass().name}.${context.getHandler().name} declares no authorization policy: request denied`,
      );
      throw Problems.forbidden();
    }

    const auth = context.switchToHttp().getRequest<AuthenticatedRequest>().auth;
    // The authentication guard always runs first; reaching here without it is a wiring bug.
    if (!auth) throw Problems.unauthorized();

    switch (policy.kind) {
      case 'any_authenticated':
        return true;
      case 'platform_admin':
        if (!auth.isPlatformAdmin)
          throw Problems.forbidden('Platform administrator access is required.');
        return true;
      case 'permission':
        if (!auth.organization) {
          throw new ProblemException(
            HttpStatus.FORBIDDEN,
            'no-active-organization',
            'Forbidden',
            'This action needs an active organization. Switch to one you belong to.',
          );
        }
        if (!roleHasPermission(auth.organization.role, policy.permission))
          throw Problems.forbidden();
        return true;
    }
  }
}
