'use client';

import { registerRequestSchema, type RegisterRequest } from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { AuthCard } from '@/components/auth/auth-card';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/text-field';
import { TextLink } from '@/components/ui/text-link';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-provider';
import { useRedirectWhenSignedIn } from '@/lib/auth/use-redirect-when-signed-in';
import { applyApiError, describeError } from '@/lib/forms';

const FIELDS = ['email', 'password', 'displayName', 'organizationName'] as const;

export function RegisterForm() {
  const auth = useAuth();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<RegisterRequest>({
    resolver: zodResolver(registerRequestSchema),
    defaultValues: { email: '', password: '', displayName: '', organizationName: '' },
  });

  useRedirectWhenSignedIn();

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await auth.api.auth.register(values);
      await auth.completeSignIn();
    } catch (error) {
      // A taken email belongs on the email field, where the person can fix it.
      if (isApiError(error) && error.is('email-already-registered')) {
        form.setError('email', { type: 'server', message: describeError(error) });
        return;
      }
      setFormError(applyApiError(error, form.setError, FIELDS));
    }
  });

  return (
    <AuthCard
      title="Create your account"
      description="You will be the administrator of a new organization and can invite your team afterwards."
      footer={
        <span>
          Already have an account? <TextLink href="/login">Sign in</TextLink>
        </span>
      }
    >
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
          label="Organization name"
          autoComplete="organization"
          error={form.formState.errors.organizationName?.message}
          {...form.register('organizationName')}
        />
        <TextField
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="username"
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters. A short sentence you will remember works well."
          error={form.formState.errors.password?.message}
          {...form.register('password')}
        />
        <Button type="submit" loading={form.formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthCard>
  );
}
