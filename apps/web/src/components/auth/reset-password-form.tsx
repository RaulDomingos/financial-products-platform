'use client';

import { opaqueTokenSchema, resetPasswordRequestSchema } from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { TextLink } from '@/components/ui/text-link';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-provider';
import { applyApiError } from '@/lib/forms';
import { useUrlToken } from '@/lib/use-url-token';

const passwordOnly = resetPasswordRequestSchema.pick({ newPassword: true });

type Outcome = 'pending' | 'done' | 'dead-link';

export function ResetPasswordForm() {
  const token = useUrlToken();
  const [outcome, setOutcome] = useState<Outcome>('pending');

  // No token, or one that cannot be a token: there is nothing to send, so do not pretend there is.
  const parsed = opaqueTokenSchema.safeParse(token);

  if (!parsed.success || outcome === 'dead-link') {
    return (
      <AuthCard title="This link cannot be used">
        <Alert variant="error">
          This reset link is invalid, has expired, or was already used. Links work once and expire
          after 30 minutes.
        </Alert>
        <p className="text-sm">
          <TextLink href="/forgot-password">Request a new reset link</TextLink>
        </p>
      </AuthCard>
    );
  }

  if (outcome === 'done') {
    return (
      <AuthCard
        title="Password changed"
        description="Your password was updated and every device was signed out. Sign in with your new password."
      >
        <TextLink href="/login">Go to sign in</TextLink>
      </AuthCard>
    );
  }

  return <NewPasswordForm token={parsed.data} onOutcome={setOutcome} />;
}

function NewPasswordForm({
  token,
  onOutcome,
}: {
  token: string;
  onOutcome: (outcome: 'done' | 'dead-link') => void;
}) {
  const { api } = useAuth();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<z.input<typeof passwordOnly>, unknown, z.output<typeof passwordOnly>>({
    resolver: zodResolver(passwordOnly),
    defaultValues: { newPassword: '' },
  });

  const onSubmit = form.handleSubmit(async ({ newPassword }) => {
    setFormError(null);
    try {
      await api.auth.resetPassword({ token, newPassword });
      onOutcome('done');
    } catch (error) {
      if (isApiError(error) && error.is('invalid-reset-token')) {
        onOutcome('dead-link');
        return;
      }
      setFormError(applyApiError(error, form.setError, ['newPassword']));
    }
  });

  return (
    <AuthCard
      title="Choose a new password"
      description="Pick a password you have not used elsewhere."
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          autoFocus
          hint="At least 12 characters. A short sentence you will remember works well."
          error={form.formState.errors.newPassword?.message}
          {...form.register('newPassword')}
        />
        <Button type="submit" loading={form.formState.isSubmitting}>
          Change password
        </Button>
      </form>
    </AuthCard>
  );
}
