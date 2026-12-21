# Security Model

## Threat model summary

| Asset              | Threat                           | Control                                                                                                               |
| ------------------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| User credentials   | Credential stuffing, brute force | Argon2id, per-IP rate limiting, account lockout with backoff, optional TOTP MFA                                       |
| Sessions           | Token theft, replay              | 15-minute JWT, HttpOnly/SameSite=Strict refresh cookie, rotation with reuse detection, server-side revocation         |
| Tenant data        | Cross-tenant access (IDOR)       | Tenant id from session only, `id + organizationId` lookups, 404 on mismatch, isolation test suite                     |
| Privileged actions | Privilege escalation             | Permission guard on every endpoint, membership resolved from the DB per request, last-admin protection                |
| Account recovery   | Enumeration, token guessing      | Uniform 202 responses, 256-bit single-use tokens hashed at rest, 30-minute expiry                                     |
| MFA secrets        | Database leak                    | AES-256-GCM encryption with a key outside the database                                                                |
| Audit trail        | Tampering, repudiation           | Append-only audit table (no update/delete paths in code), actor + IP + user agent recorded                            |
| Inputs             | Injection, XSS                   | Zod validation at the boundary, Prisma parameterized queries, React output escaping, strict security headers (helmet) |

## Authentication

See [authentication-flows.md](./authentication-flows.md) for the diagrams. Summary of controls and their tests:

| Control                                                          | Behavior                                                                                                                                                                                                              |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credential errors                                                | One identical `invalid-credentials` response for unknown email, wrong password, locked and disabled accounts; unknown emails and locked accounts still pay for a hash verification                                    |
| Lockout                                                          | 5 failures lock the account 1 minute, doubling per extra failure up to 15 minutes; resets on success                                                                                                                  |
| Access token                                                     | 15 minutes, HS256, algorithm and issuer pinned; `alg: none`, foreign issuer and edited payloads are rejected                                                                                                          |
| Refresh token                                                    | Rotated on every use, claimed atomically; replay after 10 s revokes the session; never outlives the 30-day session                                                                                                    |
| Per-request state                                                | Session, user, membership and organization are re-read on every request                                                                                                                                               |
| Rate limiting                                                    | Strict per-client budget shared by all credential routes; `Retry-After` on 429                                                                                                                                        |
| Session ownership                                                | Session and organization lookups combine the id with the caller; foreign and missing resources are indistinguishable (404)                                                                                            |
| Multi-factor authentication                                      | TOTP with pending-then-confirmed enrollment, password (and code) required to change it, replay-proof codes, shared lockout, single-use hashed recovery codes, challenge token with its own audience and key (ADR-008) |
| Invitation abuse (privilege escalation, mail flooding, guessing) | Role fixed by the inviter, atomic single-use claim, opaque failures, password confirmation for existing accounts on the login lockout, hourly cap per organization                                                    |
| Forgotten authorization                                          | Deny-by-default guard plus a route-coverage test (ADR-009)                                                                                                                                                            |
| Losing the last administrator                                    | Refused, with a row lock that makes concurrent demotions safe                                                                                                                                                         |
| Password recovery                                                | Same 202 for any email with all work deferred, 3 emails per account per hour, 30-minute single-use hashed tokens, identical failure for every invalid link, every session revoked on reset                            |
| Password change                                                  | Current password required and counted toward the login lockout; other sessions revoked; owner notified by email                                                                                                       |
| Cookie                                                           | `HttpOnly`, `SameSite=Strict`, `Secure` (configurable), `Path=/v1/auth`                                                                                                                                               |

## Cryptographic primitives

