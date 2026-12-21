# @fpp/web

The Next.js application of the Financial Products Platform: sign-up, sign-in with two-step verification, password recovery, invitation acceptance and the signed-in area. It talks to [`@fpp/api`](../api) and shares its request and response schemas through [`@fpp/contracts`](../../packages/contracts).

All data is fictional.

## Run it

```bash
pnpm install
pnpm --filter @fpp/database db:start     # PostgreSQL on 5433 (leave it running)
pnpm --filter @fpp/api dev               # API on http://localhost:4000
pnpm --filter @fpp/web dev               # web on http://localhost:3000
```

Open <http://localhost:3000>. With `MAIL_TRANSPORT=log` (the default in `apps/api/.env.example`) the API prints the invitation and password-reset emails, with their links, to its own log.

| Variable     | Default                 | Meaning                                                  |
| ------------ | ----------------------- | -------------------------------------------------------- |
| `API_ORIGIN` | `http://localhost:4000` | Where the web server forwards `/v1/*` (server side only) |

## How it reaches the API

The browser only ever talks to the web origin. `next.config.ts` forwards `/v1/*` to the API **at the same path**, so the refresh cookie (`Path=/v1/auth`, `HttpOnly`, `SameSite=Strict`) is first-party and the API keeps CORS closed. The access token lives in memory only and is restored from that cookie on load. The reasoning, and what was rejected, is in [ADR-011](../../docs/adr/011-web-application-architecture.md).

## Layout

```
src/
├── app/                    routes (App Router)
│   ├── (auth)/             public screens: login, register, forgot/reset password, invitations/accept
│   └── app/                the signed-in area: home, sessions, security (behind AppGate and AppShell)
├── components/
│   ├── ui/                 Button, Input, TextField, Card, Alert, TextLink (shadcn/ui style)
│   ├── auth/               the public screens' forms
│   └── app/                AppGate, AppShell, organization switcher, sessions, MFA, password, recovery codes
└── lib/
    ├── api/                ApiError, the client (token + single-flight refresh), endpoint calls
    ├── auth/               AuthProvider (session, sign-out, organization switch) and the post-sign-in redirect
    ├── forms.ts            plain-language errors, server field errors, safe `next` redirect
    ├── navigation.ts       the menu, filtered by permission and platform role
    └── csp.ts              the Content-Security-Policy (applied by src/proxy.ts)
test/                       fixtures (routed fake network) and a provider-aware render helper
```

## Commands

| Command          | What it does                                           |
| ---------------- | ------------------------------------------------------ |
| `pnpm test`      | Vitest + Testing Library, in jsdom                     |
| `pnpm typecheck` | `next typegen` then `tsc`, so typed routes are checked |
| `pnpm lint`      | ESLint, type-aware, with the React hooks rules         |
| `pnpm build`     | Production build                                       |

## Adding a signed-in page

1. Create the page under `src/app/app/<name>/page.tsx`.
2. Add its entry to `NAV_ITEMS` (with a `permission` if it needs one). A test fails if a page has no entry or an entry has no page.
3. If it lists tenant data, key its queries by the data, not by organization alone: switching organization discards the cache, but the screen should still never show another organization's rows.

## Adding a screen

1. Validate with the schema from `@fpp/contracts`, through React Hook Form's Zod resolver.
2. Call the API through `useAuth().api`, and turn failures into text with `applyApiError` / `describeError`.
3. Branch on `ApiError.slug`, never on message text.
4. Test it against `routedApi` from `test/fixtures.ts`, and break the rule it enforces on purpose to confirm a test fails.
