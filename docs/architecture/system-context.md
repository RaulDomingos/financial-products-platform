# C4 Level 1: System Context

The Financial Products Platform is a multi-tenant B2B SaaS. Financial institutions (organizations) use it to design structured products, simulate them under market scenarios, group them into portfolios, and produce reports.

```mermaid
C4Context
  title System Context: Financial Products Platform

  Person(platformAdmin, "Platform Administrator", "Operates the SaaS: onboards and suspends organizations")
  Person(orgAdmin, "Organization Administrator", "Manages members, roles and organization settings")
  Person(productManager, "Product Manager", "Designs, versions and approves structured products")
  Person(analyst, "Financial Analyst", "Runs simulations and analyzes scenarios")
  Person(portfolioManager, "Portfolio Manager", "Builds portfolios and monitors exposure")
  Person(viewer, "Read-only User", "Consults products, results and reports")

  System(fpp, "Financial Products Platform", "Configure, simulate, manage and monitor structured financial products")

  System_Ext(email, "Email Provider", "Invitations, password recovery, notifications (Amazon SES / SMTP)")
  System_Ext(storage, "Object Storage", "Generated PDF/XLSX reports (Amazon S3)")

  Rel(platformAdmin, fpp, "Administers")
  Rel(orgAdmin, fpp, "Manages organization")
  Rel(productManager, fpp, "Configures products")
  Rel(analyst, fpp, "Runs simulations")
  Rel(portfolioManager, fpp, "Manages portfolios")
  Rel(viewer, fpp, "Reads")
  Rel(fpp, email, "Sends emails", "SMTP / SES API")
  Rel(fpp, storage, "Stores reports", "S3 API")
```

## Scope boundaries

- **No real market data feed.** Market scenarios are generated from documented fictional parameters (spot, volatility, drift, correlation).
- **No order execution or trading.** The platform models and simulates products; it does not trade them.
- **No investment advice.** Risk metrics are illustrative and their assumptions are documented.
