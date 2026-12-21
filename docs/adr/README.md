# Architecture Decision Records

ADRs capture **why** the system looks the way it does. Each record states the problem, the alternatives that were considered, the decision, and its consequences and trade-offs.

Records are immutable once accepted: a changed decision gets a new ADR that supersedes the old one.

| #   | Title                                                                                            | Status   |
| --- | ------------------------------------------------------------------------------------------------ | -------- |
| 001 | [Modular monolith with independent workers](./001-architecture-style.md)                         | Accepted |
| 002 | [PostgreSQL with Prisma ORM](./002-database-choice.md)                                           | Accepted |
| 003 | [Asynchronous processing with BullMQ](./003-async-processing.md)                                 | Accepted |
| 004 | [pnpm + Turborepo monorepo and pinned toolchain](./004-monorepo-tooling.md)                      | Accepted |
| 005 | [Shared-schema multi-tenancy](./005-multi-tenancy.md)                                            | Accepted |
| 006 | [Authentication: short-lived JWT + rotating refresh tokens](./006-authentication-sessions.md)    | Accepted |
| 007 | [Zod schemas as the single source of API contracts](./007-contracts-and-validation.md)           | Accepted |
| 008 | [Multi-factor authentication with TOTP and recovery codes](./008-multi-factor-authentication.md) | Accepted |
| 009 | [Deny-by-default authorization with declared route policies](./009-authorization-model.md)       | Accepted |
| 010 | [Platform administration boundaries](./010-platform-administration.md)                           | Accepted |
| 011 | [Web application architecture and token handling](./011-web-application-architecture.md)         | Accepted |

## Template

```markdown
# ADR-NNN: Title

- **Status:** Proposed | Accepted | Superseded by ADR-XXX
- **Date:** YYYY-MM-DD

## Context

## Options considered

## Decision

## Consequences

## Trade-offs accepted
```
