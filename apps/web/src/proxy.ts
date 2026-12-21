import { NextResponse, type NextRequest } from 'next/server';
import { buildContentSecurityPolicy, generateNonce } from '@/lib/csp';

/**
 * Sets a per-request Content-Security-Policy. The policy goes on the request too, because that is
 * where Next.js reads the nonce from to stamp it on its own scripts and styles while rendering.
 */
export function proxy(request: NextRequest): NextResponse {
  const policy = buildContentSecurityPolicy({
    nonce: generateNonce(),
    development: process.env.NODE_ENV === 'development',
    secure:
      request.nextUrl.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https',
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not the static assets, and not the API, which the rewrite forwards untouched.
      source: '/((?!v1|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
