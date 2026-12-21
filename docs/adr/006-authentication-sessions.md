# ADR-006: Authentication with short-lived JWTs and rotating refresh tokens

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Requirements: registration and invitation, login/logout, password recovery, session management (list and revoke devices), MFA, and organization switching. The authentication flow is part of what the portfolio is meant to show, so it is implemented in-house rather than delegated.

## Options considered

- **Managed identity (Cognito, Auth0, Clerk)**: the right call for many real products, but it hides the engineering this project exists to demonstrate.
- **Server-side sessions only (cookie → session row)**: simple and revocable, but every request needs a session lookup and APIs are harder to call from non-browser clients.
- **Stateless JWT only**: cannot be revoked before expiry.
- **Short-lived JWT + rotating opaque refresh token backed by a session row**: hybrid.

## Decision

- **Access token:** JWT (HS256), **15 minutes**, claims `sub` (user), `sid` (session). It is sent as `Authorization: Bearer` and the web client keeps it **in memory only**.
- **Refresh token:** 256-bit random opaque value, **SHA-256 hashed at rest**, delivered as an `HttpOnly; Secure; SameSite=Strict` cookie scoped to the auth path. It is **rotated on every use**.
- **Reuse detection:** presenting an already-rotated refresh token revokes the whole session, because it signals theft.
- **Revocation:** the auth guard checks that the session is still active on each request, so logout and "sign out other devices" take effect immediately.
- **Passwords:** Argon2id (`@node-rs/argon2`, prebuilt binaries) with a minimum length of 12 characters.
- **Brute force:** per-IP rate limits on auth routes, plus a per-account lockout with exponential backoff after repeated failures.
- **Password reset and invitations:** single-use, short-expiry random tokens, hashed at rest. A password reset revokes all sessions.
- **MFA:** TOTP (RFC 6238). Secrets are encrypted at rest with AES-256-GCM, and login becomes a two-step challenge.
- **Enumeration resistance:** "forgot password" always returns 202, and login failures return one generic error.

## Consequences

- One database read per request for session validation. It is indexed by primary key and can be cached in Redis later.
- The web app calls the API through a same-origin rewrite of `/v1/*`, so the refresh cookie is first-party and CORS stays strict. (This originally said `/api/*`; the cookie is scoped to `/v1/auth`, so the path must not change. See ADR-011.)

## Trade-offs accepted

- HS256 means a single shared secret. RS256 with key rotation (JWKS) is the upgrade path if other services ever need to verify tokens.
