import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TextField } from './text-field';

describe('TextField', () => {
  it('binds the label to the input', () => {
    render(<TextField label="Email" />);
    expect(screen.getByLabelText('Email')).toBeInstanceOf(HTMLInputElement);
  });

  it('describes the input with its hint', () => {
    render(<TextField label="Password" hint="At least 12 characters" />);
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('At least 12 characters');
    expect(screen.getByLabelText('Password')).not.toBeInvalid();
  });

  it('marks the input invalid and reads the error instead of the hint', () => {
    render(<TextField label="Password" hint="At least 12 characters" error="Too short" />);
    const input = screen.getByLabelText('Password');
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Too short');
  });

  it('keeps a caller-supplied id', () => {
    render(<TextField label="Email" id="login-email" />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('id', 'login-email');
  });

  it('passes native props such as type and autocomplete through', () => {
    render(<TextField label="Email" type="email" autoComplete="username" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('autocomplete', 'username');
  });
});
