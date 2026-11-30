# Implementation

How the code is organised and why. Read [architecture.md](architecture.md) first for the
running system; this page is about the source tree and the rules that hold it together.

## The monorepo

One pnpm workspace (`pnpm-workspace.yaml`) holds every app, service and library. Turborepo
(`turbo.json`) runs `typecheck`, `test` and `build` across it with caching. Node 22 or later and
pnpm 9 are required (`package.json` `engines` and `packageManager`). Everything is TypeScript.

| Folder | Package names | What lives there |
|---|---|---|
| `apps/` | `@app/*` | The four web apps: `web`, `seller`, `ops` (Next.js) and `cms` (Payload on Next.js) |
| `services/` | `@svc/*` | The six deployable services: `identity`, `core-api`, `payments`, `comms`, `search`, `workers` |
| `packages/` | `@platform/*`, `@brand/*` | Libraries shared by apps and services |
| `config-packages/` | | Configuration packages a deployment applies (see [configuration.md](configuration.md)) |
| `rule-packs/` | | Country rule packs (`IN`) |
| `infra/` | | Terraform, Athena queries, the local IdP and queue config, infrastructure runbooks |
| `scripts/` | | Workspace scripts: database reset, contracts, smoke, load, gate, rehearsals |
| `docs/` | | ADRs, design notes, runbooks, security, this guide |

### The shared packages

| Package | What it gives you |
|---|---|
| `@platform/kernel` | `Money` (integer paise), prefixed ids, `Result`, `AppError` and the error envelope, `stateMachine`, `Clock`, PII masking, platform mode, the edition (`edition.ts`). Browser-safe, except the server-only logger at `@platform/kernel/logger` |
| `@platform/http` | `createApp`: a Fastify 5 app with Zod validation and serialisation, OpenAPI export, request ids, the error envelope, rate limits, idempotency headers and `GET /v1/health` |
| `@platform/authz` | Principals, the permission registry (`src/permissions.ts`), the deny-by-default Fastify plugin and `remoteAuthenticator` for services other than Identity |
| `@platform/db-kit` | Drizzle setup, per-service schema and role provisioning, the migration runner, `writeAudit`, `idempotent`, field sealing (AES-256-GCM) |
| `@platform/outbox` | The transactional outbox, its relay, the idempotent consumer, SQS transports and the background loop helper |
| `@platform/contracts` | Zod schemas, the generated OpenAPI documents and typed clients, the event registry, locales, cities, GST states, the i18n manifests |
| `@platform/templating` | Restricted Handlebars rendering and JSON Schema validation of template variables (browser-safe, so Ops can preview) |
| `@platform/ai` | The AI gateway: providers, prompts with output schemas, redaction, quotas, the call log, image embeddings |
| `@platform/analytics` | The analytics event envelope and emitter; KPI definitions |
| `@platform/attribution` | First and last campaign touch, with no personal data |
| `@platform/telemetry` | OpenTelemetry tracing and Sentry error reporting for services |
| `@platform/testing` | Testcontainers helpers (Postgres, OpenSearch), factories, a fake clock, mock providers |
| `@brand/config` | The brand: names, legal entity, senders, domains and theme seeds, validated; settings and staff roles |
| `@brand/tokens` | Design tokens generated from the brand's seeds (`pnpm tokens:build`) |
| `@brand/ui` | The shared component library with designed states, the message layer (`@brand/ui/i18n`), PWA helpers; Storybook |
| `@brand/site-ui` | The site's components on React Aria and Tailwind CSS 4, styled only through token roles |

## Module boundaries

Who may import whom is enforced by `eslint-plugin-boundaries` in `eslint.config.js`, so
`pnpm lint` fails on a wrong import. The rules:

- Apps import only `@brand/*` and the browser-safe `@platform/contracts`, `@platform/kernel`,
  `@platform/analytics`, `@platform/templating`, `@platform/attribution`. An app never imports a
  service; it calls it over HTTP through the generated client.
- Services import `@brand/config` and every `@platform/*` package. A service never imports
  another service.
- `@platform/*` packages never import `@brand/*`.
- Inside core-api, a module may import another module only through that module's `index.ts`.
- Every workspace file must belong to a known element, so a new package must be classified in
  `eslint.config.js` in the same change.

The full table and its reasons are in [ADR-0001](../../adr/0001-stack.md). An exception needs an
ADR.

