import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { AppGate } from '@/components/app/app-gate';
import { AppShell } from '@/components/app/app-shell';

// Nothing behind the sign-in belongs in a search index.
export const metadata: Metadata = { robots: { index: false } };

export default function AppLayout({ children }: { children: ReactNode }) {
  // The gate reads the query string, which needs a Suspense boundary during static rendering.
  return (
    <Suspense>
      <AppGate>
        <AppShell>{children}</AppShell>
      </AppGate>
    </Suspense>
  );
}
