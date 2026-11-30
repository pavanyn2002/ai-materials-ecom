# ADR-0002: Contracts pipeline and contract testing

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-02) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` §5.4, R0-02; ADR-0001 (S2, S7, S8) |

## Context

PRD rule 4 requires OpenAPI-first contracts with generated clients and contract tests. The plan (§5.4) named a Prism mock server for contract tests. Two failure modes matter: a service changes a route but the committed contract and clients are not updated (consumers compile against a lie), and the generated client and the real handlers disagree at runtime.

## Decision

**Pipeline**

1. Each service builds its Fastify app with Zod route schemas and exports the OpenAPI document with an `openapi:export` script into `packages/contracts/openapi/<service>.json`.
2. `packages/contracts/scripts/generate-clients.ts` turns every document into `src/clients/<service>/schema.ts` (openapi-typescript) and `index.ts` (a `create<Service>Client` factory over openapi-fetch). Clients with no document are deleted.
3. `pnpm contracts:generate` runs both steps. `pnpm contracts:check` runs them and fails if git sees any change or new file under `openapi/` or `src/clients/`. Generated files are committed.
4. Consumers import `@platform/contracts/clients/<service>`; the client adds the bearer token and `x-request-id` header.

**Contract tests are provider tests run in-process.** Each service has a test that calls its own routes through the generated client, with `injectFetch(app)` from `@platform/testing` dispatching requests into `app.inject`. Real validation and response serialisation run, so a handler that drifts from its schema returns 500 and the test fails.

**Events** are Zod schemas in `@platform/contracts/src/events`, declared with `defineEvent(type, data)`: a fixed envelope (`id` with `evt_` prefix, `type`, `occurredAt`, `producer`, optional `requestId`) and strict `data`, so new fields need a new version. `parseEvent` validates any message against the registry and never throws.

## Verification at adoption

- Clean tree: `pnpm contracts:check` → up to date.
- Route renamed without regenerating: `contracts:check` fails and lists `openapi/identity.json` and `clients/identity/schema.ts`.
- Handler returning a body outside its schema: the identity contract test fails with 500.

## Alternatives considered

| Option | Why not now |
|---|---|
| Prism mock server (plan §5.4) | Validates requests against the document but never runs our handlers, so it cannot catch handler drift. Adds a heavy dependency tree. Worth adding later as a **consumer** mock for app tests that must run without services (R0-09 / R1) |
| Pact-style consumer-driven contracts | Broker and versioning overhead for a monorepo where producer and consumers change in one pull request |
| Hand-written clients | Drift by construction |

## Consequences

- One Zod source per route gives runtime validation, the OpenAPI document and typed clients.
- Changing a route forces a regenerated, reviewed contract diff in the same pull request.
- openapi-typescript 7 declares a TypeScript 5 peer; it works with our TypeScript 6 (verified). Revisit if generation output changes after a TypeScript upgrade.
- The Zod compiler and Swagger registration currently live in `services/identity/src/app.ts`; R0-03 moves them into the `@platform/http` app factory.
