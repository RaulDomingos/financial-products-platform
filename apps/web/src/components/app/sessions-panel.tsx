'use client';

import type { SessionSummary } from '@fpp/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/lib/auth/auth-provider';
import { describeError } from '@/lib/forms';
import { describeUserAgent, formatDateTime, formatRelativeTime } from '@/lib/format';

export const SESSIONS_KEY = ['sessions'] as const;

/** Where the account is signed in, and a way to end any session that should not be there. */
export function SessionsPanel() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [confirmingAll, setConfirmingAll] = useState(false);

  const sessions = useQuery({ queryKey: SESSIONS_KEY, queryFn: () => api.sessions.list() });

  const refreshList = () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY });
  const revokeOne = useMutation({
    mutationFn: (sessionId: string) => api.sessions.revoke(sessionId),
    // Settled, not only successful: a 404 means it is already gone, and the list should say so.
    onSettled: refreshList,
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.sessions.revokeOthers(),
    onSettled: refreshList,
    onSuccess: () => setConfirmingAll(false),
  });

  if (sessions.isPending) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading your sessions…
      </p>
    );
  }

  if (sessions.isError) {
    return (
      <div className="flex max-w-xl flex-col gap-3">
        <Alert variant="error">{describeError(sessions.error)}</Alert>
        <div>
          <Button type="button" variant="outline" onClick={() => void sessions.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  // Relative times are measured from when the list was fetched, which keeps rendering pure.
  const fetchedAt = new Date(sessions.dataUpdatedAt);
  const others = sessions.data.filter((session) => !session.current);
  const error = revokeOne.error ?? revokeOthers.error;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {error ? <Alert variant="error">{describeError(error)}</Alert> : null}

      <ul className="flex flex-col gap-3">
        {sessions.data.map((session) => (
          <SessionItem
            key={session.id}
            session={session}
            now={fetchedAt}
            revoking={revokeOne.isPending && revokeOne.variables === session.id}
            onRevoke={() => revokeOne.mutate(session.id)}
          />
        ))}
      </ul>

      {others.length > 0 ? (
        confirmingAll ? (
          <Alert>
            <p>
              Sign out {others.length} other {others.length === 1 ? 'device' : 'devices'}? You stay
              signed in here.
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                loading={revokeOthers.isPending}
                onClick={() => revokeOthers.mutate()}
              >
                Sign out other devices
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmingAll(false)}
              >
                Cancel
              </Button>
            </div>
          </Alert>
        ) : (
          <div>
            <Button type="button" variant="outline" onClick={() => setConfirmingAll(true)}>
              Sign out all other devices
            </Button>
          </div>
        )
      ) : null}
    </div>
  );
}

function SessionItem({
  session,
  now,
  revoking,
  onRevoke,
}: {
  session: SessionSummary;
  now: Date;
  revoking: boolean;
  onRevoke: () => void;
}) {
  const device = describeUserAgent(session.userAgent);

  return (
    <li>
      <Card>
        <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="flex flex-col gap-1">
            <p className="flex items-center gap-2 text-sm font-medium">
              {device}
              {session.current ? (
                <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-normal text-secondary-foreground">
                  This device
                </span>
              ) : null}
            </p>
            <p className="text-xs text-muted-foreground">
              {session.ipAddress ?? 'Unknown address'} · Active{' '}
              <time dateTime={session.lastUsedAt} title={formatDateTime(session.lastUsedAt)}>
                {formatRelativeTime(session.lastUsedAt, now)}
              </time>{' '}
              · Signed in{' '}
              <time dateTime={session.createdAt} title={formatDateTime(session.createdAt)}>
                {formatRelativeTime(session.createdAt, now)}
              </time>
            </p>
          </div>
          {session.current ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={revoking}
              aria-label={`Sign out ${device}`}
              onClick={onRevoke}
            >
              Sign out
            </Button>
          )}
        </CardContent>
      </Card>
    </li>
  );
}
