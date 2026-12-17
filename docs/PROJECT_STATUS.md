# Project Status

_Last updated: 2026-12-17_

**Current milestone:** 1: Foundation, authentication and multi-tenancy
**Overall progress:** Milestone 1 in progress

## Milestone 1 checklist

| #    | Criterion                   | Status     |
| ---- | --------------------------- | ---------- |
| 1.1  | Monorepo tooling            | ✅ Done    |
| 1.2  | Architecture docs and ADRs  | ✅ Done    |
| 1.3  | Identity and tenancy schema | ⏳ Pending |
| 1.4  | Registration                | ⏳ Pending |
| 1.5  | Login and refresh rotation  | ⏳ Pending |
| 1.6  | Session management          | ⏳ Pending |
| 1.7  | Password recovery           | ⏳ Pending |
| 1.8  | TOTP MFA                    | ⏳ Pending |
| 1.9  | Invitations                 | ⏳ Pending |
| 1.10 | RBAC                        | ⏳ Pending |
| 1.11 | Tenant isolation tests      | ⏳ Pending |
| 1.12 | Audit log                   | ⏳ Pending |
| 1.13 | OpenAPI docs                | ⏳ Pending |
| 1.14 | Web authentication flows    | ⏳ Pending |
| 1.15 | CI pipeline                 | ⏳ Pending |

## Outstanding issues and risks

- None yet.

## Changelog

- **2026-12-17**: repository created; monorepo foundation and architecture baseline.
- **2026-12-17**: API foundation, CI with required checks and branch protection.
- **2026-12-17**: identity infrastructure: token hashing, Argon2id hasher, AES-256-GCM secret box, injectable clock, mailer (log/memory/smtp), transactional audit service.
- **2026-12-17**: authentication core: registration, login with progressive lockout, rotating refresh tokens with reuse detection, logout, global auth guard, per-client rate limiting, `GET /v1/me`.
- **2026-12-17**: session management: list devices, revoke one or all others, switch active organization (owner-scoped, 404 on foreign ids).
