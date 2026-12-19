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

## Password recovery and change

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant A as API
  participant BG as Background tasks
  participant DB as PostgreSQL
  participant M as Mailer

  U->>A: POST /v1/auth/forgot-password {email}
  A-->>U: 202 (empty body, always)
  A->>BG: schedule processing
  BG->>DB: user exists and is ACTIVE?
  alt unknown or disabled
    BG-->>BG: nothing (no write, no email)
  else fewer than 3 requests in the last hour
    BG->>DB: supersede older links, store SHA-256 of new token (30 min), audit
    BG->>M: email with single-use link
  else cap reached
    BG->>DB: audit outcome "throttled" (no email)
  end

  U->>A: POST /v1/auth/reset-password {token, newPassword}
  A->>DB: token exists, unused, unexpired, user ACTIVE?
  A->>DB: BEGIN, claim token (UPDATE ... WHERE used_at IS NULL)
  A->>DB: new hash, clear lockout, revoke ALL sessions, audit, COMMIT
  A-->>U: 204 (not signed in: log in with the new password)
  A->>BG: security notice email
```

| Property                    | How                                                                                                                                                                                       |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No account enumeration      | The 202 is identical and **all** work, including database access, runs after the response; a slow SMTP server cannot be timed                                                             |
| Inbox flooding              | At most 3 emails per account per hour; further requests still answer 202                                                                                                                  |
| Single use                  | Atomic claim; of two simultaneous submissions exactly one wins                                                                                                                            |
| Opaque failure              | Unknown, used, expired and disabled-account links all return the same `invalid-reset-token`                                                                                               |
| Mailbox access is not trust | Reset signs out every device, and does not sign the caller in, so a future MFA step cannot be bypassed                                                                                    |
| Change keeps the caller     | `change-password` signs out the _other_ devices and keeps the current one                                                                                                                 |
| Shared lockout              | Wrong current passwords count toward the same counter as login (a stolen access token buys no extra guesses) and answer 422, not 401, so clients do not mistake it for an expired session |
| Notice                      | Every change emails the owner (what, when, what to do if it was not them) without any credential                                                                                          |

## Multi-factor authentication

Design and trade-offs: [ADR-008](../adr/008-multi-factor-authentication.md).

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant A as API
  participant DB as PostgreSQL

  Note over U,A: Enrollment (authenticated)
  U->>A: POST /auth/mfa/setup {currentPassword}
  A->>DB: store pending secret (AES-256-GCM, bound to the user)
  A-->>U: secret + otpauth URL (scan as QR)
  U->>A: POST /auth/mfa/enable {code}
  A->>DB: activate atomically, 10 recovery code hashes, revoke OTHER sessions
  A-->>U: recovery codes (shown once)

  Note over U,A: Login
  U->>A: POST /auth/login {email, password}
  A-->>U: MFA_REQUIRED + mfaToken (5 min, no session, no cookie)
  U->>A: POST /auth/mfa/verify {mfaToken, code}
  A->>DB: verify TOTP, burn its time step (conditional UPDATE)
  A->>DB: reset lockout counter, open session, audit (method totp)
  A-->>U: access token + refresh cookie
```

| Property                                              | How                                                                                                                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enrollment cannot strand a user                       | The secret stays pending until a valid code confirms it                                                                                                   |
| A stolen access token cannot add or remove the factor | `setup` needs the password; `disable` and recovery-code regeneration need password **and** a current code                                                 |
| Codes cannot be replayed                              | The time step of the last accepted code is claimed with a conditional `UPDATE`, so the same code fails the second time even when submitted simultaneously |
| Clock drift                                           | One 30-second step either side is accepted                                                                                                                |
| Guessing is bounded                                   | Wrong codes share the per-account lockout counter, which resets only after a **complete** login, so interleaving correct passwords cannot dodge the lock  |
| Challenge is single purpose                           | Own audience, derived signing key, no session id: it is not an access token and an access token is not a challenge                                        |
| Recovery codes                                        | Ten single-use, 60-bit codes shown once, stored as SHA-256 hashes, claimed atomically, replaced as a set                                                  |
| Password reset keeps MFA                              | A mailbox is not the second factor, so the next login still needs it                                                                                      |

