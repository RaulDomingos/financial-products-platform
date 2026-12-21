# ADR-011: Web application architecture and token handling

- **Status:** Accepted
- **Date:** 2026-12-20

## Context

The web app is the first client of an API whose security model is already fixed: a 15-minute access JWT, a rotating refresh token in an `HttpOnly; SameSite=Strict` cookie scoped to `/v1/auth` (ADR-006), RFC 9457 problem details, and Zod contracts shared through `@fpp/contracts` (ADR-007). The open questions are where the access token lives in the browser, how the browser reaches the API, and how much of the app renders on the server.

Anything a script can read, an injected script can steal. The access token is short-lived but powerful, so the first question is how little exposure it needs.

## Options considered

### Where the access token lives

| Option                                               | Verdict                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `localStorage` / `sessionStorage`                    | Rejected: readable by any script on the page, and it survives tab restarts, so a stolen token outlives the visit                                 |
| A second, readable cookie                            | Rejected: puts the token on every request automatically, which re-introduces CSRF for the whole API                                              |
| **In memory only, restored from the refresh cookie** | **Chosen**: nothing persistent for a script to steal. A reload costs one `POST /v1/auth/refresh`, which the cookie authorizes without JavaScript |

### How the browser reaches the API

| Option                                                 | Verdict                                                                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Call the API origin directly with CORS and credentials | Rejected: `SameSite=Strict` cookies only travel between the same _site_, so it breaks as soon as the two hosts differ, and it widens the CORS surface |
| **Same-origin proxy: the web server forwards `/v1/*`** | **Chosen**: the browser sees one origin, the refresh cookie is first-party, and the API can keep CORS closed                                          |

The proxy exposes the API at the **same path** (`/v1/*`) rather than under `/api/*`, which ADR-006 had assumed. The refresh cookie is scoped to `Path=/v1/auth`; behind an `/api` prefix the browser would see `/api/v1/auth/...` and never send it. Keeping the path identical needs no change in the API and no cookie rewriting.

### How much renders on the server

| Option                                             | Verdict                                                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server components fetching with the user's session | Rejected for now: the access token is deliberately not available to the server, and cookies would have to be forwarded and refreshed in two places |
| **Client-side data fetching behind an auth shell** | **Chosen**: one place owns the token and the refresh, and TanStack Query handles caching and retries. Public pages (auth screens) stay static      |

## Decision

1. **The access token is held in a module-level variable**, never persisted. A single-flight refresh restores it on load and whenever a request returns `401`; concurrent requests wait for the same refresh, so one rotation happens, not many (a second rotation would present a used token and revoke the session).
2. **The web server proxies `/v1/*` to the API** (`API_ORIGIN`, default `http://localhost:4000`). In production the API must run with `TRUST_PROXY_HOPS` matching the proxy chain so per-IP rate limits see the client address, not the proxy.
3. **Forms reuse the contract schemas** through React Hook Form's Zod resolver, so the browser and the server validate with the same rules. The server stays authoritative: its problem details are mapped back onto fields and a form-level message.
4. **Problem details are parsed into one `ApiError` type** carrying `status`, the slug `type`, `detail`, `requestId` and field errors. Screens branch on the slug, never on message text.
5. **No sign-in after accepting an invitation or resetting a password**, as decided in ADR-006/008: both screens end by sending the user to the login page.
6. **Unit and component tests use Vitest and Testing Library.** Browser end-to-end tests (Playwright) belong to Milestone 6, with the rest of the delivery tooling.

## Consequences

- A script injected into a page can still _use_ the in-memory token while the page is open, but cannot take it away, and cannot obtain a new one without the HttpOnly cookie. A strict Content-Security-Policy (see the addendum below) narrows the injection surface.
- Each full page load makes one extra request to restore the session. It is a single indexed read on the API side.
- The server cannot render user-specific data. That is acceptable for an authenticated B2B tool, and it keeps the token out of server logs and caches.
- In AWS the load balancer routes `/v1/*` to the API directly (see the deployment view), so the browser still sees one origin and the cookie path still matches, with no extra hop through the web server. The Next.js rewrite is what makes the same layout work locally and anywhere without path routing.
- Development behind the proxy makes every request come from `127.0.0.1`, so per-IP rate limits are shared between local users. This is harmless on a laptop.

## Trade-offs accepted

- Opening several tabs makes each restore its own session context from the same cookie. Refresh rotation is tolerant of near-simultaneous use for this reason (the 10-second grace window in ADR-006).
- Giving up server components trades some first-paint speed for a smaller attack surface and a single auth code path.

## Addendum (2026-12-20): Content-Security-Policy

Decided with the application shell. A per-request policy is set by `src/proxy.ts` (the Next.js 16 name for middleware), built by a pure function in `src/lib/csp.ts`.

| Option                                              | Verdict                                                                                                                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script-src 'self' 'unsafe-inline'` on static pages | Rejected: inline script is allowed, which is the thing the policy exists to stop                                                                           |
| Hash-based policy                                   | Rejected: Next.js inlines bootstrap scripts whose content changes with every build and route, so the hash list would have to be generated and kept in sync |
| **Nonce per request with `strict-dynamic`**         | **Chosen**: only scripts and styles carrying this response's nonce run, and the bootstrap script may load the rest of the bundle                           |

Consequences:

- A nonce exists only per request, so **every page is rendered per request** (the root layout awaits `connection()`). Pages fetch their data in the browser anyway, so little is lost, but nothing is served as a static file any more.
- The policy allows no other origin, no plugins, no framing, and pins the base URL and form targets. The dev server additionally gets `unsafe-eval` and a websocket; production gets neither.
- `upgrade-insecure-requests` is added only when the request arrived over https (directly or through `x-forwarded-proto`); on plain http://localhost it would break every subresource.
- The API path (`/v1`) and static assets are outside the proxy.
- Verified against the running build: a different nonce on every response, every script tag carries it, and sign-in, MFA enrollment and the signed-in area work under the policy.