```mermaid
flowchart LR
  apps["apps/*"] --> brand["@brand/config, @brand/tokens,<br/>@brand/ui, @brand/site-ui"]
  apps --> shared["@platform shared<br/>(contracts, kernel, analytics,<br/>templating, attribution)"]
  services["services/*<br/>core-api modules"] --> brandcfg["@brand/config"]
  services --> shared
  services --> server["@platform server<br/>(db-kit, outbox, authz, http,<br/>telemetry, ai, testing)"]
  server --> shared
  brand --> shared
```

## The shape of a service

Every service has the same layout, so one is enough to learn (take `services/identity`):

| Path | What |
|---|---|
| `src/config.ts` | Environment variables, parsed and validated with Zod at start-up |
| `src/app.ts` | `buildApp(deps)`: the Fastify app from `createApp`, with every dependency passed in (clock, database, clients, providers), so tests build it with fakes |
| `src/server.ts` | Production wiring: reads config, connects the database, starts telemetry, builds the app, starts the background loops |
| `src/db/schema.ts` | The Drizzle schema, including the shared `auditLog`, `outboxEvents` and `consumedEvents` tables |
| `migrations/` | SQL migrations generated by drizzle-kit |
| `src/migrate.ts` | Runs the migrations (`pnpm db:migrate`) |
| `scripts/export-openapi.ts` | Writes the service's OpenAPI document (`openapi:export`) |
| `test/` | Vitest suites; `test/contract.test.ts` calls the routes through the generated client |

Rules every route follows (see `CONTRIBUTING.md` for the full list):

- **Auth is declared.** Each route sets `config.auth` to `{ public: true }`, `{ authenticated: true }`
  or `{ permission: '<name>' }`, plus `orgScoped: true` when it acts on the `:orgId`
  organisation. A route without it stops the service from booting. `pnpm authz:coverage` checks
  every route and holds public routes to `packages/contracts/public-operations.json`.
- **Errors are values.** Expected failures throw `AppError` with a stable code; anything else
  becomes `INTERNAL` without leaking details. Errors are scrubbed of personal data at every sink
  ([ADR-0023](../../adr/0023-safe-errors-idempotency-and-the-inbox.md)).
- **Time is injected.** Domain code takes a `Clock`; it never calls `new Date()`.
- **State changes are explicit.** Each aggregate has a `stateMachine`.
- **Retries are safe.** Routes that create bookings, payments and similar records accept an
  `Idempotency-Key`; the key, the record and the stored response commit in one transaction.

## core-api: a modular monolith

Most of the product's domain lives in one deployable, `services/core-api`, split into modules
under `src/modules/`. This product runs 33 of them:

- **Materials (9):** ads, boards, commerce, listings, logistics, pos, rentals, rooms, sellerapi.
- **Shared (20):** ai, automations, breaches, cities, crm, customise, gst, languages, media,
  network, pricing, privacy, providers, reviews, scheduling, settings, statement, support,
  takedowns, templates.
- **Shared, with features per product (4):** aftersales, catalogue, financing, growth. Only this
  product's features are on.

`src/modules/payments-client` is the shared client of the payments service. The folders of the
other product's modules (costing, design, enquiries, feedback, labour, permits, plant, projects,
scorecards, toolkit) keep only their table definitions, so every table stays in the schema
([editions.md](../../design/editions.md) E3). The tables this product uses and leaves empty are
listed in [materials-tables.md](../../product/materials-tables.md).

- A module has `schema.ts`, its services, `routes.ts` and a public `index.ts`. Lint refuses deep
  imports into another module.
- Module tables are re-exported from `services/core-api/src/db/schema.ts` so drizzle-kit sees
  them. All of core-api shares the `core_api` schema; a module touches only its own tables.
- Modules talk to each other through ports: small interfaces a module declares and core-api's
  wiring files (`src/*-wiring.ts`, `src/*-ports.ts`) satisfy. This keeps a module testable alone
  and makes it possible to lift one out later.
- Routes are registered in `src/app.ts`. It builds the shared modules, then this product's
  modules through `src/editions/materials.ts`; `src/editions/projects-off.ts` gives the "off"
  answer of every link to the other product.

Why a monolith: the domain is large and its parts change together, but its money, identity and
messaging have different risk and scaling needs, so those are separate services. The reasoning
is in [ADR-0007](../../adr/0007-core-api-modules-and-templates.md),
[ADR-0022](../../adr/0022-r1-architecture.md) and [ADR-0024](../../adr/0024-r2-architecture.md).

## Database and migrations

