import Link from 'next/link';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A link styled as text, for navigation between screens (not for actions: use Button). */
export function TextLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={cn('font-medium text-foreground underline-offset-4 hover:underline', className)}
      {...props}
    />
  );
}
