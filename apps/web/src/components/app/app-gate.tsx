'use client';

import type { Route } from 'next';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth/auth-provider';

/**
 * Everything under /app needs a signed-in user. The gate holds the content back until the provider
 * has answered, sends signed-out visitors to the sign-in screen with the page they wanted, and
 * stays honest when the session could not be checked at all.
 */
export function AppGate({ children }: { children: ReactNode }) {
  const { status, retry } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    if (status !== 'signed-out') return;
    const wanted = search === '' ? pathname : `${pathname}?${search}`;
    router.replace(`/login?next=${encodeURIComponent(wanted)}` as Route);
  }, [status, pathname, search, router]);

  if (status === 'signed-in') return <>{children}</>;

  if (status === 'unavailable') {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
        <Alert variant="error">
          We could not reach the server to check your session. Your work is not lost.
        </Alert>
        <Button type="button" variant="outline" onClick={() => void retry()}>
          Try again
        </Button>
      </main>
    );
  }

  // Loading, or signed out and on the way to the sign-in screen: show nothing of the app.
  return (
    <main className="flex min-h-screen items-center justify-center">
      <p role="status" className="text-sm text-muted-foreground">
        Loading…
      </p>
    </main>
  );
}
