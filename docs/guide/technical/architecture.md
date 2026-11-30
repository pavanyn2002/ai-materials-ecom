# Architecture

The system at a glance: what runs, what it stores, how the parts talk, and who may do what.
For how the source is laid out, see [implementation.md](implementation.md).

## In one paragraph

The platform is a marketplace for building materials. Customers and trade buyers shop the
catalogue, compare sellers' offers and order with delivery to site; sellers run their business in
Seller Hub; the operator's staff run the marketplace from a console. Four web apps call six
back-end services over HTTP.
The services share one PostgreSQL database, each in its own schema, and exchange domain events
through queues. Customer money never sits with the platform: an authorised payment aggregator
holds it, and the platform's ledger records every movement.

## Containers

```mermaid
flowchart TB
  subgraph people[People]
    customer([Customer])
    seller([Material seller])
    staff([Operator staff])
    editor([Content editor])
  end

  subgraph apps[Web apps - Next.js]
    web[web<br/>public site and customer area]
    sellerapp[seller<br/>Seller Hub]
    ops[ops<br/>staff console]
    cms[cms<br/>Payload content admin]
  end

  subgraph services[Services - Node.js / Fastify]
    identity[identity<br/>accounts, OTP, sessions,<br/>organisations, staff SSO]
    core[core-api<br/>33 domain modules]
    payments[payments<br/>ledger, holds, payouts,<br/>invoices, reconciliation]
    comms[comms<br/>email, SMS, WhatsApp,<br/>push, inbox]
    search[search<br/>product search,<br/>search by photo]
    workers[workers<br/>analytics, media, PDFs]
  end

  pg[(PostgreSQL<br/>one schema per service)]
  sqs[[SQS queues]]
  os[(OpenSearch)]
  s3[(S3 media and data lake)]
  idp[Staff IdP - OIDC]
  providers[External providers<br/>payments, GST, e-sign,<br/>messaging, AI ...]

  customer --> web
  seller --> sellerapp
  staff --> ops
  editor --> cms

  web --> core & identity & payments & comms & search & workers & cms
  sellerapp --> core & identity & comms
  ops --> core & identity & payments & comms
  cms --> identity & core

  identity & core & payments & comms --> pg
  identity & core & payments & comms -- outbox relay --> sqs
  sqs --> core & comms & search & workers
  search --> os
  core & workers --> s3
  identity --> idp
  core & payments & comms --> providers
```

## The apps

All four are Next.js 16 with React 19. Local ports are the defaults from `scripts/db-reset.ts`.

| App | Local port | Who uses it | Calls |
|---|---|---|---|
| `apps/web` | 3000 | The public (SEO pages, city pages, storefront) and signed-in customers | core-api, identity, comms, payments, search, workers, cms |
| `apps/seller` | 3002 | Material suppliers (Seller Hub) | core-api, identity, comms |
| `apps/ops` | 3003 | The operator's staff | identity, core-api, comms, payments |
| `apps/cms` | 3004 | Content editors; Payload 3 admin and content API, with its own `cms` schema | identity, core-api |

Web is an installable PWA and is translated into Hindi and Kannada; Seller Hub and Ops are
English. Design notes: [public-site.md](../../design/public-site.md),
[seller-hub.md](../../design/seller-hub.md),
[ops-operations.md](../../design/ops-operations.md), [content.md](../../design/content.md).

## The services

| Service | Port | Schema | Owns |
|---|---|---|---|
| `identity` | 4001 | `identity` | People, OTP sign-in, sessions, organisations and memberships, staff SSO, service clients, sellers' API keys, consents, personal-data parts |
| `core-api` | 4002 | `core_api` | The product's domain in 33 modules: catalogue, pricing, commerce, listings, logistics, scheduling, CRM, network (seller onboarding), support, media, settings, GST, rentals and the rest ([implementation.md](implementation.md#core-api-a-modular-monolith)) |
| `comms` | 4003 | `comms` | Message templates' read model, notifications, preferences, the inbox and threads, delivery by email, SMS, WhatsApp and web push |
| `payments` | 4004 | `payments` | The double-entry ledger, holds, releases, refunds, payouts, invoices and e-invoices, payment-aggregator integration, reconciliation |
| `workers` | 4005 | none | Turns domain events into analytics records (JSON lines locally, Firehose to S3 in AWS); image variants, PDF rendering, segmentation for the `media-jobs` queue |
| `search` | 4006 | none | The OpenSearch product index (alias `products`), its indexer from catalogue events, the query API, sponsored placements and search by photo |

