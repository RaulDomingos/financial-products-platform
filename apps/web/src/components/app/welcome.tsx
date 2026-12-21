'use client';

import { ROLE_LABELS } from '@fpp/contracts';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth/auth-provider';
import { describeError } from '@/lib/forms';

/** Placeholder landing page for the signed-in area; the application shell replaces it. */
export function Welcome() {
  const { me, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (me === undefined) return null;
  const organization = me.activeOrganization;

  async function onSignOut() {
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
    } catch (failure) {
      // Still signed in: the server never confirmed, so say so and let the user try again.
      setError(describeError(failure));
      setSigningOut(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-4 py-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {me.user.displayName}</h1>
        <p className="text-sm text-muted-foreground">
          {organization === null
            ? 'You do not belong to an organization yet.'
            : `${organization.organizationName} · ${ROLE_LABELS[organization.role]}`}
        </p>
      </div>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div>
        <Button
          type="button"
          variant="outline"
          loading={signingOut}
          onClick={() => void onSignOut()}
        >
          Sign out
        </Button>
      </div>
    </main>
  );
}
