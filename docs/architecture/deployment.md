# Deployment Architecture

> **Status:** target design. Infrastructure as code (Terraform) arrives in Milestone 6.

```mermaid
flowchart TB
  user((User)) -->|HTTPS| cf[CloudFront]
  cf --> alb[Application Load Balancer]

  subgraph vpc[VPC]
    subgraph public[Public subnets]
      alb
      nat[NAT Gateway]
    end
    subgraph private[Private subnets]
      web[ECS Fargate<br/>web]
      api[ECS Fargate<br/>api]
      worker[ECS Fargate<br/>simulation-worker]
      rds[(RDS PostgreSQL 18<br/>Multi-AZ optional)]
      redis[(ElastiCache Redis)]
    end
  end

  alb -->|/*| web
  alb -->|/api/*| api
  api --> rds
  api --> redis
  worker --> redis
  worker --> rds
  worker --> s3[(S3 reports bucket)]
  api --> ses[Amazon SES]
  api & worker & web --> cw[CloudWatch Logs & Metrics<br/>+ OpenTelemetry collector]
  secrets[Secrets Manager] -.-> api & worker
```

## Environments

| Environment | Purpose                                                            | Trigger           |
| ----------- | ------------------------------------------------------------------ | ----------------- |
| `local`     | Development: Docker Compose, or embedded PostgreSQL without Docker | Developer machine |
| `ci`        | Ephemeral PostgreSQL service container per pipeline run            | Every push / PR   |
| `staging`   | Public demo with seeded fictional data                             | Merge to `main`   |

## Cost guardrails for the public demo

- Fargate tasks with minimum sizes (0.25 vCPU / 0.5 GB), a single-AZ RDS `db.t4g.micro`, and an ElastiCache `cache.t4g.micro`.
- The worker scales to zero when the queue is empty (target-tracking on queue depth).