- One PostgreSQL database; each service has its own schema and its own role (`<service>_rw`)
  whose `search_path` is that schema. A service cannot read another service's tables: the
  database refuses it. Provisioning is in `packages/db-kit/src/provision.ts` and
  `scripts/provision-database.ts`.
- Tables are declared without a schema qualifier; the role's `search_path` places them.
- Migrations are SQL files generated by drizzle-kit and applied by the platform's own runner
  (`migrateService` in `@platform/db-kit`): pending files in one transaction, as the service role,
  under a per-schema advisory lock.
- Generate a migration with the service's `pnpm db:generate --name <change>`, never with
  `drizzle-kit generate` directly: the wrapper (`scripts/db-generate.mjs`) strips the `"public".`
  qualifier drizzle-kit adds, and the runner refuses files that still have it.
- Apply them with `pnpm db:migrate --service=<name>` (or `pnpm db:migrate` in the service folder).
  Deploys run them before the new version starts (see [deployment.md](deployment.md)).
- Reasons and verification: [ADR-0003](../../adr/0003-database-isolation-and-migrations.md).

## Contracts and OpenAPI

The services' HTTP contracts are generated from code, not written by hand.

1. Each route's request and response are Zod schemas. `createApp` turns them into an OpenAPI
   document.
2. `pnpm contracts:generate` (`scripts/contracts.mjs`) runs every service's `openapi:export`
   into `packages/contracts/openapi/<service>.json`, generates typed clients with
   `openapi-typescript` and `openapi-fetch` into `packages/contracts/src/clients/<service>/`, and
   writes the apps' i18n manifests into `packages/contracts/src/i18n-manifests/`.
3. `pnpm contracts:check` does the same and fails if anything changed, so a route change without
   its regenerated files fails CI.
4. Each service's contract test calls its routes through the generated client
   ([ADR-0002](../../adr/0002-contract-testing.md)).

Events are contracts too. Each is declared with `defineEvent` (a type such as
`identity.user.created.v1` and a Zod schema for its data) in `packages/contracts/src/events/` and
listed in `registry.ts`. There are about 170 of them.

## Events and background work

- **Publishing.** A service writes an event with `enqueueEvent` in the same transaction as the
  change that caused it, into its own `outbox_events` table. A relay loop sends due events oldest
  first, with `FOR UPDATE SKIP LOCKED`, exponential backoff from 1 second to 15 minutes, and marks
  an event dead after its last attempt.
- **Consuming.** `consumeEvent` validates the event, records `(event_id, consumer)` in
  `consumed_events` and runs the handler in one transaction, so a redelivered event is handled
  once. An optional `prepare` step runs remote calls before the transaction (the inbox pattern).
