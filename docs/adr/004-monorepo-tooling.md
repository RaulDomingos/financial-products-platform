# ADR-004: pnpm + Turborepo monorepo with a pinned toolchain

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The product has three deployables (web, api, simulation-worker) and shared libraries (engine, contracts, database, config). Changes often span them, for example a new product type touches the engine, contracts, API and UI.

## Decision

- **One repository per product**, with a monorepo inside it: **pnpm workspaces** for dependency isolation (strict `node_modules`, no phantom dependencies) and **Turborepo** for task orchestration and caching.
- Shared libraries compile to **CommonJS** with `tsc` so NestJS (CJS) and Next.js (bundler) consume the same build output.
- The toolchain is **pinned to exact versions** for reproducible builds. Upgrades happen in dedicated `chore(deps)` commits.

### Toolchain versions (December 2026)

| Tool       | Version | Note                                                                  |
| ---------- | ------- | --------------------------------------------------------------------- |
| Node.js    | 22 LTS  |                                                                       |
| pnpm       | 12      |                                                                       |
| TypeScript | 5.9     | TS 7 (native) is available, but `typescript-eslint` supports TS < 6.1 |
| NestJS     | 11      | NestJS 12 is available, but `nestjs-zod` supports Nest ≤ 11           |
| Prisma     | 7.10    | Prisma 8 is a release candidate                                       |
| Next.js    | 16      |                                                                       |

## Consequences

- One `pnpm install`, one CI pipeline, and atomic cross-package changes.
- Upgrading to TS 7 or Nest 12 is tracked as explicit future work rather than done ad hoc.

## Trade-offs accepted

- Pinning to the newest major release where the ecosystem has caught up, rather than the absolute newest, gives up some new features in exchange for a toolchain where every piece is supported.
