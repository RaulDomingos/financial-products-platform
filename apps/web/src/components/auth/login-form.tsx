'use client';

import { loginRequestSchema, type LoginRequest } from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthCard } from '@/components/auth/auth-card';
import { MfaStep } from '@/components/auth/mfa-step';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { TextLink } from '@/components/ui/text-link';
import { applyApiError } from '@/lib/forms';
import { useAuth } from '@/lib/auth/auth-provider';
import { useRedirectWhenSignedIn } from '@/lib/auth/use-redirect-when-signed-in';

type Step = { name: 'credentials' } | { name: 'mfa'; mfaToken: string };

export function LoginForm() {
  const auth = useAuth();

  const [step, setStep] = useState<Step>({ name: 'credentials' });
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { email: '', password: '' },
  });

  useRedirectWhenSignedIn();

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setNotice(null);
    try {
      const result = await auth.api.auth.login(values);
      if (result.status === 'MFA_REQUIRED') {
        setStep({ name: 'mfa', mfaToken: result.mfaToken });
        return;
      }
      await auth.completeSignIn();
    } catch (error) {
      setFormError(applyApiError(error, form.setError, ['email', 'password']));
    }
  });

  if (step.name === 'mfa') {
    return (
      <MfaStep
        mfaToken={step.mfaToken}
        onRestart={(reason) => {
          setStep({ name: 'credentials' });
          setNotice(reason ?? null);
          form.resetField('password');
        }}
      />
    );
  }

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back. Enter your email and password."
      footer={
        <span>
          New here? <TextLink href="/register">Create an account</TextLink>
        </span>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
        {notice ? <Alert>{notice}</Alert> : null}
        {auth.status === 'unavailable' ? (
          <Alert variant="error">
            <p>We could not reach the server to check your session.</p>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0"
              onClick={() => void auth.retry()}
            >
              Try again
            </Button>
          </Alert>
        ) : null}
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        <TextField
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoFocus
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={form.formState.errors.password?.message}
          {...form.register('password')}
        />
        <p className="text-right text-sm">
          <TextLink href="/forgot-password">Forgot your password?</TextLink>
        </p>
        <Button type="submit" loading={form.formState.isSubmitting}>
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}
