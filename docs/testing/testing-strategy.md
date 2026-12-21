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
- **Vitest with Testing Library (jsdom)** for the web app. Components run against a routed fake network (`test/fixtures.ts`): a table of "METHOD /path" routes in which an unlisted request fails the test, so no call goes unnoticed. This tests the screens and the client, not the real server; the proxy and the cookie were exercised by hand against the running API (see Project Status).
- **Playwright** for E2E and **k6** for load (Milestone 6).

## Conventions

- Test names describe behavior: `it('revokes the session when a rotated refresh token is reused')`.
- Integration tests build state through the public API where practical, so they exercise the same paths as users.
- Tests are deterministic: fixed seeds for simulations, injected clocks for expiry logic.
- Races are forced, not hoped for: a test that claims two simultaneous requests produce one winner holds both at a barrier so they genuinely overlap, and is checked by removing the guard it protects.
- **Mutation checking** is done by hand for security rules: break the line that enforces a rule on purpose and confirm a test fails. A rule whose removal fails nothing is not tested. Each security PR reports how many breaks were tried and caught.

## Cross-cutting suites that grow with the product

Web: `navigation.test.ts` compares the menu with the pages on disk. Every page under `src/app/app` must have a menu entry and every entry must point at a page, so a screen cannot be reachable only by typing its address (this was missed once: two pages shipped without their entries and only a real browser run showed it).

Two suites are driven by the list of registered routes, so a new module joins them or fails the build:

| Suite                    | What it enforces                                                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorization-coverage` | Every route is public or declares a policy; `/v1/admin` is platform-admin only (ADR-009, ADR-010)                                                                                  |
| `tenant-isolation`       | Every route with a tenant permission has an attack case: foreign ids answer like unknown ids, supplied organization ids are ignored, and the victim's data is unchanged afterwards |

The OpenAPI document is checked against the same route list (`openapi` suite) and a committed snapshot at `docs/api/openapi.json` fails on drift. After an intentional API change regenerate it with `UPDATE_OPENAPI=1`.
