import { RequestMethod, type INestApplication, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../src/common/auth/public.decorator';
import { ROUTE_POLICY_KEY, type RoutePolicy } from '../../src/common/auth/route-policy';

export interface RouteInfo {
  /** For example "POST /v1/auth/login". */
  signature: string;
  controller: string;
  handler: string;
  isPublic: boolean;
  policy: RoutePolicy | undefined;
}

const join = (...parts: (string | undefined)[]): string =>
  '/' +
  parts
    .flatMap((part) => (part ?? '').split('/'))
    .filter(Boolean)
    .join('/');

/**
 * Lists every controller route the running application registered, with the
 * authorization metadata the permissions guard will see. Reads Nest's own
 * module graph, so a route added anywhere shows up without being listed here.
 */
export function listRoutes(app: INestApplication, globalPrefix = 'v1'): RouteInfo[] {
  const reflector = new Reflector();
  const routes: RouteInfo[] = [];

  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as Type<object> | null;
      if (!controller) continue;
      const basePath = Reflect.getMetadata(PATH_METADATA, controller) as string | undefined;

      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;

        const routePath = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        // Health probes are excluded from the global prefix in bootstrap.ts.
        const prefix = controller.name === 'HealthController' ? undefined : globalPrefix;
        routes.push({
          signature: `${RequestMethod[method]} ${join(prefix, basePath, routePath)}`,
          controller: controller.name,
          handler: name,
          isPublic:
            reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
              handler,
              controller,
            ]) === true,
          policy: reflector.getAllAndOverride<RoutePolicy | undefined>(ROUTE_POLICY_KEY, [
            handler,
            controller,
          ]),
        });
      }
    }
  }
  return routes.sort((a, b) => a.signature.localeCompare(b.signature));
}
