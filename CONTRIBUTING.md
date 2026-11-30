# Contributing

Read these first: the [technical guide](docs/guide/technical/README.md) (architecture, code layout, local set-up and testing), `PRODUCT_REQUIREMENTS.md` (what we build), `PRODUCT_PLAN.md` (the current task list), `docs/design/` (design notes), `docs/adr/` (decisions).

## Setup

Prerequisites: Node.js 22 or later, pnpm 9 (`corepack enable` picks up the pinned version), and Docker. The database and outbox tests start their own PostgreSQL and ElasticMQ containers through Testcontainers and stop them afterwards.

On Windows, keep the clone at a short path (well under 100 characters) and run `git config --global core.longpaths true`. pnpm's nested store paths push native binaries such as `turbo.exe` past the 260-character limit in deep folders, and they then fail with a misleading `ENOENT`.

```
pnpm install
pnpm lint                # eslint (incl. boundary rules) + prettier check
pnpm typecheck           # tsc in every workspace, via turbo
pnpm test                # vitest in every workspace that has tests
pnpm contracts:generate  # export OpenAPI from services, regenerate clients in @platform/contracts
pnpm contracts:check     # the same, failing if the committed contracts are stale
pnpm authz:coverage      # every route declares auth; public routes match the reviewed allow-list
```

