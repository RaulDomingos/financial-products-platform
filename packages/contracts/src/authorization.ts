import { z } from 'zod';

/**
 * Organization-level roles. "Platform Administrator" is intentionally absent:
 * it is a user-level flag that grants access to /v1/admin only, never to
 * tenant data (see docs/security/security-model.md).
 */
export const ORGANIZATION_ROLES = [
  'ORG_ADMIN',
  'PRODUCT_MANAGER',
  'FINANCIAL_ANALYST',
  'PORTFOLIO_MANAGER',
  'VIEWER',
] as const;

export const organizationRoleSchema = z.enum(ORGANIZATION_ROLES);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;

export const ROLE_LABELS: Record<OrganizationRole, string> = {
  ORG_ADMIN: 'Organization Administrator',
  PRODUCT_MANAGER: 'Product Manager',
  FINANCIAL_ANALYST: 'Financial Analyst',
  PORTFOLIO_MANAGER: 'Portfolio Manager',
  VIEWER: 'Read-only User',
};

export const PERMISSIONS = [
  'organization:read',
  'organization:update',
  'members:read',
  'members:manage',
  'audit:read',
  'products:read',
  'products:write',
  'products:approve',
  'simulations:read',
  'simulations:run',
  'portfolios:read',
  'portfolios:write',
  'reports:generate',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const READ_ONLY: readonly Permission[] = [
  'organization:read',
  'members:read',
  'products:read',
  'simulations:read',
  'portfolios:read',
];

/**
 * Role → permission matrix. The API is the authority; the web app reads the
 * same table only to hide actions the API would reject anyway.
 */
export const ROLE_PERMISSIONS: Record<OrganizationRole, ReadonlySet<Permission>> = {
  ORG_ADMIN: new Set(PERMISSIONS),
  PRODUCT_MANAGER: new Set([
    ...READ_ONLY,
    'products:write',
    'products:approve',
    'simulations:run',
    'reports:generate',
  ]),
  FINANCIAL_ANALYST: new Set([...READ_ONLY, 'simulations:run', 'reports:generate']),
  PORTFOLIO_MANAGER: new Set([
    ...READ_ONLY,
    'portfolios:write',
    'simulations:run',
    'reports:generate',
  ]),
  VIEWER: new Set(READ_ONLY),
};

export function roleHasPermission(role: OrganizationRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function permissionsForRole(role: OrganizationRole): Permission[] {
  return PERMISSIONS.filter((permission) => ROLE_PERMISSIONS[role].has(permission));
}