| Purpose                                    | Primitive                          | Implementation          | Notes                                                                                                                          |
| ------------------------------------------ | ---------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Password storage                           | Argon2id, 19 MiB, 2 passes, 1 lane | `PasswordHasher`        | OWASP minimum pinned explicitly; `needsRehash()` upgrades weaker hashes at login; `burn()` equalizes timing for unknown emails |
| Opaque tokens (refresh, reset, invitation) | 256-bit random, SHA-256 at rest    | `generateOpaqueToken()` | A fast hash is correct: the input has full entropy                                                                             |
| MFA secrets                                | AES-256-GCM, 96-bit random nonce   | `SecretBox`             | Format `v1.<iv>.<tag>.<ciphertext>`; the user id is bound as AAD, so a ciphertext copied to another user fails authentication  |
| Constant-time compare                      | `timingSafeEqual`                  | `safeEqual()`           | For values that must not leak through timing                                                                                   |
| Audit metadata                             | Key-based redaction                | `AuditService`          | Credential-like keys are replaced with `[REDACTED]`                                                                            |

Audit entries written for a change join that change's database transaction, so the log commits or rolls back with it. The log itself is append-only, enforced by a database trigger.

## Outbound email

Invitation and password-reset emails contain single-use links. In production the transport must be `smtp`: the `log` and `memory` transports drop messages, so the process refuses to start with them. User-controlled names are HTML-escaped in every template.

## Roles and permissions

Permissions are defined in `packages/contracts` and enforced by the API.

| Permission                                     | Org Admin | Product Mgr | Analyst | Portfolio Mgr | Read-only |
| ---------------------------------------------- | :-------: | :---------: | :-----: | :-----------: | :-------: |
| `organization:read`                            |    ✅     |     ✅      |   ✅    |      ✅       |    ✅     |
| `organization:update`                          |    ✅     |             |         |               |           |
| `members:read`                                 |    ✅     |     ✅      |   ✅    |      ✅       |    ✅     |
| `members:manage` (invite, change role, remove) |    ✅     |             |         |               |           |
| `audit:read`                                   |    ✅     |             |         |               |           |
| `products:read`                                |    ✅     |     ✅      |   ✅    |      ✅       |    ✅     |
| `products:write`                               |    ✅     |     ✅      |         |               |           |
| `products:approve`                             |    ✅     |     ✅      |         |               |           |
| `simulations:read`                             |    ✅     |     ✅      |   ✅    |      ✅       |    ✅     |
| `simulations:run`                              |    ✅     |     ✅      |   ✅    |      ✅       |           |
| `portfolios:read`                              |    ✅     |     ✅      |   ✅    |      ✅       |    ✅     |
| `portfolios:write`                             |    ✅     |             |         |      ✅       |           |
| `reports:generate`                             |    ✅     |     ✅      |   ✅    |      ✅       |           |

**Platform Administrator** is a user-level flag, not an organization role. It grants access to `/v1/admin/*` only and gives no implicit access to tenant data.

### How permissions are enforced

[ADR-009](../adr/009-authorization-model.md): every route declares a policy (`@RequirePermission`, `@AnyAuthenticated` or `@PlatformAdminOnly`) or is public. A global guard **denies and logs** any route that declares none, and a test enumerates all registered routes so a forgotten annotation fails the build.

