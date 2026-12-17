# ADR-001: Modular monolith with independent simulation workers

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The platform covers eleven business capabilities (identity, organizations, products, calculation engine, simulations, portfolios, risk, reporting, audit, notifications, users). One engineer builds it, and it must be cheap to run as a public demo, yet it needs to show production-grade boundaries.

Simulations are the one workload with a different runtime profile. They are CPU-bound, can run for seconds to minutes (Monte Carlo paths), and must not degrade API latency.

## Options considered

| Option                                | Pros                                                                                                      | Cons                                                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Microservices per capability**      | Independent deploys and scaling                                                                           | Distributed transactions, network failure modes, 10+ deployables for one developer, and no real scaling need to justify it |
| **Classic layered monolith**          | Simplest to start                                                                                         | Boundaries erode quickly; "everything imports everything"                                                                  |
| **Modular monolith + worker process** | One deployable API with enforced module boundaries; the CPU-heavy workload is isolated in its own process | Requires discipline (public module APIs only) and a queue between API and worker                                           |

## Decision

Build a **modular monolith** in NestJS (`apps/api`) where each bounded context is a Nest module that exposes a small public service API and owns its tables. CPU-bound simulations run in a separate **`apps/simulation-worker`** process that consumes jobs from a queue (see ADR-003).

The **financial calculation engine** is a pure TypeScript package (`packages/financial-engine`). It has no NestJS, Prisma or I/O dependencies, so the API (quick validations, previews) and the worker (full simulations) can both use it, and it can be unit-tested in isolation.

```
apps/web ──HTTP──▶ apps/api (modular monolith) ──jobs──▶ apps/simulation-worker
                        │                                        │
                        └────────── PostgreSQL ◀─────────────────┘
                both import ▶ packages/financial-engine (pure, deterministic)
```

### Module rules

1. A module may call another module only through that module's exported service, never its repository or its tables.
2. Cross-module side effects (audit, notifications) go through domain events, so producers never depend on consumers.
3. The engine package never imports from `apps/*`.

## Consequences

- One API deployable and one worker deployable, which keeps the AWS footprint small (two ECS services).
- If a module ever needs to be extracted, its boundary already exists.
- The worker scales horizontally on queue depth, independently of API traffic.

## Trade-offs accepted

- Module boundaries are enforced by convention and code review, not by the network. Lint rules for import boundaries can be added if drift appears.
- API and worker share one database. This is accepted because they deploy together and the worker only writes to simulation-owned tables.
