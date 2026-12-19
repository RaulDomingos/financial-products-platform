import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  invitationEmail,
  mfaResetByAdminEmail,
  passwordChangedEmail,
  passwordResetEmail,
} from './mail-templates';

describe('escapeHtml', () => {
  it('neutralizes markup and quote characters', () => {
    expect(escapeHtml(`<img src=x onerror="alert('1')">&`)).toBe(
      '&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;',
    );
  });
});

describe('invitationEmail', () => {
  const base = {
    to: 'new.hire@atlasridge.example',
    inviterName: 'Olivia Hart',
    organizationName: 'Atlas Ridge Bank (Fictional)',
    role: 'FINANCIAL_ANALYST' as const,
    link: 'http://localhost:3000/invitations/accept?token=abc',
    expiresInDays: 7,
  };

  it('names the organization, the role label and the link in both bodies', () => {
    const mail = invitationEmail(base);
    expect(mail.subject).toBe('Olivia Hart invited you to Atlas Ridge Bank (Fictional)');
    expect(mail.text).toContain('Financial Analyst');
    expect(mail.text).toContain(base.link);
    expect(mail.html).toContain(`href="${base.link}"`);
  });

  it('escapes user-controlled names so they cannot inject markup', () => {
    const mail = invitationEmail({
      ...base,
      inviterName: '<script>steal()</script>',
      organizationName: 'Evil "Bank"',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;steal()&lt;/script&gt;');
    expect(mail.html).toContain('Evil &quot;Bank&quot;');
  });

  it('states the fictional-data disclaimer', () => {
    expect(invitationEmail(base).text).toMatch(/fictional/i);
  });
});

describe('passwordResetEmail', () => {
  it('includes the single-use link and the expiry', () => {
    const mail = passwordResetEmail({
      to: 'user@atlasridge.example',
      link: 'http://localhost:3000/reset-password?token=xyz',
      expiresInMinutes: 30,
    });
    expect(mail.text).toContain('reset-password?token=xyz');
    expect(mail.text).toContain('30 minutes');
    expect(mail.text).toContain('works once');
    expect(mail.html).toContain('Choose a new password');
  });
});

describe('passwordChangedEmail', () => {
  const base = {
    to: 'user@atlasridge.example',
    secureAccountLink: 'http://localhost:3000/forgot-password',
    changedAt: new Date('2026-12-17T20:00:00.000Z'),
  };

  it('tells the user what happened, when, and what to do if it was not them', () => {
    const mail = passwordChangedEmail({ ...base, cause: 'change' });
    expect(mail.subject).toBe('Your password was changed');
    expect(mail.text).toContain('every other device was signed out');
    expect(mail.text).toContain('2026-12-17T20:00:00.000Z');
    expect(mail.text).toContain('If this was not you');
    expect(mail.text).toContain(base.secureAccountLink);
    expect(mail.html).toContain(`href="${base.secureAccountLink}"`);
  });

  it('describes a reset differently from a change', () => {
    expect(passwordChangedEmail({ ...base, cause: 'reset' }).text).toContain('emailed link');
    expect(passwordChangedEmail({ ...base, cause: 'reset' }).text).not.toContain('other device');
  });

  it('never contains a password or a token', () => {
    const mail = passwordChangedEmail({ ...base, cause: 'reset' });
    expect(mail.text + mail.html).not.toMatch(/token=|password=/i);
  });
});

describe('mfaResetByAdminEmail', () => {
  const base = {
    to: 'user@atlasridge.example',
    secureAccountLink: 'http://localhost:3000/forgot-password',
    resetAt: new Date('2026-12-19T10:30:00.000Z'),
  };

  it('says what changed, when, what to do next and what to do if it was not requested', () => {
    const mail = mfaResetByAdminEmail(base);
    expect(mail.subject).toBe('Two-step verification was reset on your account');
    expect(mail.text).toContain('platform administrator');
    expect(mail.text).toContain('signed out every device');
    expect(mail.text).toContain('2026-12-19T10:30:00.000Z');
    expect(mail.text).toContain('set up two-step verification again');
    expect(mail.text).toContain('If you did not ask for help');
    expect(mail.text).toContain(base.secureAccountLink);
    expect(mail.html).toContain(`href="${base.secureAccountLink}"`);
  });

  it('never carries a token, a secret or the operator reason', () => {
    const mail = mfaResetByAdminEmail(base);
    expect(mail.text + mail.html).not.toMatch(/token=|secret|reason/i);
  });
});
