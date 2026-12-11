# Development and testing

Run the whole platform on one machine, work on it, and prove a change before it merges.

## Prerequisites

- Node.js 22 or later and pnpm 9 (`corepack enable` picks the pinned version from
  `package.json`).
- Docker, for the local stack and for integration tests (Testcontainers).
- On Windows: keep the clone at a short path and run `git config --global core.longpaths true`;
  deep paths push native binaries past the 260-character limit.

## The local stack

```sh
pnpm install                      # also enables the pre-commit hook
docker compose up -d              # add --profile search for OpenSearch, --profile kpis for Metabase
pnpm db:reset                     # schemas, migrations, seed data; writes .local/env.json
pnpm dev                          # every app and service, in watch mode
pnpm smoke --env=local            # drives the main flows end to end and leaves demo data behind
```

**What Docker Compose starts** (`docker-compose.yml`; every port can be overridden in a root
`.env`, which is gitignored and read by both Compose and `pnpm db:reset`):

| Container | Stands in for | Default port | Override |
|---|---|---|---|
| postgres 16 | RDS PostgreSQL | 5432 | `POSTGRES_PORT` |
| elasticmq | SQS | 9324, UI 9325 | `SQS_PORT`, `SQS_UI_PORT` |
| localstack | S3 | 4566 | `S3_PORT` |
| mailpit | SES (catches every email) | SMTP 1025, UI 8025 | `SMTP_PORT`, `MAILPIT_PORT` |
| mock-idp | The staff OIDC IdP | 8090 | `IDP_PORT` |
| jaeger | X-Ray | OTLP 4318, UI 16686 | `OTLP_PORT`, `JAEGER_PORT` |
| redis 7 | ElastiCache (not used by the code yet) | 6379 | `REDIS_PORT` |
| opensearch 3.9 (profile `search`) | OpenSearch | 9200 | `SEARCH_PORT` |
| metabase (profile `kpis`) | Hosted Metabase | 3010 | `METABASE_PORT` |

Without OpenSearch the search service answers 503. After starting it, build the index once with
`pnpm --filter @svc/search rebuild`.

**What `pnpm dev` runs** (`turbo run dev`; each process gets its environment from
`.local/env.json` through `scripts/with-env.mjs`):

| Apps | Port | Services | Port |
|---|---|---|---|
| web | 3000 | identity | 4001 |
| seller | 3002 | core-api | 4002 |
| ops | 3003 | comms | 4003 |
| cms | 3004 | payments | 4004 |
| | | workers | 4005 |
| | | search | 4006 |

Storybooks run on their own: `pnpm --filter @brand/ui storybook` (6006) and the site-ui one
(6007). To run the production builds locally instead of watch mode, use each package's
`build:local` and `start:local`, as the gate does.

### What `pnpm db:reset` does

`scripts/db-reset.ts` refuses any database that is not on `localhost`. In order, it:

1. drops and re-provisions each schema and role (`identity`, `core_api`, `comms`, `payments`,
   `cms`), and the local analytics database;
2. clears the apps' fetch caches and the OpenSearch product indexes (if OpenSearch runs);
3. creates the S3 bucket `brand-media`;
4. migrates Identity and seeds it (staff, demo accounts, the edition's demo organisations, service
   clients);
5. migrates core-api, comms and payments, and seeds message templates, the catalogue and cities;
6. runs the CMS (Payload) migrations;
7. writes `.local/env.json` (every process's environment: generated keys, database URLs, mock
   provider settings, ports) and `.local/seed.json` (ids and credentials the smoke suite uses).

`PLATFORM_MODE` defaults to `saas` and `PLATFORM_EDITION` to `materials` (this product).
`EDITION=<edition>` or `PLATFORM_EDITION` in the shell or the root `.env` sets another before
`pnpm db:reset` ([editions.md](../../design/editions.md)). `pnpm seed:demo` adds demo content
(catalogue, test cities, approval policies as drafts, optional CRM leads) to a development or
staging database and refuses production.

### Accounts you can sign in with

All seeded people are fictional; phone numbers and emails are placeholders.

