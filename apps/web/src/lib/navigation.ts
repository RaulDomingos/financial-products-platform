import type { MeResponse, Permission } from '@fpp/contracts';
import type { Route } from 'next';

export interface NavItem {
  label: string;
  href: Route;
  /** Shown only to users who hold this permission in the active organization. */
  permission?: Permission;
  /** Shown only to platform operators. */
  platformAdminOnly?: boolean;
}

/**
 * The navigation, in order. Every item points at a page that exists (typed routes enforce that), so an item is added together with its page.
 * Hiding an item is a convenience; the API still checks every request.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { label: 'Home', href: '/app' },
  { label: 'Sessions', href: '/app/sessions' },
  { label: 'Security', href: '/app/security' },
];

/** The items this user should see. An item with no condition is for everyone signed in. */
export function visibleNavItems(items: readonly NavItem[], me: MeResponse): NavItem[] {
  return items.filter((item) => {
    if (item.platformAdminOnly && !me.user.isPlatformAdmin) return false;
    if (item.permission !== undefined && !me.permissions.includes(item.permission)) return false;
    return true;
  });
}

/** The item for the current page: the longest href that is the path or a parent of it. */
export function activeNavItem<T extends { href: string }>(
  items: readonly T[],
  pathname: string,
): T | undefined {
  let best: T | undefined;
  for (const item of items) {
    const matches = pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (matches && (best === undefined || item.href.length > best.href.length)) best = item;
  }
  return best;
}
