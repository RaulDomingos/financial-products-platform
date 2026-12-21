import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Route } from 'next';
import { describe, expect, it } from 'vitest';
import { ME } from '../../test/fixtures';
import { NAV_ITEMS, activeNavItem, visibleNavItems, type NavItem } from './navigation';

const route = (href: string) => href as Route;

const items: NavItem[] = [
  { label: 'Home', href: route('/app') },
  { label: 'Members', href: route('/app/members'), permission: 'members:read' },
  { label: 'Audit', href: route('/app/audit'), permission: 'audit:read' },
  { label: 'Operator', href: route('/app/admin'), platformAdminOnly: true },
];

describe('visibleNavItems', () => {
  it('shows items without conditions to everyone', () => {
    const me = { ...ME, permissions: [] };
    expect(visibleNavItems(items, me).map((i) => i.label)).toEqual(['Home']);
  });

  it('shows an item only when the user holds its permission', () => {
    expect(visibleNavItems(items, ME).map((i) => i.label)).toEqual(['Home', 'Members']);
  });

  it('keeps the operator console from everyone but operators', () => {
    const operator = { ...ME, user: { ...ME.user, isPlatformAdmin: true } };
    expect(visibleNavItems(items, ME).some((i) => i.label === 'Operator')).toBe(false);
    expect(visibleNavItems(items, operator).some((i) => i.label === 'Operator')).toBe(true);
  });

  it('does not let a platform operator inherit tenant permissions', () => {
    const operator = { ...ME, permissions: [], user: { ...ME.user, isPlatformAdmin: true } };
    expect(visibleNavItems(items, operator).map((i) => i.label)).toEqual(['Home', 'Operator']);
  });

  it('keeps the order of the list', () => {
    const everything = {
      ...ME,
      permissions: ['members:read', 'audit:read'] as typeof ME.permissions,
    };
    expect(visibleNavItems(items, everything).map((i) => i.label)).toEqual([
      'Home',
      'Members',
      'Audit',
    ]);
  });
});

describe('activeNavItem', () => {
  it('matches the page itself', () => {
    expect(activeNavItem(items, '/app/members')?.label).toBe('Members');
  });

  it('matches a page below an item', () => {
    expect(activeNavItem(items, '/app/members/123')?.label).toBe('Members');
  });

  it('prefers the most specific item, so Home is not always active', () => {
    expect(activeNavItem(items, '/app/audit')?.label).toBe('Audit');
    expect(activeNavItem(items, '/app')?.label).toBe('Home');
  });

  it('does not match a path that only shares a prefix of letters', () => {
    expect(activeNavItem(items, '/app/membership')?.label).toBe('Home');
  });

  it('finds nothing outside the app', () => {
    expect(activeNavItem(items, '/login')).toBeUndefined();
  });
});

describe('NAV_ITEMS', () => {
  it('has no duplicate destinations', () => {
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('NAV_ITEMS against the pages that exist', () => {
  /** Every page.tsx under src/app/app, as the URL it serves. Dynamic segments are not navigable. */
  function appRoutes(): string[] {
    const root = path.resolve(import.meta.dirname, '../app/app');
    const found: string[] = [];
    const walk = (dir: string, url: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!entry.name.startsWith('[')) walk(path.join(dir, entry.name), `${url}/${entry.name}`);
        } else if (entry.name === 'page.tsx') {
          found.push(url);
        }
      }
    };
    walk(root, '/app');
    return found.sort();
  }

  it('gives every signed-in page a menu entry, so none is reachable only by typing its address', () => {
    const missing = appRoutes().filter((route) => !NAV_ITEMS.some((item) => item.href === route));
    expect(missing).toEqual([]);
  });

  it('points every menu entry at a page that exists', () => {
    const routes = appRoutes();
    const dangling = NAV_ITEMS.filter((item) => !routes.includes(item.href)).map((i) => i.href);
    expect(dangling).toEqual([]);
  });
});
