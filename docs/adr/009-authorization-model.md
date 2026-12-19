# ADR-009: Deny-by-default authorization with declared route policies

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Authentication answers "who are you". The platform also has to answer "what may you do, and in which organization". The data is multi-tenant (ADR-005), so the worst failure mode is not a bug in one endpoint: it is a **new endpoint that nobody remembered to protect**. Frameworks make that easy, because an unannotated route is simply open to any signed-in user.

Roles and the permission matrix already exist as data in `@fpp/contracts` (five organization roles, thirteen `resource:action` permissions). What is missing is enforcement that cannot be forgotten.

## Options considered

| Option                                                                                         | Verdict                                                                           |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Check permissions inside each service method                                                   | Rejected: scattered, and a missing check is invisible                             |
| Guard that applies a permission only when a route declares one                                 | Rejected: this is allow-by-default, so a forgotten annotation is an open endpoint |
| **Guard that denies every route without a declared policy, plus a test that lists all routes** | **Chosen**                                                                        |
| Row-level security as the only barrier                                                         | Complementary, not a replacement: planned hardening in Milestone 6 (ADR-005)      |

## Decision

Every route must declare exactly one policy, or be marked `@Public()`:

| Decorator                              | Meaning                                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `@RequirePermission('members:manage')` | The caller's role **in the active organization** must grant the permission. No active organization means 403 |
| `@AnyAuthenticated()`                  | Any signed-in user, regardless of organization (profile, own sessions, own password, own MFA)                |
| `@PlatformAdminOnly()`                 | The platform-administrator flag, which grants no tenant data access on its own                               |

A global `PermissionsGuard` runs after the authentication guard. A route with no declared policy is **denied with 403 and logged as an error**, so a forgotten annotation fails closed instead of open.

The guard's decision uses the `AuthContext` the authentication guard rebuilt from the database on this request, so role changes apply on the next request (ADR-006).

**A route-coverage test** enumerates every controller route registered in the application and fails the build if one is neither `@Public()` nor annotated. It also asserts that it found a plausible number of routes, so an enumeration that silently returns nothing cannot pass.

**Tenant scope** is a second, independent rule: services take the organization from `AuthContext`, never from the request, and look resources up by `id AND organizationId`, answering 404 for anything outside the tenant (ADR-005). The permission decides _whether_ the action is allowed; the tenant scope decides _on which data_.

**Platform administrators** are not tenant members by default. Being one grants `@PlatformAdminOnly()` routes and nothing else: in an organization they act with the role they hold there, like anyone.

**Protecting the last administrator.** An organization must always keep one `ORG_ADMIN`. Demoting or removing the last one is refused. The check runs in a transaction that first locks the organization's admin memberships (`SELECT ... FOR UPDATE`), so two administrators demoting each other at the same time cannot both succeed.

## Consequences

- A new endpoint cannot ship unprotected: it either states its policy or the test suite and the runtime reject it.
- Policies are visible next to each route, which makes review and the generated API documentation straightforward.
- The permission matrix stays data, so UI and API cannot drift.

## Trade-offs accepted

- Every controller needs an annotation, including trivial ones; this is deliberate friction.
- Permissions are role-based and coarse (`products:write`, not "this product"). Finer rules, such as "only the product's author", belong in the domain services when a feature needs them.
- The role is the one in the _active_ organization of the session. A user who belongs to two organizations switches explicitly.
