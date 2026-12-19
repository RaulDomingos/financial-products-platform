import { type ExecutionContext, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ORGANIZATION_ROLES,
  PERMISSIONS,
  roleHasPermission,
  type OrganizationRole,
} from '@fpp/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProblemException } from '../http/problem.exception';
import type { AuthContext } from './auth-context';
import { PermissionsGuard } from './permissions.guard';
import { Public } from './public.decorator';
import {
  AnyAuthenticated,
  PlatformAdminOnly,
  RequirePermission,
  ROUTE_POLICY_KEY,
} from './route-policy';

class Controller {
  unannotated(): void {}
  @Public() open(): void {}
  @AnyAuthenticated() anyone(): void {}
  @PlatformAdminOnly() operators(): void {}
  @RequirePermission('members:manage') manageMembers(): void {}
}

@AnyAuthenticated()
class ClassLevelController {
  inherits(): void {}
  @RequirePermission('audit:read') overrides(): void {}
}

const guard = new PermissionsGuard(new Reflector());

function contextFor(
  controller: new () => object,
  method: string,
  auth?: Partial<AuthContext>,
): ExecutionContext {
  const handler = (controller.prototype as Record<string, () => void>)[method] as () => void;
  const request = auth
    ? { auth: { userId: 'u', sessionId: 's', isPlatformAdmin: false, organization: null, ...auth } }
    : {};
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const inOrg = (role: OrganizationRole): Partial<AuthContext> => ({
  organization: { id: 'org', name: 'Org', slug: 'org', role },
});

const statusOf = (action: () => unknown): { status: number; type: string } | 'allowed' => {
  try {
    action();
    return 'allowed';
  } catch (error) {
    if (error instanceof ProblemException)
      return { status: error.getStatus(), type: error.problemType };
    throw error;
  }
};

afterEach(() => vi.restoreAllMocks());

describe('PermissionsGuard', () => {
  it('lets public routes through, even without authentication', () => {
    expect(guard.canActivate(contextFor(Controller, 'open'))).toBe(true);
  });

  it('denies a route with no declared policy and reports it', () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const result = statusOf(() =>
      guard.canActivate(contextFor(Controller, 'unannotated', inOrg('ORG_ADMIN'))),
    );

    expect(result).toEqual({ status: 403, type: 'forbidden' });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('Controller.unannotated declares no authorization policy'),
    );
  });

  it('denies an unannotated route even to a platform administrator', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const result = statusOf(() =>
      guard.canActivate(
        contextFor(Controller, 'unannotated', { isPlatformAdmin: true, ...inOrg('ORG_ADMIN') }),
      ),
    );
    expect(result).toEqual({ status: 403, type: 'forbidden' });
  });

  it('answers 401 when authentication did not run', () => {
    expect(statusOf(() => guard.canActivate(contextFor(Controller, 'anyone')))).toEqual({
      status: 401,
      type: 'unauthorized',
    });
  });

  it('lets any signed-in user through an @AnyAuthenticated route, with or without an organization', () => {
    expect(guard.canActivate(contextFor(Controller, 'anyone', {}))).toBe(true);
    expect(guard.canActivate(contextFor(Controller, 'anyone', inOrg('VIEWER')))).toBe(true);
  });

  it('requires the platform-administrator flag on @PlatformAdminOnly routes', () => {
    expect(
      statusOf(() => guard.canActivate(contextFor(Controller, 'operators', inOrg('ORG_ADMIN')))),
    ).toEqual({
      status: 403,
      type: 'forbidden',
    });
    expect(guard.canActivate(contextFor(Controller, 'operators', { isPlatformAdmin: true }))).toBe(
      true,
    );
  });

  it('applies the permission matrix exactly: every role against every permission', () => {
    for (const permission of PERMISSIONS) {
      const handler = (): void => undefined;
      Reflect.defineMetadata(ROUTE_POLICY_KEY, { kind: 'permission', permission }, handler);
      for (const role of ORGANIZATION_ROLES) {
        const context = {
          getHandler: () => handler,
          getClass: () => Controller,
          switchToHttp: () => ({
            getRequest: () => ({
              auth: { userId: 'u', sessionId: 's', isPlatformAdmin: false, ...inOrg(role) },
            }),
          }),
        } as unknown as ExecutionContext;

        const decision = statusOf(() => guard.canActivate(context));

        const expected = roleHasPermission(role, permission);
        expect(decision === 'allowed', `${role} / ${permission}`).toBe(expected);
        if (!expected) expect(decision).toEqual({ status: 403, type: 'forbidden' });
      }
    }
  });

  it('answers a distinct 403 when a permission route is called with no active organization', () => {
    expect(statusOf(() => guard.canActivate(contextFor(Controller, 'manageMembers', {})))).toEqual({
      status: 403,
      type: 'no-active-organization',
    });
  });

  it('gives a platform administrator no tenant access beyond their own role in the organization', () => {
    const asViewer = { isPlatformAdmin: true, ...inOrg('VIEWER') };
    expect(
      statusOf(() => guard.canActivate(contextFor(Controller, 'manageMembers', asViewer))),
    ).toEqual({
      status: 403,
      type: 'forbidden',
    });
    expect(
      statusOf(() =>
        guard.canActivate(contextFor(Controller, 'manageMembers', { isPlatformAdmin: true })),
      ),
    ).toEqual({ status: 403, type: 'no-active-organization' });
  });

  it('lets a handler policy override the controller policy, and inherits it otherwise', () => {
    expect(guard.canActivate(contextFor(ClassLevelController, 'inherits', {}))).toBe(true);
    expect(
      statusOf(() =>
        guard.canActivate(contextFor(ClassLevelController, 'overrides', inOrg('VIEWER'))),
      ),
    ).toEqual({
      status: 403,
      type: 'forbidden',
    });
    expect(
      guard.canActivate(contextFor(ClassLevelController, 'overrides', inOrg('ORG_ADMIN'))),
    ).toBe(true);
  });
});
