# Technical guide

For engineers who will evaluate, run or extend the platform. Each page stands on its own and
links to the detailed design notes (`docs/design/`), the decisions (`docs/adr/`) and the runbooks
(`docs/runbooks/`, `infra/docs/`) rather than repeating them.

| Page | Read it to learn |
|---|---|
| [architecture.md](architecture.md) | The system at a glance: apps, services, data stores, queues, search, the event flow, tenancy, identity and authorization, the main request paths |
| [implementation.md](implementation.md) | How the code is organised and why: the monorepo, module boundaries, the shape of a service, database and migrations, contracts, events and background jobs, money and the ledger, audit, languages, the design system, the AI gateway |
| [configuration.md](configuration.md) | Configuring a deployment without code: settings, definition items, configuration packages, rule packs, cities, languages, brand and theme, feature switches |
| [new-company.md](new-company.md) | Setting the platform up for a new company with the company setup kit: brand, logos, legal identity, configuration, cities, service lines and providers, checked and applied |
| [deployment.md](deployment.md) | Environments, Terraform, CI/CD, migrations on deploy, secrets, backups, monitoring and alerting, scaling |
| [development-and-testing.md](development-and-testing.md) | Local set-up, demo accounts, conventions, the test pyramid, the batch gate and the definition of done |
| [integrations.md](integrations.md) | Every external provider: the adapter seam, what ships as a stand-in, what to configure for a real provider |
| [security-and-compliance.md](security-and-compliance.md) | Authentication, authorization, data protection, payments and escrow, GST, audit, secrets, security testing, incidents |

This code is the Materials product: `PLATFORM_EDITION` defaults to `materials`. Every table of the
platform stays in the database; [materials-tables.md](../../product/materials-tables.md) lists the
ones this product uses and the ones it leaves empty. How the edition works, and how to switch on
the other product later, is in [editions.md](../../design/editions.md).

New to the codebase? Read [architecture.md](architecture.md), then set up the stack with
[development-and-testing.md](development-and-testing.md), then read
[implementation.md](implementation.md) before your first change.

For what the product does and who uses it, see the [product guide](../README.md):
the [product overview](../product-overview.md), the [user guides](../users/) and the
[flows](../flows/).
