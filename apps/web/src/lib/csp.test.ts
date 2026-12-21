import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, generateNonce } from './csp';

const directive = (policy: string, name: string) =>
  policy
    .split('; ')
    .find((d) => d === name || d.startsWith(`${name} `))
    ?.slice(name.length)
    .trim();

const production = buildContentSecurityPolicy({
  nonce: 'abc123',
  development: false,
  secure: false,
});

describe('buildContentSecurityPolicy', () => {
  it("lets scripts and styles run only with this request's nonce", () => {
    expect(directive(production, 'script-src')).toBe(`'self' 'nonce-abc123' 'strict-dynamic'`);
    expect(directive(production, 'style-src')).toBe(`'self' 'nonce-abc123'`);
  });

  it('never allows inline script or eval in production', () => {
    expect(directive(production, 'script-src')).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(production).not.toContain('unsafe-inline');
    expect(production).not.toContain('unsafe-eval');
  });

  it('loads nothing from another origin', () => {
    expect(directive(production, 'default-src')).toBe(`'self'`);
    expect(directive(production, 'connect-src')).toBe(`'self'`);
    expect(directive(production, 'font-src')).toBe(`'self'`);
    expect(production).not.toMatch(/\*|https?:\/\//);
  });

  it('forbids plugins, framing, a new base URL and posting a form elsewhere', () => {
    expect(directive(production, 'object-src')).toBe(`'none'`);
    expect(directive(production, 'frame-ancestors')).toBe(`'none'`);
    expect(directive(production, 'base-uri')).toBe(`'self'`);
    expect(directive(production, 'form-action')).toBe(`'self'`);
  });

  it('allows images from the page, blobs and data URLs only', () => {
    expect(directive(production, 'img-src')).toBe(`'self' blob: data:`);
  });

  it('adds eval and the hot-reload websocket for the dev server, and only there', () => {
    const dev = buildContentSecurityPolicy({ nonce: 'abc123', development: true, secure: false });

    expect(directive(dev, 'script-src')).toContain(`'unsafe-eval'`);
    expect(directive(dev, 'connect-src')).toBe(`'self' ws: wss:`);
    expect(directive(production, 'connect-src')).not.toContain('ws:');
  });

  it('upgrades insecure requests only when the page itself is served over https', () => {
    const https = buildContentSecurityPolicy({ nonce: 'n', development: false, secure: true });

    expect(https).toContain('upgrade-insecure-requests');
    expect(production).not.toContain('upgrade-insecure-requests');
  });

  it('puts the nonce into the policy it was given, and no other', () => {
    const policy = buildContentSecurityPolicy({ nonce: 'zzz', development: false, secure: false });

    expect(policy).toContain(`'nonce-zzz'`);
    expect(policy).not.toContain('abc123');
  });
});

describe('generateNonce', () => {
  it('is different every time', () => {
    const nonces = new Set(Array.from({ length: 200 }, () => generateNonce()));
    expect(nonces.size).toBe(200);
  });

  it('carries 128 bits and is safe inside a header', () => {
    const nonce = generateNonce();
    expect(atob(nonce)).toHaveLength(16);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });
});
