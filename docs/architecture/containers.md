# C4 Level 2: Containers

```mermaid
C4Container
  title Containers: Financial Products Platform

  Person(user, "Platform user", "Any role")

  System_Boundary(fpp, "Financial Products Platform") {
    Container(web, "Web Application", "Next.js 16, React 19, TanStack Query", "UI for every role; calls the API through a same-origin /v1 rewrite (ADR-011)")
    Container(api, "API", "NestJS 11 modular monolith", "REST /v1, authentication, RBAC, tenancy, business rules, OpenAPI")
    Container(worker, "Simulation Worker", "Node.js, BullMQ consumer", "Runs Monte Carlo simulations and generates reports")
    ContainerDb(db, "Database", "PostgreSQL 18", "Tenants, identity, products and versions, simulations, portfolios, audit")
    ContainerDb(redis, "Queue & Cache", "Redis 7", "BullMQ queues, rate-limit counters, cache")
    Container(engine, "Financial Engine", "TypeScript library (decimal.js)", "Pure, deterministic pricing/payoff/simulation logic, embedded in API and worker")
  }

  System_Ext(s3, "Amazon S3", "Report files")
  System_Ext(email, "Email provider", "SES / SMTP")

  Rel(user, web, "Uses", "HTTPS")
  Rel(web, api, "Calls", "HTTPS/JSON, Bearer JWT")
  Rel(api, db, "Reads/writes", "SQL via Prisma")
  Rel(api, redis, "Enqueues jobs, rate limits")
  Rel(worker, redis, "Consumes jobs")
  Rel(worker, db, "Reads inputs, writes results")
  Rel(api, engine, "Validates and previews products", "in-process")
  Rel(worker, engine, "Runs simulations", "in-process")
  Rel(worker, s3, "Uploads reports")
  Rel(api, email, "Sends transactional email")
```

| Container         | Workspace                    | Deploys as                                 | Status      |
| ----------------- | ---------------------------- | ------------------------------------------ | ----------- |
| Web Application   | `apps/web`                   | ECS Fargate service (Next.js standalone)   | Milestone 1 |
| API               | `apps/api`                   | ECS Fargate service                        | Milestone 1 |
| Simulation Worker | `apps/simulation-worker`     | ECS Fargate service, scaled on queue depth | Milestone 4 |
| Financial Engine  | `packages/financial-engine`  | Library                                    | Milestone 3 |
| Database          | `packages/database` (schema) | Amazon RDS PostgreSQL                      | Milestone 1 |
| Queue & Cache     | —                            | Amazon ElastiCache Redis                   | Milestone 4 |