| Who | Sign in with | Notes |
|---|---|---|
| Staff: `admin@brand.example`, `admin2@brand.example` (admins), `finance@brand.example`, `support@brand.example` | Ops at `http://localhost:3003`; the mock IdP signs in without a password | Seeded by `db:reset` |
| Demo customer | `+919900000001` or `customer@example.com` | One-time code: emails arrive in Mailpit, SMS codes are printed in the Identity log |
| Demo seller, organisation "Kaveri Building Supplies" | `+919900000003` or `seller@example.com` in Seller Hub | After the smoke run: onboarded |
| Second seller, organisation "Tungabhadra Tile Traders" | `seller2@example.com` in Seller Hub | Created by the smoke run |

Seed code: `services/identity/src/seed-local.ts`.

### What the smoke run does

`pnpm smoke --env=local` (`scripts/smoke.ts` and `scripts/smoke-*.ts`) drives the APIs through the
main flows and stops at the first failure. It runs the steps of the edition
(`smokeEdition` in `scripts/smoke-kit.ts`) and prints a skipped line for the others. With
Materials: staff sign-in; media upload and a PDF; a catalogue product published, shown and found
by search (when OpenSearch runs); a campaign visit attributed; a video consultation booked;
WhatsApp templates and an inbound message; lead capture and merging; the anchor seller onboarded
(`anchorSeller` in `scripts/smoke-materials.ts`); a two-seller marketplace order with delivery, a
return and reconciliation (`scripts/smoke-marketplace.ts`); web push. Each app's end-to-end suite
runs it first unless `E2E_SKIP_SMOKE=1`.

## Everyday commands

```sh
pnpm lint                     # eslint (with module boundaries) and prettier
pnpm typecheck
pnpm test                     # vitest in every workspace, with coverage
pnpm contracts:generate       # after changing a route: OpenAPI documents, clients, i18n manifests
pnpm contracts:check          # fails if the generated files are stale
pnpm authz:coverage           # every route declares its auth
pnpm tokens:build             # after changing the brand's theme seeds
pnpm db:migrate --service=payments
pnpm --filter @app/ops test:e2e
```

## Conventions