Design notes: [identity.md](../../design/identity.md),
[payments-ledger.md](../../design/payments-ledger.md),
[communications.md](../../design/communications.md), [search.md](../../design/search.md),
[visual-search.md](../../design/visual-search.md), [media.md](../../design/media.md).
Why the split is what it is: [ADR-0007](../../adr/0007-core-api-modules-and-templates.md),
[ADR-0022](../../adr/0022-r1-architecture.md), [ADR-0024](../../adr/0024-r2-architecture.md).

## Data stores

| Store | Used for | Local stand-in |
|---|---|---|
| PostgreSQL 16 | Everything durable. One database; each service has a schema and a role `<service>_rw` that can reach only that schema ([ADR-0003](../../adr/0003-database-isolation-and-migrations.md)) | `postgres:16-alpine` in Docker Compose |
| SQS | Event delivery between services, one queue per consumer, each with a dead-letter queue after five receives | ElasticMQ (`infra/local/elasticmq.conf`) |
| S3 | Uploaded media (presigned uploads; public variants behind CloudFront), the analytics lake, backups, logs | LocalStack (bucket `brand-media`) |
| OpenSearch | The product index and image vectors for search by photo | OpenSearch 3.9 (Compose profile `search`) |
| Athena over S3 | Analytics events (Firehose to S3, Glue table) and KPI queries | A local `analytics` PostgreSQL database loaded by `pnpm kpis:load`, read by Metabase (Compose profile `kpis`) |

Sessions and OTP rate limits live in PostgreSQL, not Redis
([ADR-0004](../../adr/0004-identity-sessions-and-otp.md)). Docker Compose and Terraform both
provision a Redis, but no code uses it yet; HTTP rate limits are kept in each process.

## Events

Services do not call each other to announce changes; they publish events.

```mermaid
sequenceDiagram
  participant API as Producer route
  participant DB as Producer schema
  participant Relay as Outbox relay (in producer)
  participant Q as Consumer's SQS queue
  participant C as Consumer
  participant CDB as Consumer schema
  API->>DB: change + audit row + outbox_events row (one transaction)
  Relay->>DB: claim due events (FOR UPDATE SKIP LOCKED)
  Relay->>Q: send to every route whose prefix matches
  C->>Q: poll
  C->>C: prepare (remote lookups, no writes)
  C->>CDB: record (event_id, consumer) + handle (one transaction)
  Note over C,Q: a failed handler rolls back and the message is retried, then dead-lettered
```

- Event types are named `<service>.<entity>.<action>.v<n>` and declared with Zod schemas in
  `packages/contracts/src/events/`; the registry holds about 170.
- Routes are prefix to queue. Identity, core-api, comms and payments produce; core-api, comms,
  search and workers consume. Every producer also sends to `analytics-events`. The local routes
  are in `scripts/event-routes.ts`, the AWS routes in `infra/terraform/modules/platform/main.tf`,
  and a test keeps them equal.
- Queues: `comms-events`, `core-api-events`, `search-events`, `media-jobs` (each with a
  `-dlq`) and `analytics-events`.
- An EventBridge bus exists in AWS for future cross-account consumers; producers do not use it
  ([ADR-0019](../../adr/0019-aws-infrastructure.md)).
- Consumers must not rely on order. Handlers are idempotent by construction (the
  `consumed_events` record), and remote calls happen before the transaction
  ([ADR-0023](../../adr/0023-safe-errors-idempotency-and-the-inbox.md)).
- Notifications are driven by events too ([ADR-0013](../../adr/0013-event-driven-notifications.md)).

## Main request paths

**A customer pays for an order.**

```mermaid
sequenceDiagram
  participant W as web
  participant Core as core-api (commerce)
  participant Pay as payments
  participant PA as Payment aggregator
  participant Comms as comms
  W->>Core: check out the cart
  Core->>Pay: create hold per seller order (service token)
  Pay->>PA: create order
  W->>PA: customer pays (checkout)
  PA-->>Pay: webhook: captured
  Pay->>Pay: post ledger entry, hold = held
  Pay-->>Core: payments.hold.held.v1
  Pay-->>Comms: event -> receipt message
  Note over Core,Pay: 7 days after delivery, core-api asks payments to release:<br/>a transfer to the seller's linked account, then the payout
```

