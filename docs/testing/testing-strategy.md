# Testing Strategy

Coverage targets follow **criticality**, not a global percentage.

| Area                                                  | Criticality | Required tests                                                                                                 |
| ----------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------- |
| Financial engine (payoffs, rounding, path generation) | Critical    | Unit tests with hand-verified reference scenarios; property-based tests for invariants; ≥ 95 % branch coverage |
| Authentication, sessions, MFA, RBAC, tenant isolation | Critical    | Integration tests against real PostgreSQL covering success, failure and abuse cases                            |
| Product lifecycle and versioning                      | High        | Unit tests on the state machine, integration tests on endpoints                                                |
| Simulation jobs                                       | High        | Integration tests with a real queue: idempotency, retries, failure paths                                       |
| UI components                                         | Medium      | Component tests for forms and permission-dependent rendering                                                   |
| Critical journeys                                     | High        | Playwright E2E (Milestone 6)                                                                                   |
| Throughput and latency                                | Medium      | k6 scenarios with documented baselines (Milestone 6)                                                           |

## Tooling

- **Vitest** for unit and integration tests in every workspace (SWC transform for Nest decorators).
- **Supertest** drives the real Nest application over HTTP in integration tests.
- **Real PostgreSQL, never mocks, for anything touching persistence.** Locally an ephemeral cluster is started with `embedded-postgres` (no Docker required). In CI it is a `postgres:18` service container. Each test file runs against a freshly migrated database.
- **Playwright** for E2E and **k6** for load (Milestone 6).

## Conventions

- Test names describe behavior: `it('revokes the session when a rotated refresh token is reused')`.
- Integration tests build state through the public API where practical, so they exercise the same paths as users.
- Tests are deterministic: fixed seeds for simulations, injected clocks for expiry logic.