The local stack (`docker compose up -d`, `pnpm db:reset`, `pnpm dev`, `pnpm smoke --env=local`) is described in the [README](README.md#quick-start) and in [development and testing](docs/guide/technical/development-and-testing.md).

## Service building blocks

- Build HTTP apps with `createApp` from `@platform/http`; throw `AppError` for expected failures and let everything else become `INTERNAL`.
- Every route declares `config.auth`: `{ public: true }`, `{ authenticated: true }` or `{ permission: '<registered permission>' }` (add `orgScoped: true` when the route acts on the `:orgId` organisation). Without it the service does not boot. New permissions go in `packages/authz/src/permissions.ts`.
- Making a route public means adding it to `packages/contracts/public-operations.json` in the same pull request; `pnpm authz:coverage` enforces this.
- Services other than Identity authenticate callers with `remoteAuthenticator({ identityUrl, serviceToken: serviceTokenProvider({ identityUrl, clientId, clientSecret }) })` from `@platform/authz`. Create the service's client in Identity with `pnpm service-client:create --name <service> --permissions sessions:introspect,<what it calls>` (ADR-0005).
- Money is `Money` from `@platform/kernel`: integer paise, rates in basis points, never floats.
- Inject a `Clock`; never call `new Date()` in domain code.
- Give every aggregate a `stateMachine` and write an audit row with `writeAudit` in the same transaction as the change.
- Publish events with `enqueueEvent` in the same transaction; consume them with `consumeEvent`.
- Server code logs with `@platform/kernel/logger`, which masks personal data. Browser code cannot import it.
- New service tables are unqualified `pgTable`s; include `auditLog`, `outboxEvents` and `consumedEvents` in the service's Drizzle schema (ADR-0003).
- Generate migrations with the service's `pnpm db:generate --name <change>`, never `drizzle-kit generate` directly: the script strips drizzle-kit's `"public".` qualifier, and the migration runner refuses files that still have it (ADR-0003, ADR-0004). `pnpm db:generate --name <change> --custom` makes an empty migration for hand-written SQL such as triggers.
- Never edit a migration that has been applied anywhere; add a new one. A local database that applied a migration since edited in place needs `pnpm db:reset`: the runner goes by the journal, so it does not run the new version again.
- Create the first Ops admin with `pnpm staff:create --email <you@company> --name <Name> --roles admin` in `services/identity`; they then sign in through the company IdP (ADR-0006). Set `TEST_LOGS=1` to see a service's error logs while debugging its tests.
- `pnpm dev` runs every service with its environment from `.local/env.json` (written by `pnpm db:reset`). To run one service alone, use `pnpm dev` or `pnpm start:local` in its folder.

## core-api modules

core-api holds many domain modules in one deployable (ADR-0007). A module lives in `services/core-api/src/modules/<name>/` and exposes everything other code may use through its `index.ts`; lint refuses deep imports. Its tables go in the module's `schema.ts` and are re-exported from `services/core-api/src/db/schema.ts` so drizzle-kit sees them. Register its routes in `src/app.ts`.

## Contracts

Changing a route means running `pnpm contracts:generate` and committing the regenerated files in `packages/contracts/openapi/` and `packages/contracts/src/clients/` in the same pull request. Each service keeps a contract test that calls its routes through its generated client (see `services/identity/test/contract.test.ts` and ADR-0002). New events are declared with `defineEvent` and added to the registry in `packages/contracts/src/events/registry.ts`.

## Layout

| Folder | Package names | What |
|---|---|---|
| `apps/` | `@app/*` | Web apps (web, Seller Hub, Ops, CMS) |
| `services/` | `@svc/*` | Deployable services |
| `packages/` | `@brand/*`, `@platform/*` | Libraries shared by apps and services |
| `infra/` | — | Terraform, Athena queries, local stack config, infrastructure runbooks |
| `config-packages/`, `rule-packs/` | — | Configuration packages and statutory rule packs |
| `scripts/` | — | Workspace scripts: database reset, contracts, smoke, load, the gate |
| `docs/` | — | The guides, ADRs, design notes, runbooks, security |

## Boundaries

Who may import whom is enforced by `pnpm lint`; the table is in `docs/adr/0001-stack.md`. In short:

- Never import a service or an app. Call services through the generated client in `@platform/contracts`.
- Apps use only `@brand/*` and the browser-safe `@platform/contracts`, `@platform/kernel`, `@platform/analytics`, `@platform/templating`, `@platform/attribution`.
- `@platform/*` packages never import `@brand/*`.
- A new package must be classified in `eslint.config.js` in the same pull request, or lint fails.
- Declare every workspace dependency (`"@platform/kernel": "workspace:*"`); pnpm will not resolve undeclared ones.

An exception to a boundary needs an ADR.

## Branches and commits

- Branch from `main`: `r0-05-identity-otp`, `fix/ledger-idempotency`.
- Commit messages: `<type>: <description>`, types `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.
- One plan task per pull request where practical; reference its ID (`R0-05`) in the title.

## The gate in a Codespace

The batch gate (CI's checks, every package's tests with coverage, the local stack, the smoke suite and each app's Playwright suite) needs more memory than a laptop shares with other work. `.devcontainer/` defines a Codespace that runs it (4 cores, 16 GB; Docker inside for the stack and Testcontainers).

1. Once: `gh auth refresh -h github.com -s codespace`.
2. Push the branch, then create the Codespace on it: `gh codespace create -R <owner>/<repo> -b <branch> -m standardLinux32gb`. The first start installs the packages and Chromium.
3. Run the gate: `gh codespace ssh -c <name> -- 'cd /workspaces/<repo> && bash scripts/gate.sh'`. `GATE_STEPS` picks steps (`checks tests stack smoke e2e`, plus the opt-in `guide` step that captures the product guide's screenshots), `GATE_E2E` the apps (`web ops seller cms`), `EDITION` the product (`materials` by default; [editions.md](docs/design/editions.md) §7), `GATE_TEST_CONCURRENCY` how many packages test at once (2).
4. Read `gate-logs/` (`gh codespace cp -e 'remote:/workspaces/<repo>/gate-logs' ./gate-logs -r -c <name>`), then stop or delete the Codespace: it bills while it runs.

## Definition of done

A task is done when the checklist in [development and testing](docs/guide/technical/development-and-testing.md#definition-of-done) holds: the gate green (including tests at the 80% coverage floor, contracts and auth coverage), tests at the right layer, state machines and audit rows for state changes, regenerated contracts and an ADR where needed, accessibility checks passed, verified on the local stack (and on staging where one runs), and the task's status updated in `PRODUCT_PLAN.md`. The original checklists are §8 of the R0, R1 and R2 plans.

## Decisions

Write an ADR (`docs/adr/0000-template.md`) when you choose between real alternatives that a later engineer would otherwise re-argue: a library, a data shape that is hard to change, a boundary exception, a security trade-off.
