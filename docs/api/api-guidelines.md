# API Guidelines

## Conventions

- **Base path:** `/v1`. Breaking changes require `/v2`; additive changes do not.
- **Resources** are plural nouns (`/organization/members`, `/products/{productId}/versions`); actions that are not CRUD use a sub-resource verb (`POST /products/{id}/versions/{v}/submit`).
- **JSON** bodies use camelCase. Timestamps are ISO-8601 UTC strings. Decimal values are **strings** (`"1250.375000"`), never JSON numbers, so they keep full precision.
- **IDs** are UUIDv7 strings.
- **Tenant scope** comes from the authenticated session's active organization, never from the URL or body (ADR-005). Platform-wide endpoints live under `/v1/admin/*`.

- **Authorization** is declared per route (ADR-009). A caller whose role in the active organization lacks the permission gets `403 forbidden`; one with no active organization gets `403 no-active-organization`. Resources outside the tenant are `404`, never `403`.

## Status codes

| Code            | Use                                                                               |
| --------------- | --------------------------------------------------------------------------------- |
| 200 / 201 / 204 | Success / created / no content                                                    |
| 202             | Accepted for asynchronous processing (simulations, reports, password reset email) |
| 400             | Request failed contract validation                                                |
| 401             | Missing, invalid or expired credentials                                           |
| 403             | Authenticated but lacking the required permission                                 |
| 404             | Not found **or belongs to another tenant**                                        |
| 409             | Conflict with current state (duplicate email, invalid lifecycle transition)       |
| 422             | Valid shape but violates a business rule                                          |
| 429             | Rate limited                                                                      |

## Errors: RFC 9457 Problem Details

```json
{
  "type": "https://errors.fpp.dev/validation-failed",
  "title": "Validation failed",
  "status": 400,
  "detail": "The request body did not match the expected schema.",
  "instance": "/v1/auth/register",
  "errors": [{ "path": "password", "message": "Must be at least 12 characters" }],
  "requestId": "0193f0a1-..."
}
```

Responses use `Content-Type: application/problem+json`. Errors never include stack traces, SQL or internal identifiers.

## Pagination

Cursor-based for unbounded collections: `?limit=25&cursor=<opaque>`, responding with `{ "data": [...], "nextCursor": "..." | null }`. Small bounded collections (members, sessions) return plain arrays.

## Documentation

OpenAPI 3.1 is generated from the Zod contracts (ADR-007) and served at `/docs` (Swagger UI) and `/docs/openapi.json`.

The current document is committed at [`openapi.json`](./openapi.json), so the API can be read in the repository without running it. A test fails when the committed copy drifts from the code, and another fails when a route is undocumented, lacks a summary or tag, or has the wrong security marking. Regenerate after an intentional change with `UPDATE_OPENAPI=1` (see the testing strategy).
