# ADR-003: Asynchronous processing with BullMQ on Redis

- **Status:** Accepted (implementation in Milestone 4)
- **Date:** 2026-12-17

## Context

Simulations (thousands of Monte Carlo paths per scenario), PDF/XLSX report generation and notification fan-out must not block HTTP requests. Jobs need retries, progress reporting, and visibility into failures.

## Options considered

| Option                                       | Fit                                                                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **BullMQ (Redis)**                           | Native TypeScript, retries with backoff, progress events, rate limiting, mature dashboards; Redis is also useful for caching and rate limiting |
| **RabbitMQ**                                 | Strong routing semantics, but more infrastructure, and the workflow-automation project (Project 02) is the better place to showcase it         |
| **PostgreSQL queue (pg-boss / SKIP LOCKED)** | No extra infrastructure, but weaker observability tooling and it competes with OLTP load                                                       |
| **AWS SQS**                                  | Managed, but couples local development to AWS and lacks progress events                                                                        |

## Decision

Use **BullMQ on Redis** with dedicated queues: `simulations`, `reports`, `notifications`.

- The API writes the `Simulation` row (status `QUEUED`) **in the same transaction** as an outbox record. A relay publishes it to BullMQ. This prevents "row saved, job lost" and "job queued, row rolled back".
- Jobs carry only identifiers. Workers load the inputs from the database, so a retry reproduces the same calculation.
- Jobs must be idempotent: a worker that finds a simulation already `COMPLETED` acknowledges and exits.

## Consequences

- Redis becomes required infrastructure (ElastiCache in AWS, a container locally).
- Simulation status is a persisted state machine (`QUEUED → RUNNING → COMPLETED | FAILED`), not inferred from the queue.

## Trade-offs accepted

- The outbox relay adds a polling loop. Its latency (~hundreds of ms) is acceptable for simulations.
