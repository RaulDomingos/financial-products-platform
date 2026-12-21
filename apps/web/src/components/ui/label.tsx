import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Label({ className, ...props }: ComponentProps<'label'>) {
  // The caller supplies htmlFor, or wraps the control; jsx-a11y is not in play here.
  return <label className={cn('text-sm font-medium leading-none', className)} {...props} />;
}
