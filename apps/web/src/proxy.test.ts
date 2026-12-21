import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from './proxy';

const nonceOf = (policy: string | null) => /'nonce-([^']+)'/.exec(policy ?? '')?.[1];

describe('proxy', () => {
  it('sets a Content-Security-Policy on the response', () => {
    const response = proxy(new NextRequest('http://localhost:3000/login'));

    expect(response.headers.get('content-security-policy')).toContain(`script-src 'self' 'nonce-`);
  });

  it('also puts it on the request, which is where Next.js reads the nonce from', () => {
    const response = proxy(new NextRequest('http://localhost:3000/login'));

    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(
      response.headers.get('content-security-policy'),
    );
  });

  it('uses a different nonce for every request', () => {
    const first = proxy(new NextRequest('http://localhost:3000/login'));
    const second = proxy(new NextRequest('http://localhost:3000/login'));

    const a = nonceOf(first.headers.get('content-security-policy'));
    const b = nonceOf(second.headers.get('content-security-policy'));
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it('upgrades insecure requests when the request came in over https', () => {
    const direct = proxy(new NextRequest('https://app.example.test/login'));
    const behindProxy = proxy(
      new NextRequest('http://localhost:3000/login', { headers: { 'x-forwarded-proto': 'https' } }),
    );
    const plain = proxy(new NextRequest('http://localhost:3000/login'));

    expect(direct.headers.get('content-security-policy')).toContain('upgrade-insecure-requests');
    expect(behindProxy.headers.get('content-security-policy')).toContain(
      'upgrade-insecure-requests',
    );
    expect(plain.headers.get('content-security-policy')).not.toContain('upgrade-insecure-requests');
  });
});
