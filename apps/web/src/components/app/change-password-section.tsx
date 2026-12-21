'use client';

import { changePasswordRequestSchema, type ChangePasswordRequest } from '@fpp/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { TextField } from '@/components/ui/text-field';
import { useAuth } from '@/lib/auth/auth-provider';
import { applyApiError } from '@/lib/forms';

export function ChangePasswordSection() {
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);

  const form = useForm<ChangePasswordRequest>({
    resolver: zodResolver(changePasswordRequestSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setChanged(false);
    try {
      await api.security.changePassword(values);
      form.reset();
      setChanged(true);
      // Every other device was signed out, so the sessions list is out of date.
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    } catch (error) {
      setFormError(
        applyApiError(error, form.setError, ['currentPassword', 'newPassword'], {
          'invalid-current-password': 'currentPassword',
          'password-unchanged': 'newPassword',
        }),
      );
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Password</CardTitle>
        <CardDescription>
          Changing it signs out every other device. You stay signed in here.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => void onSubmit(event)}
          noValidate
          className="flex max-w-md flex-col gap-4"
        >
          {formError ? <Alert variant="error">{formError}</Alert> : null}
          {changed ? <Alert>Password changed. Every other device was signed out.</Alert> : null}
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            error={form.formState.errors.currentPassword?.message}
            {...form.register('currentPassword')}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 12 characters. A short sentence you will remember works well."
            error={form.formState.errors.newPassword?.message}
            {...form.register('newPassword')}
          />
          <div>
            <Button type="submit" loading={form.formState.isSubmitting}>
              Change password
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
