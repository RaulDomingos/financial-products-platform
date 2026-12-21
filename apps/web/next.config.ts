import type { NextConfig } from 'next';

/**
 * The browser talks to one origin only (ADR-011). Requests to /v1/* are
 * forwarded to the API at the same path, which keeps the refresh cookie
 * (scoped to /v1/auth) first-party and lets the API leave CORS closed.
 */
const apiOrigin = new URL(process.env.API_ORIGIN ?? 'http://localhost:4000').origin;

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  typedRoutes: true,
  rewrites() {
    return [{ source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*` }];
  },
  headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
