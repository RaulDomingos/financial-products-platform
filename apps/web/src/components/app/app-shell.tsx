'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { OrganizationSwitcher } from '@/components/app/organization-switcher';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth/auth-provider';
import { describeError } from '@/lib/forms';
import { NAV_ITEMS, activeNavItem, visibleNavItems, type NavItem } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/** The frame around every signed-in page: who and where you are, where you can go, how to leave. */
export function AppShell({
  children,
  navItems = NAV_ITEMS,
}: {
  children: ReactNode;
  /** The navigation to filter and show; the real list unless a test supplies its own. */
  navItems?: readonly NavItem[];
}) {
  const { me, signOut } = useAuth();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (me === undefined) return null;

  const items = visibleNavItems(navItems, me);
  const current = activeNavItem(items, pathname);

  async function onSignOut() {
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
    } catch (failure) {
      // The server never confirmed, so the user is still signed in: say so, let them retry.
      setError(describeError(failure));
      setSigningOut(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        Skip to content
      </a>

      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-sm font-semibold tracking-tight">Financial Products Platform</span>
          <OrganizationSwitcher />
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">{me.user.displayName}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={signingOut}
            onClick={() => void onSignOut()}
          >
            Sign out
          </Button>
        </div>
      </header>

      {error ? (
        <Alert variant="error" className="m-4 mb-0">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-1 flex-col md:flex-row">
        <nav aria-label="Main" className="border-b p-2 md:w-56 md:border-b-0 md:border-r md:p-4">
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {items.map((item) => {
              const active = item === current;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'block whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent hover:text-accent-foreground',
                      active && 'bg-accent font-medium text-accent-foreground',
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <main id="main" tabIndex={-1} className="flex-1 p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
