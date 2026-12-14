# The materials platform

A marketplace for building materials in India. Customers and trade buyers shop the catalogue,
compare sellers' offers, order with delivery to site, and pay through an authorised payment
aggregator that holds the money until the goods arrive. Suppliers run their stock, orders,
returns, counter sales and payouts in Seller Hub, and the operator's staff run the marketplace
from a console. It handles GST, TDS and TCS, keeps a double-entry ledger, and works in English,
Hindi and Kannada.

The product name is a placeholder ("Acme Build"). A deployment sets its own brand in
configuration: see [docs/guide/technical/configuration.md](docs/guide/technical/configuration.md#brand-and-theme).

## The AI procurement agent

This repository is where an AI procurement agent is being built on top of the platform: a
read-only assistant that answers a buying business's questions about its own orders, deliveries,
invoice holds, approvals and budgets, through the platform's REST API. The starting analysis is
[docs/ai-opportunities.md](docs/ai-opportunities.md). CI runs on GitHub-hosted runners, and the
repository has no deploy workflows: the deployment guides below describe how to deploy the
platform yourself. Licensed under [Apache-2.0](LICENSE).

## The apps

| App | For | Folder |
|---|---|---|
| Web | The public site, the shop and the customer's or trade buyer's account | `apps/web` |
| Seller Hub | Material suppliers | `apps/seller` |
| Ops | The operator's staff | `apps/ops` |
| CMS | Content editors (Payload) | `apps/cms` |

Behind them run six services (`identity`, `core-api`, `payments`, `comms`, `search`, `workers`)
on one PostgreSQL database with a schema each, exchanging events through SQS. See
[architecture](docs/guide/technical/architecture.md).

## This product

This is the Materials product of a platform built for two businesses. The other product,
Projects (hiring professionals, milestone projects held in escrow, the contractor's Pro app), is
not part of this code. The shared base (identity, payments and the ledger, messages, media,
settings, support, privacy) is all here.

| To find | Read |
|---|---|
| What the product contains: apps, services, modules, and how it answers for the absent product | [docs/design/editions.md](docs/design/editions.md) |
| What each app does, the user guides and the flows | [docs/guide/](docs/guide/README.md) |
| The tables it uses, the ones it leaves empty, and how to drop those with a tested migration | [docs/product/materials-tables.md](docs/product/materials-tables.md) |
| How to switch on Projects later | [editions.md §8.1](docs/design/editions.md#81-switching-on-projects-later) |

`PLATFORM_EDITION` is `materials` by default; every service reads it once at start. The database
keeps every table the platform defines and runs every migration, including the tables this
product leaves empty.

## Quick start

You need Node 22 or later, pnpm 9 and Docker.

```sh
pnpm install
docker compose up -d     # Postgres, ElasticMQ (SQS), LocalStack (S3), Mailpit, a mock staff IdP, Jaeger
pnpm db:reset            # schemas, migrations, seed data; writes .local/env.json
pnpm dev                 # every app and service
pnpm smoke --env=local   # drives the main flows end to end and leaves demo data behind
```

| What | Where |
|---|---|
| Web | http://localhost:3000 |
| Seller Hub | http://localhost:3002 |
| Ops | http://localhost:3003 |
| CMS | http://localhost:3004 |
| Services: identity, core-api, comms, payments, workers, search | http://localhost:4001 to 4006 |
| Emails (Mailpit) | http://localhost:8025 |
| SQS (ElasticMQ UI) | http://localhost:9325 |
| Traces (Jaeger) | http://localhost:16686 |

For product search, start OpenSearch with `docker compose --profile search up -d` and build the
index once with `pnpm --filter @svc/search rebuild`.

**Ports already in use?** Put overrides in a root `.env` (gitignored); both `docker compose` and
`pnpm db:reset` read it. `.env.example` lists every setting with its default.

### Seed data

- **Staff:** `admin@brand.example` and `admin2@brand.example` (admins), `finance@brand.example`,
  `support@brand.example`. The mock IdP signs them in without a password.
- **Customer:** phone `+919900000001`, email `customer@example.com`.
- **Seller:** organisation "Kaveri Building Supplies", `+919900000003` / `seller@example.com`.
- Customers and sellers sign in with a one-time code: emails arrive in Mailpit, SMS codes are
  printed in the Identity log.

`pnpm db:reset` refuses to run against anything but a local database. More accounts:
[development and testing](docs/guide/technical/development-and-testing.md#accounts-you-can-sign-in-with).

## Everyday commands

```sh
pnpm lint                     # eslint (with module boundaries) and prettier
pnpm typecheck
pnpm test                     # vitest everywhere; Testcontainers start their own Postgres
pnpm contracts:generate       # after changing a route: OpenAPI documents, typed clients, i18n manifests
pnpm contracts:check          # CI: the generated files are current
pnpm authz:coverage           # CI: every route declares its auth
pnpm db:migrate --service=payments
bash scripts/gate.sh          # everything CI runs, plus the stack, smoke and every e2e suite
```

## CI and deploys

`.github/workflows/ci.yml` runs lint, types, tests with coverage, contracts and auth coverage,
the build, secret and dependency scans, the smoke suite and the Ops end-to-end suite, and builds
one image per service from the root `Dockerfile`. `deploy-staging.yml` deploys merges to `main`;
`deploy-prod.yml` is manual and needs an approval. Infrastructure is Terraform in
`infra/terraform`: [deployment](docs/guide/technical/deployment.md).

## Making it yours

- **Brand, contacts and look:** the brand configuration (`packages/brand-config`), then
  `pnpm tokens:build`.
- **Business choices:** settings, approval policies, rule packs and configuration packages, from
  Ops' Settings or `config-packages/`; code only where configuration cannot express a choice.
- **Providers** (payments, SMS, email, carriers, lenders, e-invoicing): per deployment, mocked
  until configured: [integrations](docs/guide/technical/integrations.md).

## Guides

| Guide | For |
|---|---|
| [docs/guide/](docs/guide/README.md) | The product guide: overview, user guides and flows with screenshots |
| [docs/guide/technical/](docs/guide/technical/README.md) | Engineers: architecture, implementation, configuration, deployment, development and testing |
| [docs/](docs/README.md) | Design notes, ADRs, runbooks, security |

## Repository map

| Folder | What |
|---|---|
| `apps/` | The four web apps (`@app/*`) |
| `services/` | The six services (`@svc/*`) |
| `packages/` | Shared libraries (`@platform/*`, `@brand/*`) |
| `config-packages/` | Configuration packages a deployment can import |
| `rule-packs/` | Statutory rates by country and financial year |
| `infra/` | Terraform, Athena queries, local stack config, infrastructure runbooks |
| `scripts/` | Database reset, contracts, smoke, load, the gate |
| `docs/` | The guides, design notes, ADRs, runbooks, security |

[CONTRIBUTING.md](CONTRIBUTING.md) has the conventions and the definition of done.
