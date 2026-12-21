export interface CspOptions {
  /** A fresh, unpredictable value for this request; scripts and styles run only if they carry it. */
  nonce: string;
  /** The dev server needs eval for React's debugging and a websocket for hot reload. */
  development: boolean;
  /** Ask the browser to upgrade http subresources. Only meaningful (and safe) when served over https. */
  secure: boolean;
}

/**
 * The Content-Security-Policy for one response. It is strict by default: nothing loads from another
 * origin, nothing inline runs without this request's nonce, and the page cannot be framed, be
 * given another base URL, or post a form elsewhere. `strict-dynamic` lets the nonced bootstrap script
 * load the rest of the bundles without listing each one.
 */
export function buildContentSecurityPolicy({ nonce, development, secure }: CspOptions): string {
  const directives = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'nonce-${nonce}'`,
    `img-src 'self' blob: data:`,
    `font-src 'self'`,
    `connect-src 'self'${development ? ' ws: wss:' : ''}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ];
  if (secure) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

/** 128 bits from the platform's CSPRNG, base64-encoded: unique per request and not guessable. */
export function generateNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
