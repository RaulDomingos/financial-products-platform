'use client';

import { mfaRecoveryLoginRequestSchema, verifyMfaLoginRequestSchema } from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { ApiError } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { useAuth } from '@/lib/auth/auth-provider';

const codeSchema = verifyMfaLoginRequestSchema.pick({ code: true });
const recoverySchema = mfaRecoveryLoginRequestSchema.pick({ recoveryCode: true });

/** Slugs that mean the challenge itself is dead, so only starting over can help. */
const DEAD_CHALLENGE = new Set(['mfa-token-expired', 'invalid-mfa-token']);

type Mode = 'code' | 'recovery';

/**
 * Second step of a login: the account has MFA, so the password alone opened no session. The
 * challenge token lives only in this component's props, never in storage or the address bar.
 */
export function MfaStep({
  mfaToken,
  onRestart,
}: {
  mfaToken: string;
  /** Back to the password step, with an explanation when the challenge expired. */
  onRestart: (reason?: string) => void;
}) {
  const [mode, setMode] = useState<Mode>('code');

  return mode === 'code' ? (
    <CodeForm mfaToken={mfaToken} onRestart={onRestart} onUseRecovery={() => setMode('recovery')} />
  ) : (
    <RecoveryForm mfaToken={mfaToken} onRestart={onRestart} onUseCode={() => setMode('code')} />
  );
}

function CodeForm({
  mfaToken,
  onRestart,
  onUseRecovery,
}: {
  mfaToken: string;
  onRestart: (reason?: string) => void;
  onUseRecovery: () => void;
}) {
  const auth = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<z.input<typeof codeSchema>, unknown, z.output<typeof codeSchema>>({
    resolver: zodResolver(codeSchema),
    defaultValues: { code: '' },
  });

  const onSubmit = form.handleSubmit(async ({ code }) => {
    setFormError(null);
    try {
      await auth.api.auth.verifyMfa({ mfaToken, code });
      await auth.completeSignIn();
    } catch (error) {
      if (error instanceof ApiError && DEAD_CHALLENGE.has(error.slug)) {
        onRestart(applyApiError(error, form.setError, []) ?? undefined);
        return;
      }
      setFormError(applyApiError(error, form.setError, ['code']));
    }
  });

  return (
    <AuthCard
      title="Two-step verification"
      description="Enter the 6-digit code from your authenticator app."
      footer={
        <Button type="button" variant="link" onClick={onUseRecovery}>
          Use a recovery code instead
        </Button>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        <TextField
          label="Verification code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          error={form.formState.errors.code?.message}
          {...form.register('code')}
        />
        <Button type="submit" loading={form.formState.isSubmitting}>
          Verify
        </Button>
        <Button type="button" variant="ghost" onClick={() => onRestart()}>
          Back to sign in
        </Button>
      </form>
    </AuthCard>
  );
}

function RecoveryForm({
  mfaToken,
  onRestart,
  onUseCode,
}: {
  mfaToken: string;
  onRestart: (reason?: string) => void;
  onUseCode: () => void;
}) {
  const auth = useAuth();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<z.input<typeof recoverySchema>, unknown, z.output<typeof recoverySchema>>({
    resolver: zodResolver(recoverySchema),
    defaultValues: { recoveryCode: '' },
  });

  const onSubmit = form.handleSubmit(async ({ recoveryCode }) => {
    setFormError(null);
    try {
      await auth.api.auth.recoverWithCode({ mfaToken, recoveryCode });
      await auth.completeSignIn();
    } catch (error) {
      if (error instanceof ApiError && DEAD_CHALLENGE.has(error.slug)) {
        onRestart(applyApiError(error, form.setError, []) ?? undefined);
        return;
      }
      setFormError(applyApiError(error, form.setError, ['recoveryCode']));
    }
  });

  return (
    <AuthCard
      title="Use a recovery code"
      description="Enter one of the recovery codes you saved when you turned on two-step verification. Each code works once."
      footer={
        <Button type="button" variant="link" onClick={onUseCode}>
          Use my authenticator app instead
        </Button>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        <TextField
          label="Recovery code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          hint="Twelve characters, for example ABCDEF-GHJKLM."
          error={form.formState.errors.recoveryCode?.message}
          {...form.register('recoveryCode')}
        />
        <Button type="submit" loading={form.formState.isSubmitting}>
          Verify
        </Button>
        <Button type="button" variant="ghost" onClick={() => onRestart()}>
          Back to sign in
        </Button>
      </form>
    </AuthCard>
  );
}