- **Routing.** A producer sends each event straight to the SQS queue of every consumer whose
  event-name prefix matches it, read from its `EVENT_ROUTES` setting. The routes are defined once
  for the local stack (`scripts/event-routes.ts`) and once in Terraform
  (`infra/terraform/modules/platform/main.tf`); `packages/outbox/test/routes-match.test.ts` fails
  when the two differ. See [architecture.md](architecture.md#events).
- **Scheduled work.** Sweeps (release timers, SLA checks, reminders, retention, statement runs,
  provider polling) run inside each service as loops built with `runUntilAborted`
  (`services/core-api/src/server.ts` has about fifty). They claim rows with
  `FOR UPDATE SKIP LOCKED`, so any number of replicas can run them without doing a job twice.
- **The workers service** consumes the analytics queue and turns domain events into analytics
  records (`services/workers/src/app.ts`), and does media, PDF and archive work.

## Money, escrow and the ledger

- **Whole paise, never floats.** `Money` in `packages/kernel/src/money.ts` holds a `bigint` number
  of paise. Rupee strings are parsed digit by digit, rates are basis points, rounding is explicit
  (`half_up` or `down`) and allocation uses the largest remainder. On the wire an amount is a
  decimal string, because JSON numbers lose precision past 2^53. Fees, TDS and GST are computed on
  the server only.
- **The platform never holds customer money.** Customer payments go to an authorised payment
  aggregator's escrow arrangement; the platform instructs holds, releases, refunds and payouts.
  Why this is required in India is in
  [PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md](../../../PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md).
- **A double-entry ledger** in the payments service is the book of record. The database itself
  refuses an unbalanced entry (a deferred constraint trigger) and any update or delete of a posted
  entry (row triggers); corrections are reversing entries. Every entry carries an idempotency key
  and a content hash. Manual entries need a second staff member to approve them (maker-checker).
  See [ADR-0009](../../adr/0009-ledger-invariants-in-the-database.md),
  [ADR-0010](../../adr/0010-holds-refunds-and-webhooks.md),
  [ADR-0011](../../adr/0011-releases-payouts-and-sub-merchants.md),
  [ADR-0012](../../adr/0012-razorpay-settlements-and-reconciliation.md) and the design note
  [payments-ledger.md](../../design/payments-ledger.md).
- **Paid orders never change.** An order's lines are frozen at checkout; a return or a claim is a
  new record with its own refund and credit note, never an edit of what was paid.

## Audit log

Every service schema has the same `audit_log` table (`packages/db-kit/src/audit.ts`): actor,
action (`<aggregate>.<what>.<verb>`), aggregate, before and after (with personal data masked) and
the request id. `writeAudit` is called in the same transaction as the change, so a change without
its audit row cannot commit. Ops reads the trail through core-api's audit routes
(`services/core-api/src/audit-routes.ts`).

## Languages (en, hi, kn)

- The three languages and their tags (`en-IN`, `hi-IN`, `kn-IN`), URL prefixes (`/hi`, `/kn`)
  and template-key suffixes are in `packages/contracts/src/locales.ts`.
- The web app carries typed catalogues in `src/i18n/messages/`: one TypeScript file per
  namespace with English, Hindi and Kannada side by side, typed on the English keys, so a missing
  key fails the typecheck. The message layer is in-house (`@brand/ui/i18n`: ICU-style values,
  plurals, selects and tags), about 300 lines. Seller Hub and Ops are English.
- Numbers, money and dates keep `en-IN` formatting in every language.
- Messages (email, SMS, WhatsApp) are per-language templates (`<key>.hi`, `<key>.kn`); Comms picks
  the person's language and falls back to English.
- A translation pack can add or override a language at runtime; it is checked against the build's
  i18n manifest (`packages/contracts/src/i18n-manifest.ts`). See
  [configuration.md](configuration.md#languages).
- Design: [i18n.md](../../design/i18n.md).

## Design system and UI packages

- Colours, type, radius and shadows come from tokens generated from the brand's seeds
  (`packages/design-tokens`, `pnpm tokens:build`).
- Styling is Tailwind CSS 4 on those tokens only: Tailwind's own palette is switched off, so only
  role classes such as `bg-brand` or `text-ink-muted` exist, and lint refuses arbitrary colour
  values ([ADR-0025](../../adr/0025-design-system.md), [ADR-0014](../../adr/0014-tokens-and-component-library.md)).
- `@brand/site-ui` holds the newer components on React Aria; `@brand/ui` holds the shared library,
  which has a Storybook (`pnpm --filter @brand/ui storybook`, port 6006).
- Design notes: [re-skin.md](../../design/re-skin.md), [ui-direction.md](../../design/ui-direction.md),
  [ops-dark-theme.md](../../design/ops-dark-theme.md).

## AI gateway

Every AI call goes through `@platform/ai` (`packages/ai/src/gateway.ts`) and core-api's `ai`
module. A feature declares a prompt in code: its purpose, version, instructions and the schema
its output must match. The gateway checks that the purpose is switched on and the organisation is
within its daily quota, removes personal data from the input, calls the provider, validates the
output and logs the call without its content. It returns a draft or a reason there is none; a
person always accepts, edits or discards a draft, and every feature has a manual path. Providers
are in `packages/ai/src/providers/` (a Claude client and a mock). Design:
[ai-gateway.md](../../design/ai-gateway.md).

## Key files

| To understand | Start at |
|---|---|
| How a service boots | `services/identity/src/server.ts`, `services/core-api/src/server.ts` |
| The HTTP factory | `packages/http/src/create-app.ts` |
| Permissions | `packages/authz/src/permissions.ts` |
| The outbox | `packages/outbox/src/outbox.ts`, `packages/outbox/src/loops.ts` |
| The event registry | `packages/contracts/src/events/registry.ts` |
| Money | `packages/kernel/src/money.ts` |
| The audit log | `packages/db-kit/src/audit.ts` |
| core-api's wiring | `services/core-api/src/app.ts`, `services/core-api/src/*-wiring.ts`, `services/core-api/src/editions/` |
| The edition | `packages/kernel/src/edition.ts` |
| The brand | `packages/brand-config/src/brand.config.ts` |
| Module boundaries | `eslint.config.js` |
