# ADR-010: Platform administration boundaries

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Someone has to operate the platform: suspend an organization that violates the terms of use, and help a user who has lost their authenticator and their recovery codes (the known limitation recorded in ADR-008). That someone is the **platform administrator** (`users.is_platform_admin`), distinct from the **organization administrator** (`ORG_ADMIN`), who administers one tenant.

Operator access is the classic way multi-tenant products leak data: a "super admin" who can read everything is also the account an attacker wants most. The design question is therefore not what the operator _can_ do, but what the system makes it _impossible_ to do silently.

## Options considered

| Option                                                                                            | Verdict                                                                                                     |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Operator impersonates tenant users to help them                                                   | Rejected: it defeats the audit trail (actions look like the user's) and is the usual path for insider abuse |
| Operator with read access to every tenant's data "for support"                                    | Rejected: no current operational need, and it turns one stolen credential into a breach of every tenant     |
| Direct database edits for MFA resets                                                              | Rejected: no justification recorded, no notification to the user, no revocation of live sessions            |
| **A small, explicit API surface where every sensitive action is justified, audited and notified** | **Chosen**                                                                                                  |

## Decision

The platform administrator role grants **three capabilities and no tenant data access**:

| Capability                         | Endpoint                                   | Safeguards                                                                                                                                          |
| ---------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| List organizations                 | `GET /v1/admin/organizations`              | Name, slug, status, settings and member count only. No members, no products, no audit log of the tenant                                             |
| Suspend or reactivate organization | `PATCH /v1/admin/organizations/:id/status` | Audited with the previous and new status in the organization's own audit log, so its administrators can see it. Idempotent: no write when unchanged |
| Reset a user's MFA                 | `POST /v1/admin/users/:id/mfa/reset`       | See below                                                                                                                                           |

### MFA reset

Recovering an account whose second factor is lost is also exactly what an attacker with social-engineering skills asks for. The reset therefore carries four safeguards, none of them optional:

1. **A written reason** (10 to 500 characters) stored in the audit log. It cannot be empty, and the operator knows it will be read.
2. **Every session of the user is revoked** (`revoked_reason = mfa_reset_by_admin`), so a reset can never leave a live, possibly attacker-held session behind.
3. **The user is notified by email**, including when and that an operator did it, with a link to secure the account. The user is the best detector of an abusive reset.
4. **An administrator cannot reset their own MFA.** Self-service already exists (ADR-008) and requires the factors; removing the check for operators would let a stolen operator session weaken its own account.

The reset deletes the secret and the recovery codes and clears the replay watermark. The user signs in with the password alone and may enroll again. It does not touch the password: a user who also lost the password uses the normal reset flow.

### Enforcement

- Operator routes carry `@PlatformAdminOnly()` (ADR-009) and are read from the database on every request, so removing the flag takes effect on the next call.
- The platform flag is **not** a role in any organization. An operator who is also a member acts there with the role they hold, like anyone else.
- Operator actions are written to the same append-only audit log as everything else (database trigger rejects updates and deletes).

## Consequences

- Supporting a tenant beyond these three actions needs a new, reviewed endpoint, not a looser existing one. That friction is deliberate.
- The operator cannot see why an organization is behaving oddly without asking its administrators. Accepted for now; a time-boxed, tenant-approved support access is a possible later feature, not a default.
- Promoting or demoting platform administrators has no endpoint yet. The flag is set by the seed script and by direct database access, which is acceptable for a demo and recorded as a known gap.
- A platform-wide audit-log viewer is out of scope for this milestone. Actions are recorded; reading them across tenants is a separate, equally sensitive capability and gets its own decision.