**A staff member signs in.** Ops redirects to Identity, which runs an OIDC code flow with PKCE
against the company's IdP, binds the IdP subject to a staff record provisioned by email, and
hands Ops a one-time code that Ops exchanges for a staff session
([ADR-0006](../../adr/0006-staff-sign-in.md)).

**A product appears in search.** Ops publishes a product in core-api's catalogue module; the
`catalogue.*` event goes to `search-events`; the search service indexes it; web queries search.
The index can be rebuilt from catalogue's export (`pnpm --filter @svc/search rebuild`).

## Tenancy and configuration

- **One deployment serves one operator.** There is no multi-company tenancy; several companies
  means several deployments ([configuration.md](../../design/configuration.md),
  [adaptability.md](../../design/adaptability.md)).
- **Inside a deployment there are many organisations.** People belong to organisations through
  memberships and switch their active one. Self-serve kinds in this product are `household`,
  `seller` and `trade_buyer` (`services/identity/src/orgs/service.ts`, which follows the edition).
- **Platform mode** (`PLATFORM_MODE`, read by identity and core-api) is `saas` (a marketplace
  operator with many sellers) or `company` (one company is the operator; partner
  self-onboarding is off). See [platform-mode.md](../../design/platform-mode.md)
  and `packages/kernel/src/platform-mode.ts`.
- **Edition** (`PLATFORM_EDITION`, read once at start by every service) says which product the
  deployment is. Unset, it is `materials` (`DEFAULT_EDITION` in `packages/kernel/src/edition.ts`).
  Every edition keeps every table. See [editions.md](../../design/editions.md).
- **Behaviour is configured, not coded,** through settings, definition registers, approval
  policies, rule packs and configuration packages. See [configuration.md](configuration.md).

## Identity and authorization

**Who can call.**

| Caller | How they authenticate | Reference |
|---|---|---|
| Customers, trade buyers, sellers | One-time code by SMS, WhatsApp or email; an opaque session stored as a SHA-256 hash in PostgreSQL, 30 days sliding and 180 days absolute | [ADR-0004](../../adr/0004-identity-sessions-and-otp.md) |
| Staff | OIDC with PKCE at the company IdP; staff sessions 12 hours idle, 24 hours absolute | [ADR-0006](../../adr/0006-staff-sign-in.md) |
| Services | Client credentials at Identity for a 15-minute ES256 JWT, verified locally against Identity's JWKS | [ADR-0005](../../adr/0005-service-authentication.md) |
| Sellers' systems | Organisation-scoped API keys (client credentials) | [seller-api.md](../../design/seller-api.md) |

Services other than Identity use `remoteAuthenticator` from `@platform/authz`: it verifies JWTs
locally and introspects session tokens at Identity with a 60-second cache.

**What they may do.**

- Permissions are strings in one registry, `packages/authz/src/permissions.ts` (about 180).
- Roles map to permissions in code (`services/identity/src/roles.ts`). Organisation roles in this product:
  owner, member, and for trade buyers purchaser, receiver and custodian. The estimator, supervisor
  and accountant roles are for the other product's vendors. Staff roles: admin, finance, support, ops. Staff can also be limited to
  cities.
- Every route declares exactly one of `public`, `authenticated` or a `permission`; a missing or
  unknown declaration stops the service at boot. `orgScoped: true` requires the caller's active
  organisation to equal the route's `:orgId`.
- `pnpm authz:coverage` (`scripts/authz-coverage.mjs`) boots every service and fails if an
  operation lacks a rule or a public operation is not in `packages/contracts/public-operations.json`.
- Sensitive staff actions are maker-checker: one person proposes, another approves (ledger
  adjustments, settings changes, configuration packages).

More in [security-and-compliance.md](security-and-compliance.md).

## Where it runs

In AWS (`ap-south-1`): the services and Ops on ARM64 ECS Fargate behind one ALB, RDS PostgreSQL
with an RDS Proxy, SQS, S3 and CloudFront, WAF, Secrets Manager, KMS, CloudWatch and X-Ray. The
infrastructure code and what it does and does not yet deploy are in
[deployment.md](deployment.md).
