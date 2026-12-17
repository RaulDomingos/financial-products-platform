# ADR-005: Shared-schema multi-tenancy with application-enforced isolation

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

Each financial institution (organization) must see only its own products, simulations, portfolios and reports. A user may belong to several organizations with different roles.

## Options considered

| Model                                 | Isolation | Cost / complexity                                                   |
| ------------------------------------- | --------- | ------------------------------------------------------------------- |
| Database per tenant                   | Strongest | One RDS per tenant, so migrations and cost multiply                 |
| Schema per tenant                     | Strong    | Migrations run N times; Prisma support is awkward                   |
| **Shared schema + `organization_id`** | Logical   | One schema and cheap tenants; isolation must be enforced rigorously |

## Decision

**Shared schema.** Every tenant-owned table has a non-null `organization_id` foreign key that leads its composite indexes.

Isolation is enforced in layers:

1. **Request context.** The access token identifies a session, and the session holds the _active organization_. The auth guard resolves the caller's membership and role **from the database on every request**, never from token claims, so role changes and removals take effect immediately.
2. **Tenant-scoped data access.** Services receive the `organizationId` from the authenticated context, never from request bodies or query strings. Every tenant query filters by it, and a lookup by id combines `id` and `organizationId`. A resource in another tenant therefore returns **404**, which does not leak its existence.
3. **Automated isolation tests.** Integration tests create two organizations and assert that every tenant endpoint refuses cross-tenant access.
4. **Planned hardening:** PostgreSQL Row-Level Security with `SET LOCAL app.organization_id` per transaction, as defense-in-depth against a forgotten filter.

## Consequences

- Adding a tenant costs one row.
- Platform administrators manage organizations through dedicated `/admin` endpoints; tenant endpoints stay strictly scoped.

## Trade-offs accepted

- RLS is deferred because it complicates connection pooling and Prisma transactions. Layers 1–3 must be airtight until then, and the isolation test suite is the guardrail.
