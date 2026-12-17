import { describe, expect, it } from 'vitest';
import { escapeHtml, invitationEmail, passwordResetEmail } from './mail-templates';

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