The rules for code are in [CONTRIBUTING.md](../../../CONTRIBUTING.md) and the module boundaries in
[implementation.md](implementation.md#module-boundaries). In short:

- TypeScript everywhere; Prettier (single quotes, trailing commas, width 100, Tailwind class
  order) and ESLint with boundary rules.
- Money in integer paise; an injected `Clock`; a state machine per aggregate; an audit row and any
  events in the same transaction as the change.
- Every route declares its auth; a route change ships with its regenerated contracts.
- Migrations through `pnpm db:generate`, never drizzle-kit directly.
- The pre-commit hook (`.githooks/pre-commit`) scans staged changes with gitleaks; CI scans
  again.
- Commit messages `<type>: <description>` (`feat`, `fix`, `refactor`, `docs`, `test`, `chore`,
  `perf`, `ci`); a scope is common (`feat(guide): ...`).
- A decision between real alternatives gets an ADR (`docs/adr/0000-template.md`).

## The test pyramid

```mermaid
flowchart TB
  load["Load: k6, 10x expected peak"]
  rehearse["Rehearsals: launch flows on the local stack"]
  e2e["End to end: Playwright per app, screens report"]
  visual["Visual and accessibility: screenshots and axe on every story"]
  smoke["Smoke: the main flows through the APIs"]
  contract["Contract: routes called through the generated clients"]
  integ["Integration: real PostgreSQL and OpenSearch in containers"]
  unit["Unit: vitest, 80% coverage floor"]
  load --- rehearse --- e2e --- visual --- smoke --- contract --- integ --- unit
```

| Layer | Where | How to run |
|---|---|---|
| Unit | `test/` in every app, service and package; vitest with coverage thresholds of 80% for lines, branches, functions and statements in every `vitest.config.ts`. core-api is the exception while its coverage is raised to that: its `vitest.config.ts` holds a floor for the whole service and one for each money or statutory module | `pnpm test`, or `pnpm --filter <pkg> test` |
| Integration | Service suites start a throwaway `postgres:16-alpine` (and OpenSearch where needed) with Testcontainers (`packages/testing/src/postgres.ts`). Money flows have property and reconciliation tests | Part of `pnpm test`; needs Docker. `TEST_LOGS=1` shows a service's error logs |
| Contract | `pnpm contracts:check` holds the OpenAPI documents and clients to the code; services' tests call routes in-process through the generated client with `injectFetch` ([ADR-0002](../../adr/0002-contract-testing.md)) | `pnpm contracts:check` |
| Smoke | `scripts/smoke.ts` against a running stack; `--env=staging` after every staging deploy | `pnpm smoke --env=local` |
| End to end | Playwright in `apps/<app>/e2e` against production builds; axe checks in several suites; each suite captures named screens for the screens report (`scripts/screens.json`, `pnpm screens:report`) | `pnpm --filter @app/<app> test:e2e` |
| Visual and accessibility | `packages/site-ui/visual/`: a screenshot comparison and an axe scan (no serious or critical violations) of every Storybook story at 390 and 1440 px; a keyboard check | `pnpm --filter @brand/site-ui visual` |
| Load | k6 scripts in `scripts/load/`; fixtures from `pnpm load:setup` after a smoke run | `pnpm load:wave2`, `load:r2`, `load:r3`, `load:product` |
| Rehearsals | Scripted launch flows with written reports in `docs/rehearsals/` | `pnpm rehearse:wave2` |

## The batch gate

`scripts/gate.sh` runs everything CI runs and more, on any Linux machine with Docker (a
`.devcontainer/` defines a 4-core, 16 GB Codespace for it). Every step runs even when an earlier
one fails, logs go to `gate-logs/<step>.log`, and a summary lists each result. `EDITION` picks the
product the stack runs (`materials` by default here): db-reset, the apps built and started, the
smoke, the end-to-end suites and the guide follow it.

| Step | What it runs |
|---|---|
| `checks` | lint, typecheck, the scripts' typecheck, `contracts:check`, `authz:coverage` |
| `tests` | every package's tests with coverage (`GATE_TEST_CONCURRENCY` packages at a time, default 2) |
| `stack` | Compose with OpenSearch, `db:reset`, Chromium, production builds of the edition's four apps, then every service and app started and waited for |
| `smoke` | `pnpm smoke --env=local` |
| `e2e` | each app's Playwright suite (`GATE_E2E`, default the edition's four), then the screens report in `gate-logs/screens` |
| `guide` | the product guide's screenshots (not in the default run) |

```sh
bash scripts/gate.sh                                   # checks tests stack smoke e2e
GATE_STEPS="checks tests" bash scripts/gate.sh
GATE_STEPS="stack smoke e2e" GATE_E2E="ops web" bash scripts/gate.sh
GATE_STEPS="stack smoke guide" bash scripts/gate.sh    # the product guide's screenshots
```

**The `guide` step.** For each app with an `apps/<app>/e2e/guide/` folder, it runs those
Playwright specs with `GUIDE=1`. Each spec walks a user flow and calls `guideStep()`
(`packages/site-ui/e2e/guide.ts`), which saves a numbered JPEG of the screen and a line in
`steps.jsonl` (app, flow, step, title, caption, route). Then `pnpm guide:collect gate-logs/guide`
(`scripts/guide-collect.ts`) gathers every flow's images into `gate-logs/guide/<app>/<flow>/` with
a `guide.json` and an `index.html` to review them. The reviewed images are what the
[product guide](../README.md) uses.

## Definition of done

A change is done when:

1. the gate is green: lint, types, tests with coverage at or above the floor, contracts and auth
   coverage, the smoke run and the affected apps' end-to-end suites;
2. new behaviour has tests at the right layer (unit and integration; end to end for a new screen
   or flow; property and reconciliation tests for money);
3. state changes go through a state machine and write audit rows;
4. a route change ships with its regenerated contracts, and a new decision with an ADR;
5. screens pass the accessibility checks and use the design system's tokens only;
6. it has been verified on the local stack (and on staging, where a staging environment runs).

The original checklists are §8 of [R0_IMPLEMENTATION_PLAN.md](../../../R0_IMPLEMENTATION_PLAN.md),
[R1_IMPLEMENTATION_PLAN.md](../../../R1_IMPLEMENTATION_PLAN.md) and
[R2_IMPLEMENTATION_PLAN.md](../../../R2_IMPLEMENTATION_PLAN.md).
