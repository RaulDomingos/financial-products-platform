# Data Model

Source of truth: [`packages/database/prisma/schema.prisma`](../../packages/database/prisma/schema.prisma). Diagram: [ER diagram](./er-diagram.md).

## Conventions

| Concern          | Convention                                                                                                   | Reason                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Primary keys     | `uuid` with `DEFAULT uuidv7()` (PostgreSQL 18)                                                               | Globally unique, not enumerable, and time-ordered, so B-tree inserts stay localized and ids double as pagination cursors |
| Naming           | `snake_case` tables/columns via `@map`; camelCase in code                                                    | Idiomatic on both sides                                                                                                  |
| Timestamps       | `timestamptz(3)`                                                                                             | Unambiguous instants, millisecond precision                                                                              |
| Tenant ownership | Non-null `organization_id` leading composite indexes                                                         | Every tenant query is an index range scan (ADR-005)                                                                      |
| Money and rates  | `numeric(p, s)` (from Milestone 2)                                                                           | Exact decimal arithmetic, never floats                                                                                   |
| Secrets          | Hashed (SHA-256 for high-entropy tokens, Argon2id for passwords) or encrypted (AES-256-GCM for TOTP secrets) | A database leak does not leak usable credentials                                                                         |
| Deletion         | Users are **disabled** and organizations **suspended**, never deleted                                        | Preserves audit history; audit FKs use `RESTRICT`                                                                        |

## Integrity rules enforced by the database

Prisma's schema language cannot express these, so they are hand-written in the initial migration:

| Rule                                                    | Mechanism                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| Emails are lower-case                                   | `CHECK (email = lower(email))` on `users`                               |
| One pending invitation per organization and email       | Partial unique index `WHERE accepted_at IS NULL AND revoked_at IS NULL` |
| An invitation is either accepted or revoked, never both | `CHECK` constraint                                                      |
| The audit log is append-only                            | `BEFORE UPDATE OR DELETE` trigger raising `insufficient_privilege`      |

Application-level checks remain the first line of defense; these constraints make invariants hold even if a future code path forgets them.

## Tables (Milestone 1)

| Table                   | Purpose                                                    | Key indexes                                               |
| ----------------------- | ---------------------------------------------------------- | --------------------------------------------------------- |
| `users`                 | Global identities (one per email)                          | `email` unique                                            |
| `organizations`         | Tenants                                                    | `slug` unique                                             |
| `memberships`           | User ↔ organization with a role                            | `(organization_id, user_id)` unique, `user_id`            |
| `sessions`              | One per signed-in device; holds the active organization    | `(user_id, revoked_at)`                                   |
| `refresh_tokens`        | Rotating refresh tokens; `used_at` enables reuse detection | `token_hash` unique, `session_id`                         |
| `password_reset_tokens` | Single-use, 30-minute tokens                               | `token_hash` unique                                       |
| `mfa_recovery_codes`    | Single-use MFA recovery code hashes (10 per account)       | `code_hash` unique, `(user_id, used_at)`                  |
| `invitations`           | Email invitations with role, expiry and outcome            | `token_hash` unique, `(organization_id, created_at desc)` |
| `audit_logs`            | Append-only security and business event log                | `(organization_id, id desc)`, `(actor_user_id, id desc)`  |

## Local database

| Option                             | Command                                 |
| ---------------------------------- | --------------------------------------- |
| No Docker (embedded PostgreSQL 18) | `pnpm --filter @fpp/database db:start`  |
| Docker                             | `docker compose up -d postgres`         |
| Apply migrations                   | `pnpm --filter @fpp/database db:deploy` |
| Seed fictional demo data           | `pnpm --filter @fpp/database db:seed`   |