| Endpoint                                                                              | Permission                                             |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /v1/organization`                                                                | `organization:read`                                    |
| `PATCH /v1/organization`                                                              | `organization:update`                                  |
| `GET /v1/organization/members`                                                        | `members:read`                                         |
| `PATCH /v1/organization/members/:userId/role`                                         | `members:manage`                                       |
| `DELETE /v1/organization/members/:userId`                                             | `members:manage`                                       |
| `GET /v1/organization/audit-logs`                                                     | `audit:read`                                           |
| `POST`, `GET /v1/organization/invitations`, `DELETE /v1/organization/invitations/:id` | `members:manage`                                       |
| `GET /v1/invitations/preview`, `POST /v1/invitations/accept`                          | public (holder of the emailed link), strict rate limit |
| `/v1/me`, `/v1/auth/sessions`, password, MFA                                          | any signed-in user (own account only)                  |
| `/v1/admin/*` (list organizations, suspend or reactivate one, reset a user's MFA)     | platform administrator flag (ADR-010), no tenant data  |

Tenant scope is a separate rule from permission: the organization comes from the authenticated context, no endpoint accepts one, and lookups combine the id with it, so a member of another organization and a member that does not exist are the same 404. An organization always keeps at least one administrator; the check locks the administrator rows, so two administrators demoting each other at the same instant cannot both succeed.

### Platform administration

[ADR-010](../adr/010-platform-administration.md) fixes what the operator can do: list organizations (record and member count only), suspend or reactivate one, and reset a user's MFA. There is no impersonation and no access to members, products or tenant audit logs.

The MFA reset is the sensitive action, because recovering an account without its second factor is also what a social-engineering attacker asks for. It requires a written reason (10 to 500 characters) that is stored in the audit log, revokes **every** session of the user, emails the user, and cannot target the operator's own account. The operator flag is read from the database on every request, so removing it takes effect on the next call.

### Tenant isolation is tested from the route list

`test/tenant-isolation.e2e-spec.ts` enumerates the registered routes and requires an isolation case for every route with a tenant permission. Routes without an id are attacked with the victim's organization id in the query, body and headers; routes with an id must answer the victim's real id exactly like an unknown one. After each attack a snapshot of the victim must be unchanged. A new tenant route without a case fails the build, so later modules join the suite by construction.

## Web client (ADR-011)

| Concern                    | How it is handled                                                                                                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Access token storage       | In memory only. Never in `localStorage`, `sessionStorage` or a readable cookie. A script injected into a page can use the token while the page is open but cannot take it away, and cannot get a new one without the HttpOnly refresh cookie     |
| Reaching the API           | One origin. The web server forwards `/v1/*` at the same path, so the `SameSite=Strict` refresh cookie (`Path=/v1/auth`) is first-party and API CORS stays closed                                                                                 |
| Concurrent refresh         | Single-flight: rotation makes a refresh token single-use, so two parallel refreshes would present the same token twice, which the API treats as theft and answers by revoking the session                                                        |
| Failed lookups             | A server that cannot be reached is "unavailable", never "signed out": a failed check says nothing about the session. Sign-out drops the local token only after the server confirms, otherwise the cookie would quietly sign the user back in     |
| Cache across users         | Signing out, or a request that proves the session is gone, empties every cached query except the session, so data fetched for one user is never shown to the next                                                                                |
| Open redirect              | The `next` parameter is attacker-controlled. Only a path on this site is accepted; `//host`, `/\host`, schemes and control characters are refused                                                                                                |
| Single-use tokens in links | Read once into memory and removed from the address bar and history. Pages that carry one are `noindex` with `no-referrer`                                                                                                                        |
| Account enumeration        | The forgot-password screen confirms in conditional wording and never says an account was found; server errors (5xx) show a request reference, never server wording                                                                               |
| Recovery codes             | Shown once, with copy and download, and the screen will not continue until the user confirms they are saved. The enrollment screen keeps its own state instead of following the profile, so the server confirming MFA cannot swap the codes away |
| Organization switch        | The server confirms first; only then is everything cached for the previous organization discarded, so one organization's data is never shown under another                                                                                       |
| Wrong password or code     | The API answers 422, not 401, for these on authenticated routes, because the client reads a 401 as an expired session and would sign the user out for a typo                                                                                     |
| Headers                    | `nosniff`, frame denial, strict referrer policy, empty permissions policy, and a per-request Content-Security-Policy (nonce and `strict-dynamic`, no other origin, no framing, no eval in production; see the ADR-011 addendum)                  |

## Secrets

- Secrets are read from environment variables, validated at boot, and the process refuses to start if they are missing or weak (`JWT_ACCESS_SECRET` ≥ 32 bytes, `MFA_ENCRYPTION_KEY` = 32 bytes base64).
- `.env` files are git-ignored; `.env.example` documents every variable with placeholder values.
- In AWS, secrets come from Secrets Manager and are injected into ECS task definitions.

## Responsible disclosure

See [SECURITY.md](../../SECURITY.md).
