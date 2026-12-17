# Roadmap

Six two-week milestones. A milestone is **done** only when every acceptance criterion is verified by an automated test or a documented manual check, and `PROJECT_STATUS.md` is updated.

## Milestone 1: Foundation, authentication and multi-tenancy (weeks 1–2)

**Objective:** a secure, multi-tenant skeleton that every later feature plugs into.

| #    | Acceptance criterion                                                                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1.1  | Monorepo builds, lints, type-checks and tests with one command each                                                            |
| 1.2  | Architecture documented: C4 views and ADRs 001–007                                                                             |
| 1.3  | Database schema for identity and tenancy, with migrations and a seed of fictional organizations                                |
| 1.4  | Self-service registration creates a user, an organization and an `ORG_ADMIN` membership atomically                             |
| 1.5  | Login returns a 15-minute access token and sets a rotating refresh cookie; reusing a rotated refresh token revokes the session |
| 1.6  | Users can list and revoke their sessions; logout revokes the current one                                                       |
| 1.7  | Password recovery with single-use, expiring tokens; reset revokes all sessions                                                 |
| 1.8  | TOTP MFA: enroll, verify at login, disable                                                                                     |
| 1.9  | Org admins invite users by email with a role; invitees accept and join                                                         |
| 1.10 | Role-based permissions enforced per endpoint; role changes apply immediately                                                   |
| 1.11 | Cross-tenant access returns 404, proven by integration tests                                                                   |
| 1.12 | Sensitive operations are written to an append-only audit log                                                                   |
| 1.13 | OpenAPI documentation served at `/docs`                                                                                        |
| 1.14 | Web app: sign up, sign in (with MFA), invitation acceptance, members and sessions pages                                        |
| 1.15 | CI runs format, lint, typecheck, unit and integration tests (real PostgreSQL) on every PR                                      |

## Milestone 2: Organization and product management (weeks 3–4)

- Organization settings (base currency, rounding policy, default day-count).
- Products module: create and configure Autocallable, Memory Autocall, Snowball, Digital Plus and Range Accrual (fictional term sheets).
- Product versioning: immutable published versions, editable drafts, a diff between versions.
- Lifecycle state machine: `DRAFT → IN_REVIEW → APPROVED → ACTIVE → MATURED | CANCELLED`, with role-gated transitions.
- Configuration history in the audit log.

## Milestone 3: Financial calculation engine (weeks 5–6)

- `packages/financial-engine`: a pure TypeScript library with `decimal.js` and explicit rounding rules.
- One strategy per product type behind a common `ProductPayoff` interface.
- Seeded PRNG plus geometric Brownian motion path generator, so simulations are reproducible.
- Parameter validation with typed domain errors.
- Reference scenarios with hand-verified expected payoffs as unit tests.
- An `engineVersion` stamped on every calculation for reproducibility.

## Milestone 4: Simulation engine and asynchronous processing (weeks 7–8)

- `apps/simulation-worker` consuming BullMQ; a transactional outbox between API and queue.
- Scenario presets (positive, neutral, negative, high volatility) and custom scenarios.
- Simulation history, comparison and progress events; notifications on completion and failure.
- Charts of payoff distribution, autocall probability by observation date, and capital-at-risk.

## Milestone 5: Portfolios, risk analysis and reporting (weeks 9–10)

- Portfolios with product allocations, status and date filters.
- Exposure by underlying, product type and maturity bucket; documented risk indicators (expected payoff, probability of capital loss, VaR/ES from simulated distributions).
- PDF and XLSX reports generated asynchronously and stored in S3, with report history.

## Milestone 6: Quality, security, observability and deployment (weeks 11–12)

- Playwright E2E for critical journeys and k6 load tests with documented results.
- OpenTelemetry traces and metrics, Grafana dashboards, alerting.
- OWASP Top 10 review, dependency scanning, PostgreSQL RLS hardening.
- Terraform for AWS (ECS Fargate, RDS, ElastiCache, S3, CloudFront), deployed from GitHub Actions.
- Public demo environment with demo credentials, screenshots and a walkthrough video.
