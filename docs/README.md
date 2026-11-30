# Documentation

An index of `docs/`. Start with the guides; the rest is reference material they link to.

## Guides

| Folder | What |
|---|---|
| [guide/](guide/README.md) | The product guide: the [product overview](guide/product-overview.md), the [user guides](guide/users/) and the [flows](guide/flows/), with screenshots |
| [guide/technical/](guide/technical/README.md) | The technical guide: architecture, implementation, configuration, deployment, development and testing, integrations, security and compliance |

## Reference

| Folder or file | What |
|---|---|
| [product/materials-tables.md](product/materials-tables.md) | The tables this product uses and the ones it leaves empty; how to drop those with a tested migration |
| [design/editions.md](design/editions.md) | This product's edition: what it contains, its links to the platform's other product, and how to switch that product on later |
| [adr/](adr/) | Architecture decision records, numbered; [0000-template.md](adr/0000-template.md) for a new one |
| [design/](design/) | Design notes, one per feature or area, each with its purpose, data model, API, events, tests and what was built ([TEMPLATE.md](design/TEMPLATE.md)) |
| [runbooks/](runbooks/README.md) | What to do when something breaks in production: on-call, incidents, data breaches, security incidents, takedowns, order exceptions, e-invoices, supplier credit, rental deposits |
| [security/](security/) | The OWASP ASVS Level 2 checklist and STRIDE threat models for Identity and the ledger |
| [rehearsals/](rehearsals/) | Reports of the scripted launch rehearsals on the local stack |
| [compliance-checklist.md](compliance-checklist.md) | India compliance obligations and where each is met |
| [product-release-readiness.md](product-release-readiness.md) | What a production deployment waits for; the buyer's pilot, acceptance and handover |
| [r0-exit-gate.md](r0-exit-gate.md), [r1-kickoff.md](r1-kickoff.md) | Historical records of the foundation release's exit and the launch release's start |

Infrastructure runbooks live with the Terraform in [infra/docs/](../infra/docs/):
[bootstrap.md](../infra/docs/bootstrap.md), [rotate-secrets.md](../infra/docs/rotate-secrets.md),
[restore-pitr.md](../infra/docs/restore-pitr.md).

Some useful design notes to start with:
[configuration.md](design/configuration.md), [adaptability.md](design/adaptability.md),
[payments-ledger.md](design/payments-ledger.md), [identity.md](design/identity.md),
[communications.md](design/communications.md), [platform-mode.md](design/platform-mode.md),
[editions.md](design/editions.md).
