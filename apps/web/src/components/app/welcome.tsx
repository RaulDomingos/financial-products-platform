'use client';

import { ROLE_LABELS } from '@fpp/contracts';
import { Alert } from '@/components/ui/alert';
import { TextLink } from '@/components/ui/text-link';
import { useAuth } from '@/lib/auth/auth-provider';

/** The landing page inside the shell. Later milestones put the work of each role here. */
export function Welcome() {
  const { me } = useAuth();
  if (me === undefined) return null;
  const organization = me.activeOrganization;

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {me.user.displayName}</h1>
        <p className="text-sm text-muted-foreground">
          {organization === null
            ? 'You do not belong to an organization yet.'
            : `${organization.organizationName} · ${ROLE_LABELS[organization.role]}`}
        </p>
      </div>
      {me.user.mfaEnabled ? null : (
        <Alert>
          Your account is protected by a password alone.{' '}
          <TextLink href="/app/security">Turn on two-step verification</TextLink>
        </Alert>
      )}
    </div>
  );
}
