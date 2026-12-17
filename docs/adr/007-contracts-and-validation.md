# ADR-007: Zod schemas as the single source of API contracts

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The original plan lists separate `contracts` and `validation` packages. The web and the API must agree on request and response shapes, validation must happen at the API boundary, and the OpenAPI docs must not drift from the code.

## Decision

Merge them into **`packages/contracts`**: Zod 4 schemas are at once the TypeScript types (`z.infer`), the runtime validators, and the OpenAPI source.

- **API:** `nestjs-zod` turns schemas into DTO classes, validates every request, and feeds `@nestjs/swagger`.
- **Web:** React Hook Form uses the same schemas through `zodResolver`, so client-side validation matches the server exactly.
- **Roles and permissions** live in contracts too, so the UI can hide actions the API would reject. The API remains the authority.

Business rules (for example "a product version can only be edited while in `DRAFT`") are **not** contracts. They live in the API's domain layer or in the financial engine. Contracts only describe shape and format.

## Consequences

- No hand-written DTO duplicates and no "frontend says valid, backend says invalid" drift.
- `packages/shared` from the original plan is not created until a real need appears (avoiding a "utils" junk drawer).

## Trade-offs accepted

- The web bundle ships Zod schemas (small, tree-shaken).
