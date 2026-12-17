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

## Secrets

- Secrets are read from environment variables, validated at boot, and the process refuses to start if they are missing or weak (`JWT_ACCESS_SECRET` ≥ 32 bytes, `MFA_ENCRYPTION_KEY` = 32 bytes base64).
- `.env` files are git-ignored; `.env.example` documents every variable with placeholder values.
- In AWS, secrets come from Secrets Manager and are injected into ECS task definitions.

## Responsible disclosure

See [SECURITY.md](../../SECURITY.md).