### Reset by a platform administrator (lost device and codes)

A user who lost both the authenticator and the recovery codes is recovered by a platform administrator (ADR-010), through `POST /v1/admin/users/:id/mfa/reset`:

```mermaid
sequenceDiagram
  autonumber
  participant O as Platform administrator
  participant A as API
  participant DB as PostgreSQL
  participant U as User

  O->>A: POST /admin/users/:id/mfa/reset {reason}
  A->>A: refuse own account, require reason (10 to 500 characters)
  A->>DB: one transaction: clear secret, pending secret and replay step
  A->>DB: delete recovery codes, revoke every session (mfa_reset_by_admin)
  A->>DB: audit identity.mfa.reset_by_admin with the reason
  A-->>O: 204
  A--)U: email: what happened, when, how to secure the account
```

The reset is a conditional update, so simultaneous resets produce one winner, and a user without MFA gets 409. A sign-in that was halfway through its second step stops working, since the challenge is only honored while MFA is enabled. The user then signs in with the password and may enroll again. The operator's reason is **not** in the email: it stays in the audit log.

## Organization invitations

```mermaid
sequenceDiagram
  autonumber
  participant A as Administrator (members:manage)
  participant API as API
  participant BG as Background tasks
  participant I as Invitee

  A->>API: POST /organization/invitations {email, role}
  API->>API: hourly cap, not already a member
  API->>API: supersede a pending invitation to the same address
  API-->>A: 201 (the link is never returned)
  API->>BG: email the link (single use, 7 days)
  BG-->>I: email

  I->>API: GET /invitations/preview?token=...
  API-->>I: organization, email, role, accountExists
  I->>API: POST /invitations/accept {token, displayName?, password}
  Note over API: claim the invitation FIRST (atomic), then create the account and membership
  API-->>I: 204, no session. Sign in normally afterwards.
```

| Property                                 | How                                                                                                                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The role cannot be raised by the invitee | It is fixed when an administrator creates the invitation; the accept request carries no role or email                                                                                                   |
| Single use under concurrency             | The invitation is claimed with a conditional `UPDATE` **before** anything is created, so of two simultaneous acceptances the second waits, finds it consumed and stops without creating a stray account |
| Opaque failures                          | Unknown, used, revoked, expired and suspended-organization links all answer the same `404 invalid-invitation`, in preview and in accept                                                                 |
| Existing accounts prove it is them       | They must confirm the password; wrong attempts count toward the login lockout, so a link cannot be used to guess passwords                                                                              |
| A link is not a second factor            | Accepting signs nobody in. An account with MFA still faces it at the next login                                                                                                                         |
| No mail flooding                         | At most `INVITATION_RATE_LIMIT_PER_HOUR` per organization (default 20, re-sends count) and a strict per-client limit on the public endpoints                                                            |
| Delivery cannot fail the request         | The email is sent from background tasks; an outage does not break creating an invitation                                                                                                                |

## Rate limits

| Budget                       | Default | Applies to                                          |
| ---------------------------- | ------- | --------------------------------------------------- |
| `AUTH_RATE_LIMIT_PER_MINUTE` | 10      | `/v1/auth/*`, shared across those routes per client |
| `RATE_LIMIT_PER_MINUTE`      | 300     | every route except health probes                    |

Counters are in memory (single instance) and move to Redis in Milestone 4. Client addresses honor `TRUST_PROXY_HOPS`, so a spoofed `X-Forwarded-For` cannot mint new budgets when no proxy is trusted.

## Known limitations (tracked)

- A user who loses both the authenticator and the recovery codes needs a platform administrator to reset the second factor (see above); there is no self-service path by design.
- There is no endpoint to promote or demote platform administrators yet: the flag is set by the seed script and by direct database access (ADR-010).
- Using a recovery code is audited but does not yet notify the owner by email.
- Reset emails are sent from an in-process background task (interim): a crash between the database commit and delivery loses that email. Milestone 4 moves notifications to a durable BullMQ queue with the transactional outbox.
- Access tokens remain valid for the HTTP request in flight when a session is revoked; revocation is checked at request start.
