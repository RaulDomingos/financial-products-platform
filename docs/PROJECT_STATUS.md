# Project Status

_Last updated: 2026-12-19_

**Current milestone:** 1: Foundation, authentication and multi-tenancy
**Overall progress:** Milestone 1 in progress

## Milestone 1 checklist

| #    | Criterion                   | Status                                                                            |
| ---- | --------------------------- | --------------------------------------------------------------------------------- |
| 1.1  | Monorepo tooling            | ✅ Done                                                                           |
| 1.2  | Architecture docs and ADRs  | ✅ Done                                                                           |
| 1.3  | Identity and tenancy schema | ✅ Done (PR #4)                                                                   |
| 1.4  | Registration                | ✅ Done (PR #8)                                                                   |
| 1.5  | Login and refresh rotation  | ✅ Done (PR #8)                                                                   |
| 1.6  | Session management          | ✅ Done (PR #9)                                                                   |
| 1.7  | Password recovery           | ✅ Done (this milestone, step 4)                                                  |
| 1.8  | TOTP MFA                    | ✅ Done (enrollment, two-step login, recovery codes)                              |
| 1.9  | Invitations                 | ✅ Done (create, list, revoke, preview, accept)                                   |
| 1.10 | RBAC                        | ✅ Done (deny-by-default policies, role by endpoint matrix)                       |
| 1.11 | Tenant isolation tests      | ✅ Done (route-driven suite: every tenant route has an attack case)               |
| 1.12 | Audit log                   | ✅ Done (append-only table, transactional writer, per-organization read endpoint) |
| 1.13 | OpenAPI docs                | ✅ Done (conformance test against the real routes, committed snapshot)            |
| 1.14 | Web authentication flows    | ⏳ Pending (step 7)                                                               |
| 1.15 | CI pipeline                 | ✅ Done (PR #6)                                                                   |

## Outstanding issues and risks

- **Platform administrators are managed outside the API**: the flag is set by the seed script or the database; there is no endpoint to promote or demote operators and no cross-tenant audit viewer (ADR-010). Acceptable for the demo, to revisit before any real operator access.
- **One integration test timed out once** (`invitations`, "survives a mail outage", 30 s) in a full run under machine load; it passed in 3 isolated runs and in the next full run. Not reproduced, so the cause is unconfirmed. If it recurs in CI, harden the harness (the embedded PostgreSQL shutdown is the suspect).
- **Interim, single-instance mechanisms** (both move in Milestone 4 with Redis/BullMQ): rate-limit counters are in memory, and emails are sent from an in-process background task, so a crash between a commit and delivery loses that email.
- **Lockout state is per account and public-facing only through audit**: the response never reveals it, by design, which makes support cases depend on the audit log.
- **TS 7 / NestJS 12 / Prisma 8** are deliberately not adopted yet (ADR-004); revisit when the lint and Zod tooling support them.

## Changelog

- **2026-12-17**: repository created; monorepo foundation and architecture baseline.
- **2026-12-17**: API foundation, CI with required checks and branch protection.
- **2026-12-17**: identity infrastructure: token hashing, Argon2id hasher, AES-256-GCM secret box, injectable clock, mailer (log/memory/smtp), transactional audit service.
- **2026-12-17**: authentication core: registration, login with progressive lockout, rotating refresh tokens with reuse detection, logout, global auth guard, per-client rate limiting, `GET /v1/me`.
- **2026-12-17**: session management: list devices, revoke one or all others, switch active organization (owner-scoped, 404 on foreign ids).
- **2026-12-17**: password recovery: forgot/reset/change with single-use hashed links, enumeration-proof responses, full session revocation, shared lockout and security notices; background tasks for deferred work.
- **2026-12-17**: multi-factor authentication: TOTP enrollment with recovery codes, two-step login with a challenge token, replay-proof codes, lockout shared with passwords.
- **2026-12-19**: authorization and organizations: deny-by-default route policies with a route-coverage test, organization settings, member roles and removal, last-administrator protection, the per-organization audit log.
- **2026-12-19**: invitations: emailed single-use links with a role fixed by the inviter, atomic acceptance for new and existing accounts, hourly cap, opaque failures.
- **2026-12-19**: platform administration (ADR-010): list, suspend and reactivate organizations; MFA reset with a mandatory reason, every session revoked and a notice to the user, which resolves the lost-device limitation. Route-driven tenant isolation suite and OpenAPI conformance with a committed snapshot. 278 integration, 90 API unit and 35 contract tests; 36 deliberate breaks of security rules, all caught.
