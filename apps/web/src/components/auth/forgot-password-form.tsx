'use client';

import { forgotPasswordRequestSchema, type ForgotPasswordRequest } from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { TextLink } from '@/components/ui/text-link';
import { useAuth } from '@/lib/auth/auth-provider';
import { applyApiError } from '@/lib/forms';

export function ForgotPasswordForm() {
  const { api } = useAuth();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<ForgotPasswordRequest>({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api.auth.forgotPassword(values);
      setSentTo(values.email);
    } catch (error) {
      setFormError(applyApiError(error, form.setError, ['email']));
    }
  });

  const footer = <TextLink href="/login">Back to sign in</TextLink>;

  if (sentTo !== null) {
    // The server answers the same way whether or not the account exists, and so does this screen.
    return (
      <AuthCard title="Check your email" footer={footer}>
        <p className="text-sm">
          If an account exists for <strong>{sentTo}</strong>, we have sent a link to choose a new
          password. The link works once and expires in 30 minutes.
        </p>
        <p className="text-sm text-muted-foreground">
          Nothing arrived? Check your spam folder, or try again with the address you signed up with.
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your email and we will send you a link to choose a new one."
      footer={footer}
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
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
        <Button type="submit" loading={form.formState.isSubmitting}>
          Send reset link
        </Button>
      </form>
    </AuthCard>
  );
}
