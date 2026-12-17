# C4 Level 3: API Components

The API is a NestJS modular monolith (ADR-001). Each module owns its tables and exposes a narrow service interface.

```mermaid
flowchart LR
  subgraph platform[Platform layer]
    Config[ConfigModule<br/>env validated by Zod]
    Database[DatabaseModule<br/>PrismaService]
    Health[HealthModule]
    Logging[Structured logging<br/>pino]
  end

  subgraph identity[Identity & tenancy]
    Identity[IdentityModule<br/>register, login, refresh,<br/>sessions, password reset, MFA]
    Organizations[OrganizationsModule<br/>settings, members, invitations]
    Users[UsersModule<br/>profile, /me]
    Admin[PlatformAdminModule<br/>organization lifecycle]
  end

  subgraph domain[Financial domain]
    Products[ProductsModule<br/>configuration, versioning, lifecycle]
    Engine[FinancialEngineModule<br/>adapter over packages/financial-engine]
    Simulations[SimulationsModule<br/>scenarios, jobs, history, comparison]
    Portfolios[PortfoliosModule]
    Risk[RiskAnalysisModule]
    Reporting[ReportingModule]
  end

  subgraph crosscutting[Cross-cutting]
    Audit[AuditModule<br/>append-only audit log]
    Notifications[NotificationsModule]
  end

  Identity --> Users
  Organizations --> Identity
  Products --> Engine
  Simulations --> Engine
  Simulations --> Products
  Portfolios --> Products
  Risk --> Simulations
  Risk --> Portfolios
  Reporting --> Risk
  Identity -. domain events .-> Audit
  Organizations -. domain events .-> Audit
  Products -. domain events .-> Audit
  Simulations -. domain events .-> Notifications
```

## Request pipeline

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant G as Global guards<br/>(Throttler, AuthGuard)
  participant P as PermissionsGuard
  participant V as ZodValidationPipe
  participant H as Controller → Service
  participant DB as PostgreSQL

  C->>G: HTTP request + Bearer token
  G->>G: verify JWT signature/expiry
  G->>DB: load session + user + active membership
  G-->>C: 401 if session revoked / user disabled
  G->>P: request.auth = {userId, sessionId, organizationId, role}
  P-->>C: 403 if role lacks required permission
  P->>V: validate params/body/query against contract schema
  V-->>C: 400 problem+json on validation errors
  V->>H: typed DTO
  H->>DB: tenant-scoped queries (organizationId from auth context)
  H-->>C: JSON response
```

## Module status

| Module                                        | Milestone | Status      |
| --------------------------------------------- | --------- | ----------- |
| Config, Database, Health, Logging             | 1         | In progress |
| Identity, Users, Organizations, PlatformAdmin | 1         | In progress |
| Audit (foundation)                            | 1         | In progress |
| Products                                      | 2         | Planned     |
| FinancialEngine                               | 3         | Planned     |
| Simulations                                   | 4         | Planned     |
| Portfolios, RiskAnalysis, Reporting           | 5         | Planned     |
| Notifications                                 | 4–5       | Planned     |
