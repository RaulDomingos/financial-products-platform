# Entity Relationship Diagram

> Milestone 1 scope: identity, tenancy and audit. Product, simulation and portfolio entities are added in later milestones.

```mermaid
erDiagram
  users ||--o{ memberships : "belongs to"
  organizations ||--o{ memberships : "has"
  users ||--o{ sessions : "signs in with"
  organizations |o--o{ sessions : "active in"
  sessions ||--o{ refresh_tokens : "rotates"
  users ||--o{ password_reset_tokens : "requests"
  users ||--o{ mfa_recovery_codes : "holds"
  organizations ||--o{ invitations : "issues"
  users ||--o{ invitations : "invites"
  users |o--o{ invitations : "accepts"
  organizations |o--o{ audit_logs : "scopes"
  users |o--o{ audit_logs : "performs"

  users {
    uuid id PK "uuidv7()"
    varchar email UK "lower-case CHECK"
    text password_hash "Argon2id"
    varchar display_name
    boolean is_platform_admin
    enum status "ACTIVE | DISABLED"
    text mfa_secret_encrypted "AES-256-GCM"
    text mfa_pending_secret_encrypted
    timestamptz mfa_enabled_at
    bigint mfa_last_used_step "anti-replay"
    int failed_login_attempts
    timestamptz locked_until
    timestamptz password_changed_at
  }
  organizations {
    uuid id PK
    varchar name
    varchar slug UK
    enum status "ACTIVE | SUSPENDED"
    jsonb settings "baseCurrency, timezone"
  }
  memberships {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    enum role "ORG_ADMIN | PRODUCT_MANAGER | FINANCIAL_ANALYST | PORTFOLIO_MANAGER | VIEWER"
  }
  sessions {
    uuid id PK
    uuid user_id FK
    uuid active_organization_id FK
    varchar user_agent
    varchar ip_address
    timestamptz last_used_at
    timestamptz expires_at "absolute lifetime"
    timestamptz revoked_at
    varchar revoked_reason
  }
  refresh_tokens {
    uuid id PK
    uuid session_id FK
    char token_hash UK "SHA-256"
    timestamptz expires_at
    timestamptz used_at "set on rotation"
  }
  password_reset_tokens {
    uuid id PK
    uuid user_id FK
    char token_hash UK "SHA-256"
    timestamptz expires_at
    timestamptz used_at
  }
  mfa_recovery_codes {
    uuid id PK
    uuid user_id FK
    char code_hash UK "SHA-256 of the normalized code"
    timestamptz used_at "claimed atomically, single use"
  }
  invitations {
    uuid id PK
    uuid organization_id FK
    varchar email "partial UK with org while pending"
    enum role
    char token_hash UK "SHA-256"
    uuid invited_by_id FK
    timestamptz expires_at
    timestamptz accepted_at
    uuid accepted_by_id FK
    timestamptz revoked_at
  }
  audit_logs {
    uuid id PK "time-ordered, used as cursor"
    uuid organization_id FK "nullable"
    uuid actor_user_id FK "nullable"
    varchar action "context.entity.verb"
    varchar target_type
    varchar target_id
    jsonb metadata
    varchar ip_address
    varchar request_id
  }
```
