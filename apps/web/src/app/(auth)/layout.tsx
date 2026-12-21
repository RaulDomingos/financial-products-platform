import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-10">
      <p className="text-sm font-semibold tracking-tight text-muted-foreground">
        Financial Products Platform
      </p>
      {children}
    </main>
  );
}
