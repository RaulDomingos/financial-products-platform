import { useId, type ComponentProps } from 'react';
import { Input } from './input';
import { Label } from './label';

export interface TextFieldProps extends ComponentProps<'input'> {
  label: string;
  /** Validation message. Its presence marks the field invalid for assistive technology. */
  error?: string | undefined;
  /** Help shown under the field until there is an error. */
  hint?: string | undefined;
}

/**
 * A label, an input and its message wired together: the label is bound to the input,
 * and the hint or error is read out with it through aria-describedby. Spread React
 * Hook Form's register() result straight onto it.
 */
export function TextField({ label, error, hint, id, ...props }: TextFieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        {...props}
      />
      {message ? (
        <p
          id={messageId}
          className={error ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
