# Authentication Flows

Implements [ADR-006](../adr/006-authentication-sessions.md). Everything below is covered by integration tests against real PostgreSQL (`apps/api/test/auth-*.e2e-spec.ts`).

## Tokens at a glance

| Token         | Form                             | Lifetime                      | Where it lives                                    | Stored server-side                              |
| ------------- | -------------------------------- | ----------------------------- | ------------------------------------------------- | ----------------------------------------------- |
| Access token  | JWT (HS256), claims `sub`, `sid` | 15 min                        | Browser memory, `Authorization: Bearer`           | Nothing: the session row is checked per request |
| Refresh token | 256-bit opaque                   | 7 days, capped by the session | `HttpOnly; SameSite=Strict; Path=/v1/auth` cookie | SHA-256 hash only                               |
| Session       | Row in `sessions`                | 30 days absolute              | n/a                                               | Yes; can be revoked at any time                 |

## Registration

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant A as API
  participant DB as PostgreSQL

  C->>A: POST /v1/auth/register
  A->>DB: email already registered?
  DB-->>A: no
  Note over A: Argon2id hash computed before the transaction<br/>(slow work never holds a connection)
  A->>DB: BEGIN
  A->>DB: user, organization, ORG_ADMIN membership
  A->>DB: session + first refresh token (hash)
  A->>DB: audit: user.registered, organization.created
  A->>DB: COMMIT (any failure rolls everything back)
  A-->>C: 201 access token + Set-Cookie refresh
```

A duplicate email returns `409 email-already-registered` (rate limited to blunt enumeration). A sign-up that loses the unique-index race maps to the same 409 instead of a 500.

## Login and lockout

```mermaid
flowchart TD
  start([POST /v1/auth/login]) --> find{User found?}
  find -- no --> burn1[burn: spend a full hash verification]
  burn1 --> fail
  find -- yes --> locked{locked_until in the future?}
  locked -- yes --> burn2[burn, do not check the password]
  burn2 --> fail
  locked -- no --> verify{Password correct?}
  verify -- no --> count[failed attempts + 1]
  count --> lock{attempts >= 5?}
  lock -- yes --> setlock[lock 1 min, doubling per extra failure, max 15 min<br/>audit: login.locked]
  lock -- no --> fail
  setlock --> fail
  verify -- yes --> active{Account active?}
  active -- no --> fail
  active -- yes --> ok[reset counter, rehash if policy is stronger,<br/>open session, audit: login.succeeded]
  ok --> done([200 access token + refresh cookie])
  fail([401 invalid-credentials<br/>identical for every cause])
```

The response never says _why_ a login failed. The audit log records the reason (`unknown_email`, `wrong_password`, `account_locked`, `account_disabled`) without storing the probed email address.

## Refresh rotation and reuse detection

```mermaid
stateDiagram-v2
  [*] --> Unused: token issued
  Unused --> Used: refresh (atomic claim,<br/>new token issued)
  Used --> Used: replayed within 10 s<br/>(benign multi-tab race): 401, session kept
  Used --> SessionRevoked: replayed after 10 s<br/>(treated as theft)
  Unused --> Expired: 7 days or session end
  SessionRevoked --> [*]: every token of the session is dead,<br/>audit: session.reuse_detected
```

- **Atomic claim:** `UPDATE refresh_tokens SET used_at = now WHERE id = ? AND used_at IS NULL`. Of two simultaneous requests, exactly one gets a row count of 1.
- **Absolute lifetime:** a new refresh token expires at `min(now + 7 days, session.expires_at)`, so rotating forever cannot extend a session past 30 days.
- **Logout** identifies the session from the refresh cookie, so it works after the access token expired. It is idempotent.

## Per-request authorization

```mermaid
flowchart LR
  req[Request] --> thr[Throttler<br/>per-client budgets]
  thr --> jwt[Verify JWT<br/>HS256 + issuer pinned]
  jwt --> db[(Load session, user,<br/>membership, organization)]
  db --> ok{Session active,<br/>user enabled, not expired?}
  ok -- no --> r401[401 session-inactive]
  ok -- yes --> ctx[AuthContext:<br/>user, session, role]
  ctx --> handler[Controller]
```

Revoking a session, disabling a user, changing a role or suspending an organization takes effect on the **next request**, not when a token expires.

## Managing sessions and switching organization

| Endpoint                               | Rule                                                                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/auth/sessions`                | Own, unrevoked, unexpired sessions only; the caller's is marked `current`                                                                                  |
| `DELETE /v1/auth/sessions/:id`         | Lookup is `id AND owner`; someone else's session and an unknown id are the same 404, so ids cannot be probed. Ending the current session clears the cookie |
| `POST /v1/auth/sessions/revoke-others` | One UPDATE for every other active session; one audit entry with the count, none if nothing was revoked                                                     |
| `POST /v1/auth/switch-organization`    | Requires membership in an ACTIVE organization; not a member, unknown and suspended are the same 404                                                        |

Switching changes **session state, not the token**: the access token stays valid, the new organization's role applies from the next request, and the user's other devices keep their own organization (ADR-005). Revoked sessions lose both tokens immediately because the guard checks the session row on every request.

## Rate limits

| Budget                       | Default | Applies to                                          |
| ---------------------------- | ------- | --------------------------------------------------- |
| `AUTH_RATE_LIMIT_PER_MINUTE` | 10      | `/v1/auth/*`, shared across those routes per client |
| `RATE_LIMIT_PER_MINUTE`      | 300     | every route except health probes                    |

Counters are in memory (single instance) and move to Redis in Milestone 4. Client addresses honor `TRUST_PROXY_HOPS`, so a spoofed `X-Forwarded-For` cannot mint new budgets when no proxy is trusted.

## Known limitations (tracked)

- MFA is not enforced yet (step 5); the login response will gain an `MFA_REQUIRED` variant.
- Password recovery arrives in step 4 (it will also revoke every session).
- Access tokens remain valid for the HTTP request in flight when a session is revoked; revocation is checked at request start.
