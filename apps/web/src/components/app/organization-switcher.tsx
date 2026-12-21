'use client';

import { ROLE_LABELS } from '@fpp/contracts';
import { useId, useState } from 'react';
import { useAuth } from '@/lib/auth/auth-provider';
import { describeError } from '@/lib/forms';

/**
 * Shows the organization the user is acting in. Someone who belongs to several can switch between
 * them; the server confirms the change before anything on screen moves.
 */
export function OrganizationSwitcher() {
  const { me, switchOrganization } = useAuth();
  const selectId = useId();
  const errorId = useId();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (me === undefined) return null;
  const active = me.activeOrganization;

  if (me.memberships.length <= 1) {
    return (
      <p className="text-sm">
        <span className="font-medium">{active?.organizationName ?? 'No organization'}</span>
        {active ? (
          <span className="ml-2 text-muted-foreground">{ROLE_LABELS[active.role]}</span>
        ) : null}
      </p>
    );
  }

  async function onChange(organizationId: string) {
    if (organizationId === active?.organizationId) return;
    setError(null);
    setPending(true);
    try {
      await switchOrganization(organizationId);
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={selectId} className="sr-only">
        Organization
      </label>
      <select
        id={selectId}
        value={active?.organizationId ?? ''}
        disabled={pending}
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
        onChange={(event) => void onChange(event.target.value)}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        {me.memberships.map((membership) => (
          <option key={membership.organizationId} value={membership.organizationId}>
            {membership.organizationName} · {ROLE_LABELS[membership.role]}
          </option>
        ))}
      </select>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
