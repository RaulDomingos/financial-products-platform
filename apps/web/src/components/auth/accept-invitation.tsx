'use client';

import {
  ROLE_LABELS,
  displayNameSchema,
  newAccountPasswordSchema,
  opaqueTokenSchema,
  type InvitationPreview,
} from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { TextLink } from '@/components/ui/text-link';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-provider';
import { applyApiError, describeError } from '@/lib/forms';
import { useUrlToken } from '@/lib/use-url-token';

type Outcome = 'pending' | 'done' | 'dead-link';

const newAccountSchema = z.object({
  displayName: displayNameSchema,
  password: newAccountPasswordSchema,
});

const existingAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password').max(128, 'Must be at most 128 characters'),
});

/**
 * Landing page for an invitation email. The public preview says who is inviting and whether the
 * email already has an account, which decides what to ask for: the existing password (to prove
 * the person owns the account) or a name and a new password. Accepting never signs anyone in, so
 * an invitation can never be used to walk around an existing account's MFA.
 */
export function AcceptInvitation() {
  const token = useUrlToken();
  const [outcome, setOutcome] = useState<Outcome>('pending');
  const parsed = opaqueTokenSchema.safeParse(token);

  if (!parsed.success || outcome === 'dead-link') return <DeadLink />;
  return <LoadPreview token={parsed.data} outcome={outcome} onOutcome={setOutcome} />;
}

function DeadLink() {
  return (
    <AuthCard
      title="This invitation cannot be used"
      footer={<TextLink href="/login">Back to sign in</TextLink>}
    >
      <Alert variant="error">
        This invitation is invalid, has expired, or was already used. Ask an administrator of the
        organization to send you a new one.
      </Alert>
    </AuthCard>
  );
}

function LoadPreview({
  token,
  outcome,
  onOutcome,
}: {
  token: string;
  outcome: Outcome;
  onOutcome: (outcome: 'done' | 'dead-link') => void;
}) {
  const { api } = useAuth();
  const preview = useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: () => api.auth.previewInvitation(token),
    staleTime: Infinity,
  });

  if (preview.isPending) {
    return (
      <AuthCard title="Loading your invitation">
        <p className="text-sm text-muted-foreground" role="status">
          One moment…
        </p>
      </AuthCard>
    );
  }

  if (preview.isError) {
    if (isApiError(preview.error) && preview.error.is('invalid-invitation')) return <DeadLink />;
    return (
      <AuthCard title="We could not load your invitation">
        <Alert variant="error">{describeError(preview.error)}</Alert>
        <Button type="button" variant="outline" onClick={() => void preview.refetch()}>
          Try again
        </Button>
      </AuthCard>
    );
  }

  if (outcome === 'done') {
    return (
      <AuthCard
        title={`You joined ${preview.data.organizationName}`}
        description="Sign in to start working with your team."
      >
        <TextLink href="/login">Go to sign in</TextLink>
      </AuthCard>
    );
  }

  return <AcceptForm token={token} preview={preview.data} onOutcome={onOutcome} />;
}

type AcceptResult =
  { kind: 'accepted' | 'dead-link' | 'wrong-password' } | { kind: 'failed'; error: unknown };

/** Calls the API and sorts the outcome into what each form needs to react to. */
function useAccept(token: string, onOutcome: (outcome: 'done' | 'dead-link') => void) {
  const { api } = useAuth();

  return async (body: { password: string; displayName?: string }): Promise<AcceptResult> => {
    try {
      await api.auth.acceptInvitation({ token, ...body });
      onOutcome('done');
      return { kind: 'accepted' };
    } catch (error) {
      if (isApiError(error) && error.is('invalid-invitation')) {
        onOutcome('dead-link');
        return { kind: 'dead-link' };
      }
      if (isApiError(error) && error.is('invalid-credentials')) return { kind: 'wrong-password' };
      return { kind: 'failed', error };
    }
  };
}

function AcceptForm({
  token,
  preview,
  onOutcome,
}: {
  token: string;
  preview: InvitationPreview;
  onOutcome: (outcome: 'done' | 'dead-link') => void;
}) {
  return (
    <AuthCard
      title={`Join ${preview.organizationName}`}
      description={`You were invited as ${ROLE_LABELS[preview.role]}.`}
      footer={<TextLink href="/login">Back to sign in</TextLink>}
    >
      <p className="text-sm">
        Invitation for <strong>{preview.email}</strong>
      </p>
      {preview.accountExists ? (
        <ExistingAccountForm token={token} onOutcome={onOutcome} />
      ) : (
        <NewAccountForm token={token} onOutcome={onOutcome} />
      )}
    </AuthCard>
  );
}

type FormProps = { token: string; onOutcome: (outcome: 'done' | 'dead-link') => void };

function NewAccountForm({ token, onOutcome }: FormProps) {
  const accept = useAccept(token, onOutcome);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<
    z.input<typeof newAccountSchema>,
    unknown,
    z.output<typeof newAccountSchema>
  >({
    resolver: zodResolver(newAccountSchema),
    defaultValues: { displayName: '', password: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const result = await accept(values);
    if (result.kind === 'failed') {
      setFormError(applyApiError(result.error, form.setError, ['displayName', 'password']));
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
      {formError ? <Alert variant="error">{formError}</Alert> : null}
      <TextField
        label="Your name"
        autoComplete="name"
        autoFocus
        error={form.formState.errors.displayName?.message}
        {...form.register('displayName')}
      />
      <TextField
        label="Choose a password"
        type="password"
        autoComplete="new-password"
        hint="At least 12 characters. A short sentence you will remember works well."
        error={form.formState.errors.password?.message}
        {...form.register('password')}
      />
      <Button type="submit" loading={form.formState.isSubmitting}>
        Accept invitation
      </Button>
    </form>
  );
}

function ExistingAccountForm({ token, onOutcome }: FormProps) {
  const accept = useAccept(token, onOutcome);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<
    z.input<typeof existingAccountSchema>,
    unknown,
    z.output<typeof existingAccountSchema>
  >({
    resolver: zodResolver(existingAccountSchema),
    defaultValues: { password: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const result = await accept(values);
    if (result.kind === 'wrong-password') {
      form.setError('password', { type: 'server', message: 'That password is not correct.' });
    } else if (result.kind === 'failed') {
      setFormError(applyApiError(result.error, form.setError, ['password']));
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
      {formError ? <Alert variant="error">{formError}</Alert> : null}
      <TextField
        label="Your password"
        type="password"
        autoComplete="current-password"
        autoFocus
        hint="You already have an account with this email. Enter its password to accept."
        error={form.formState.errors.password?.message}
        {...form.register('password')}
      />
      <Button type="submit" loading={form.formState.isSubmitting}>
        Accept invitation
      </Button>
    </form>
  );
}
