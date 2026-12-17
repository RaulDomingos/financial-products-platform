import { ROLE_LABELS, type OrganizationRole } from '@fpp/contracts';
import type { MailMessage } from './mailer';

/**
 * Names and organizations are user-controlled, so every interpolated value goes
 * through escapeHtml before entering markup (stored-XSS / HTML-injection guard).
 * Links are built by the caller from server-side configuration, never from input.
 */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const DISCLAIMER =
  'Financial Products Platform is a portfolio demonstration. All institutions and data are fictional.';

function layout(heading: string, bodyHtml: string, action: { label: string; url: string }): string {
  return `<!doctype html>
<html lang="en">
  <body style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; max-width: 520px; margin: 0 auto; padding: 24px;">
    <h1 style="font-size: 20px;">${escapeHtml(heading)}</h1>
    ${bodyHtml}
    <p style="margin: 28px 0;">
      <a href="${escapeHtml(action.url)}" style="background: #0f172a; color: #ffffff; padding: 12px 20px; border-radius: 6px; text-decoration: none;">${escapeHtml(action.label)}</a>
    </p>
    <p style="font-size: 12px; color: #64748b;">If the button does not work, copy this link into your browser:<br>${escapeHtml(action.url)}</p>
    <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;">
    <p style="font-size: 12px; color: #64748b;">${escapeHtml(DISCLAIMER)}</p>
  </body>
</html>`;
}

export interface InvitationEmailInput {
  to: string;
  organizationName: string;
  inviterName: string;
  role: OrganizationRole;
  link: string;
  expiresInDays: number;
}

export function invitationEmail(input: InvitationEmailInput): MailMessage {
  const role = ROLE_LABELS[input.role];
  const subject = `${input.inviterName} invited you to ${input.organizationName}`;
  const text = [
    `${input.inviterName} invited you to join ${input.organizationName} as ${role}.`,
    '',
    `Accept the invitation: ${input.link}`,
    '',
    `This link expires in ${input.expiresInDays} days. If you were not expecting it, ignore this email.`,
    '',
    DISCLAIMER,
  ].join('\n');
  const html = layout(
    `Join ${input.organizationName}`,
    `<p>${escapeHtml(input.inviterName)} invited you to join <strong>${escapeHtml(input.organizationName)}</strong> as <strong>${escapeHtml(role)}</strong>.</p>
    <p>This link expires in ${String(input.expiresInDays)} days. If you were not expecting it, you can ignore this email.</p>`,
    { label: 'Accept invitation', url: input.link },
  );
  return { to: input.to, subject, text, html };
}

export interface PasswordResetEmailInput {
  to: string;
  link: string;
  expiresInMinutes: number;
}

export function passwordResetEmail(input: PasswordResetEmailInput): MailMessage {
  const subject = 'Reset your password';
  const text = [
    'We received a request to reset your password.',
    '',
    `Choose a new password: ${input.link}`,
    '',
    `This link works once and expires in ${input.expiresInMinutes} minutes. If you did not ask for it, ignore this email: your password is unchanged.`,
    '',
    DISCLAIMER,
  ].join('\n');
  const html = layout(
    'Reset your password',
    `<p>We received a request to reset your password.</p>
    <p>The link works once and expires in ${String(input.expiresInMinutes)} minutes. If you did not request it, ignore this email: your password is unchanged.</p>`,
    { label: 'Choose a new password', url: input.link },
  );
  return { to: input.to, subject, text, html };
}

export interface PasswordChangedEmailInput {
  to: string;
  cause: 'reset' | 'change';
  /** Where to go if the user did not do this. */
  secureAccountLink: string;
  /** Other devices are signed out in both flows; the changing device stays in only for 'change'. */
  changedAt: Date;
}

/**
 * Security notice sent after every password change. It is the user's only
 * chance to notice an account takeover, so it says what happened, when, what
 * the platform did about it, and what to do if it was not them.
 */
export function passwordChangedEmail(input: PasswordChangedEmailInput): MailMessage {
  const when = input.changedAt.toISOString();
  const what =
    input.cause === 'reset'
      ? 'Your password was reset using an emailed link, and every device was signed out.'
      : 'Your password was changed, and every other device was signed out.';
  const subject = 'Your password was changed';
  const text = [
    what,
    '',
    `When: ${when}`,
    '',
    `If this was not you, reset your password right away: ${input.secureAccountLink}`,
    '',
    DISCLAIMER,
  ].join('\n');
  const html = layout(
    'Your password was changed',
    `<p>${escapeHtml(what)}</p>
    <p>When: ${escapeHtml(when)}</p>
    <p>If this was not you, reset your password right away.</p>`,
    { label: 'Secure my account', url: input.secureAccountLink },
  );
  return { to: input.to, subject, text, html };
}
