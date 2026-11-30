# {Brand} — R0 Implementation Plan (Foundations)

| | |
|---|---|
| **Status** | Draft v0.3 — owner confirmed cloud and analytics scope stays as written (future-proofing); payments/escrow findings folded in from `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md`; D4/D5/D10/D11/D12 closed by in-house review (compliance note §5), owner sign-off pending |
| **Date** | 2026-10-13 |
| **Source** | `PRODUCT_REQUIREMENTS.md` v1.0 (§14 architecture, §15 AWS, §16 NFRs, §18 release plan, §20.3 open decisions) |
| **Scope** | R0 only: the platform foundations every R1 feature stands on. R1 feature work is listed only where R0 must leave a hook for it |
| **Exit criteria (PRD §18)** | Login, ledger and notifications live in **staging** with tests; brand config working (rename = config + assets + redeploy, no code change) |

**Deployment (owner, 2026-10-13):** AWS is set up after R0 and R1 pass locally, and the owner does the Terraform apply, CI/CD setup and deploys. The staging checks still open in R0-10 to R0-16 run then.

This file doubles as the R0 tracker: update the **Status** column in §6 as tasks move (`todo` → `in_progress <who> <date>` → `done <date>`). Never rewrite the task IDs; R1 planning will reference them.

---

## Contents

1. [What R0 delivers](#1-what-r0-delivers)
2. [Decisions made for R0](#2-decisions-made-for-r0)
3. [Open decisions that gate R0 work](#3-open-decisions-that-gate-r0-work)
4. [Repository layout](#4-repository-layout)
5. [Cross-cutting mechanisms](#5-cross-cutting-mechanisms)
6. [Task list](#6-task-list)
7. [Phases and critical path](#7-phases-and-critical-path)
8. [Definition of done and verify commands](#8-definition-of-done-and-verify-commands)
9. [Environments and the staging gate](#9-environments-and-the-staging-gate)
10. [Explicitly not in R0](#10-explicitly-not-in-r0)
11. [Risks specific to R0](#11-risks-specific-to-r0)

---

## 1. What R0 delivers

R0 is finished when a developer can clone the repo, run `pnpm dev`, log in with an OTP, move money between two ledger accounts with an idempotent entry, receive the resulting email notification, open the Ops shell as staff and see the audit log, and when the same flow runs in the AWS **staging** account from a CI deploy. Everything in R1 (storefront, projects, Pro, Seller Hub, Ops modules) is then feature work inside boundaries that already exist.

Concretely, R0 produces:

| Area | Deliverable |
|---|---|
| Monorepo | pnpm + Turborepo workspace, shared tsconfig/eslint, CI gates, local `docker compose` stack |
| Brand & design | `@brand/config` (names, legal entity, senders, domains), `@brand/tokens` (colours, type, spacing, radius, elevation, motion), `@brand/ui` (first 10 components + designed states) |
| Contracts | `@platform/contracts`: Zod schemas → OpenAPI per service, generated typed clients, contract tests |
| Shared kernel | `Money` (integer paise), typed IDs, error envelope, `db-kit` (schema-per-service, migrations, test DB), `outbox`, `authz`, `events` |
| Identity (`identity`) | OTP login (phone + email), sessions, users, organisations, memberships, roles/permissions, addresses, staff SSO (OIDC), session revocation |
| Payments & Ledger (`payments`) | Double-entry ledger, idempotent entries, hold/release/refund as settlement instructions to the custody partner (the platform never holds customer funds), payment-provider interface with Razorpay adapter + mock, settlement-report reconciliation, nightly trial-balance check |
| Communications (`comms`) | Message templates (versioned), preferences, notification dispatch from outbox events, channel adapters (SES email live; WhatsApp/SMS behind an interface with a mock), delivery log |
| Templates (module in `core-api`) | Versioned templates with platform/org/personal ownership, used first by message templates and later by quotes, contracts, checklists |
| Ops shell (`apps/ops`) | Staff login via Identity, navigation, work-queue list primitive with SLA badge, global search stub, admin (staff, roles, configuration), audit-log viewer |
| Analytics | Event envelope, emitter from outbox, S3 data-lake sink, Athena table, one KPI query; local file sink |
| Infra | AWS Organizations (`shared`, `dev`, `staging`, `prod`), Terraform modules, staging environment live, GitHub OIDC deploys, Secrets Manager, WAF with OTP rate limits |
| Observability | Structured logs with PII redaction, OpenTelemetry traces, Sentry, CloudWatch alarms on SLOs and queue backlog |

---

## 2. Decisions made for R0

The PRD leaves several stack choices open ("NestJS or Fastify", "Drizzle or Prisma"). They are resolved here so R0 can start. Each is reversible before R1, but changing one after R1 feature work begins is expensive.

| # | Decision | Choice | Why |
|---|---|---|---|
| S1 | Package manager / build | **pnpm 9 + Turborepo** | Matches the owner's existing repos (`suite-platform`); remote cache, task graph, `--filter` for per-service CI |
| S2 | HTTP framework | **Fastify 5 + `fastify-type-provider-zod`** | Zod schemas are the single source for validation and OpenAPI (rule 4); lighter than NestJS; module boundaries enforced by repo layout and lint (§5.6), not a DI container |
| S3 | ORM / migrations | **Drizzle ORM + drizzle-kit** | SQL-close (ledger queries, `FOR UPDATE`, CTEs); one PostgreSQL schema per service maps to one Drizzle schema folder; migrations are plain SQL in git |
| S4 | Database | **One RDS PostgreSQL instance, one schema per service, one DB role per service**, `search_path` pinned, no cross-schema grants | The rule "no service reads another's tables" is enforced by the database, not by convention |
| S5 | Events | **Transactional outbox table per service → worker publishes to SQS (one queue per consumer, DLQ each) + EventBridge bus** | Rule 5. Local dev runs the same worker against ElasticMQ in compose |
| S6 | Web | **Next.js 15 App Router + React Query + `@brand/ui`** | PRD stack; four apps share one component library and token set |
| S7 | Validation at boundaries | **Zod everywhere** (HTTP, events, config, env) | One schema language; env parsed at startup, fail fast on missing secrets (rule 7) |
| S8 | Testing | **Vitest** (unit/integration with Testcontainers Postgres), **Playwright** (e2e), **contract tests** generated from OpenAPI | Owner's existing tooling; coverage gate ≥ 80% on `money`, `authz`, state machines and ledger |
| S9 | IDs | **ULID-style prefixed IDs** (`usr_…`, `org_…`, `led_…`) stored as `text` | Sortable, greppable in logs, no cross-service integer coupling |
| S10 | Auth tokens | **Opaque session tokens in Redis** for end users; **OIDC (Google Workspace first) → short-lived JWT** for staff | Instant revocation for customers; SSO + MFA for staff per §16 |
| S11 | Config vs code | `brand.config.ts` validated by Zod, read at build (tokens, names) and runtime (senders, legal entity). Assets by key from an S3 bucket | PRD §13.3 acceptance criterion |
| S12 | Deployment units at R0 | `identity`, `payments`, `comms`, `core-api` (templates module only), `workers`, `apps/ops`. `search` is **not** deployed in R0; its contract and indexer skeleton are stubbed | PRD §14.2; search has nothing to index until R1 |
| S13 | Region and accounts | `ap-south-1`, four AWS accounts via Organizations, Terraform workspaces per account | PRD §15.2 |
| S14 | Lint-enforced boundaries | `eslint-plugin-boundaries` (or `dependency-cruiser`): services import only `packages/*`; packages never import services; apps import only `@platform/contracts` clients and `@brand/*` | Makes "strict module boundaries from day one" a CI failure |

---

## 3. Open decisions that gate R0 work

From PRD §20.3. Engineering starts with the stated **default**; the owner confirms or changes it before the gated task's first migration merges.

| PRD | Decision | Gates | Default to build against | Needed by |
|---|---|---|---|---|
| **D2** | Identity strategy during migration (users-micro compatibility shim) | R0-05 data model; R0-16 gate | Identity gets a **`legacy_subject`** column (source system + id) and an **import endpoint**; no live shim in R0. Decide shim vs. big-bang cut-over before R1. **Withdrawn 2026-10-21** (owner: no users to migrate); the column and the endpoint were removed | Before R0-05 schema freeze |
| **D4** | Authoritative pricing, commission, GST and TDS formulas | R0-06 ledger **account chart** | **Closed 2026-10-13 (compliance note §5.4, §5.8).** Chart v1: customer holds, vendor/seller payables, commission revenue, GST on commission, GST TCS payable (CGST/SGST/IGST, s.52), output GST under s.9(5) (payable in cash), TDS 194-O payable, refunds payable, funds held at PA, funds held at escrow bank, PA fees, ITC receivable. The payout formula in §5.4 is the specification the postings must express. **No rate code in R0** (rates are R1 Pricing config) | Owner sign-off |
| **D5** | Escrow and payout model (release triggers, auto-release window, payout schedule) | R0-06 hold primitives; R0-07 notification events | **Closed 2026-10-13 (compliance note §5.1).** The platform **never holds customer funds**: the authorised PA holds them. `hold`, `release`, `refund` are **settlement instructions** mirrored in the books, each with an idempotency key. Release on customer approval or auto-release 7 days after completion unless disputed; one milestone funded ahead; cancelled milestones refunded to source by the PA | Owner sign-off |
| **D10** (new) | Merchant of record for services | R0-06 account chart; R1 contract templates | **Closed 2026-10-13 (compliance note §5.6).** Marketplace facilitator. Vendor is supplier of record; {Brand} is "platform and payment facilitator" in every contract template | Owner sign-off |
| **D11** (new) | Custody partner | R0-06 provider interface; R0-11 procurement | **Closed 2026-10-13 (compliance note §5.8).** One authorised PA with split settlement for everything at launch; bank escrow deferred to R2, `EscrowBankProvider` stays a stub. Procure two PA quotes in R0-11 and get hold-duration and access criteria in writing | Owner sign-off; PA chosen before R0-16 |
| **D12** (new) | Stored-value wallet | R0-06 schema | **Closed 2026-10-13 (compliance note §5.5).** No stored-value wallet; refunds to source; sample fee refunded to source on a qualifying order; points are discount entitlements in Growth (R2). `customer_balances` is read-only | Owner sign-off |
| **D13** (new) | Vendor GST classification and s.9(5) handling | R0-05 vendor fields (via R1 Vendor Network); R1 Pricing | **Closed 2026-10-13 (compliance note §5.3).** Every vendor is `registered` (GSTIN verified) or `unregistered` (turnover self-declaration, PAN mandatory, yearly re-confirmation). Unregistered vendors supply labour-only services invoiced by {Brand} under 9(5) with 18% GST paid in cash; their supplies are excluded from TCS. Materials for their jobs come from the store | Owner sign-off |
| **D1** | Product name and brand | Nothing (that is the point of §13.3) | Placeholder brand "Brand" with neutral tokens; R0-01 proves rename is config-only | Not blocking |

Other §20.3 decisions (D3, D6–D9) are R1+ and do not gate R0. Note that D6 (marketplace vs own inventory) is also an FDI question: foreign investment is only permitted in the marketplace model (compliance note §2.8).

---

## 4. Repository layout

One repository. This folder is gitignored from the suite umbrella (`../.gitignore` line 3 ignores `/*`), so it becomes **its own git repo** in R0-00.

```
real-estate-management-platform/
├── PRODUCT_REQUIREMENTS.md
├── R0_IMPLEMENTATION_PLAN.md          ← this file (tracker in §6)
├── package.json  pnpm-workspace.yaml  turbo.json  tsconfig.base.json  eslint.config.js
├── docker-compose.yml                 ← Postgres, Redis, ElasticMQ (SQS), Mailpit, LocalStack S3 (optional)
├── .github/workflows/                 ← ci.yml (gates), deploy-staging.yml, deploy-prod.yml
├── apps/
│   ├── ops/                           ← {Brand} Ops (Next.js). R0: shell, admin, audit log
│   ├── web/                           ← {Brand} storefront + customer area (R1; R0 = placeholder + brand smoke page)
│   ├── pro/                           ← {Brand} Pro (R1 placeholder)
│   └── seller/                        ← {Brand} Seller Hub (R1 placeholder)
├── services/
│   ├── identity/                      ← Identity & Accounts
│   ├── payments/                      ← Payments & Ledger
│   ├── comms/                         ← Communications (+ its workers)
│   ├── core-api/                      ← modules/: templates (R0); crm, catalogue, pricing, commerce, projects, vendors, logistics, support, scheduling, growth (R1)
│   ├── search/                        ← contract + indexer skeleton only in R0 (not deployed)
│   └── workers/                       ← outbox publishers, analytics emitter, reconciliation job
├── packages/
│   ├── brand-config/                  ← @brand/config: names, legal entity, senders, domains (Zod-validated)
│   ├── design-tokens/                 ← @brand/tokens: seed values → CSS vars + TS theme
│   ├── ui/                            ← @brand/ui: components + designed states (Storybook)
│   ├── contracts/                     ← @platform/contracts: Zod schemas, OpenAPI docs, generated clients, event schemas
│   ├── kernel/                        ← @platform/kernel: Money, ids, errors, Result, clock, structured logger
│   ├── db-kit/                        ← @platform/db-kit: Drizzle setup, per-service schema/role helpers, migration runner, test DB
│   ├── outbox/                        ← @platform/outbox: outbox table, publisher, consumer with retries + DLQ
│   ├── authz/                         ← @platform/authz: principal, permission registry, Fastify guard, deny-by-default plugin, route-coverage test helper
│   ├── http/                          ← @platform/http: Fastify app factory (zod provider, OpenAPI, error envelope, request id, OTel, rate limit)
│   ├── analytics/                     ← @platform/analytics: event envelope + emitter
│   └── testing/                       ← @platform/testing: Testcontainers, factories, fake clock, mock providers
├── infra/
│   ├── terraform/
│   │   ├── modules/                   ← org-account, network, ecs-service, rds, redis, s3-cdn, ses, sqs, secrets, waf, github-oidc, observability
│   │   └── envs/{shared,dev,staging,prod}/
│   └── docs/                          ← runbooks: bootstrap accounts, rotate secrets, restore from PITR
└── docs/
    ├── adr/                           ← ADR-0001 … (decisions in §2 become ADRs when accepted)
    └── runbooks/
```

Naming: packages are `@brand/*` (brand-dependent) or `@platform/*` (brand-independent). Services and apps are private workspace packages named by folder: `@svc/<folder>` and `@app/<folder>`; they are never imported (ADR-0001).

---

## 5. Cross-cutting mechanisms

How each PRD §14.3 rule becomes a mechanism a CI job can fail on.

### 5.1 Deny-by-default authorization (rule 1)
- Every route declares exactly one of `config.auth`: `{ public: true }`, `{ authenticated: true, kinds? }` or `{ permission, kinds?, orgScoped? }`. `createApp` installs the check before any route; a missing declaration or a permission not in the registry stops the service booting.
- Requests are authorised in `onRequest`, before the body is parsed. No or invalid token → `UNAUTHENTICATED` (401); wrong kind, missing permission or wrong organisation → `FORBIDDEN` (403) with a `reason`; Identity unreachable → `AUTH_UNAVAILABLE` (503). On `orgScoped` routes a user must have the `orgId` path parameter as their active organisation; staff and services rely on the permission.
- Each route's rule is written into its OpenAPI operation (`security: []` for public, `[{ session: [permission] }]` otherwise), so access changes appear in the committed contract diff. `pnpm authz:coverage` boots every service, checks every operation documents a rule, and fails when the public operations differ from `packages/contracts/public-operations.json`, which is updated in the same pull request.
- Permissions are a typed registry in `@platform/authz`; roles are data in Identity (`role → permissions`), seeded for staff roles (`admin`, `finance`, `support`, `ops`) and org roles (`owner`, `member`). Identity expands roles to exact permission strings; checks never match wildcards.

### 5.2 Money and the ledger (rule 2)
- `Money` in `@platform/kernel`: `{ amountPaise: bigint, currency: 'INR' }` with `add/sub/mul/allocate` (largest-remainder allocation for splits), no floats, serialised as a string. GST rounding to the paise per invoice line, documented on the type.
- Every ledger movement is a `journal_entry` with ≥ 2 `postings` that sum to zero, a unique `idempotency_key`, an `effective_at`, a `source` (`{ type, id }`) and an immutable `created_at`. Entries are never updated or deleted; corrections are reversing entries.
- The account chart is data (`ledger_accounts`), seeded from a versioned file; a nightly job asserts trial balance = 0 and alarms otherwise.

### 5.3 Aggregates, state machines, audit (rule 3)
- Each R0 aggregate (user, organisation, membership, session, ledger entry, hold, notification, template version) has an explicit `status` enum and a transition table in code; invalid transitions throw a typed `InvalidTransition` error.
- `audit_log` (same shape in each service schema, from `@platform/db-kit`): actor, action, aggregate, before/after diff (PII-masked), request id, timestamp. Written in the same transaction as the change. The Ops audit viewer (R0-09) reads a projection assembled by `workers`.

### 5.4 OpenAPI-first contracts (rule 4)
- Each service exports its OpenAPI document from Zod route schemas at build time into `packages/contracts/openapi/<service>.json` (committed; CI fails if stale).
- `openapi-typescript` plus a thin fetch wrapper generate `@platform/contracts/clients/<service>`; apps and other services call only through these.
- Contract tests: each service calls its own routes through the generated client in-process (`injectFetch` from `@platform/testing`), so handler drift fails the test; a Prism mock is deferred to consumer tests that need one (ADR-0002).

### 5.5 Outbox, queues, retries, DLQ (rule 5)
- `@platform/outbox`: `outbox_events` table per service schema; `publish(event)` inside the business transaction; `workers` polls with `FOR UPDATE SKIP LOCKED`, publishes to SQS, marks sent. Consumers are idempotent (`consumed_events` keyed by event id). Retries with backoff; after N failures → DLQ; a CloudWatch alarm on DLQ depth > 0.
- Event schemas live in `@platform/contracts/events` (Zod), versioned (`identity.user.created.v1`).

### 5.6 Module boundaries (S14)
- Lint fails CI on: service → service imports; service → another service's `db` folder; app → service; package → service.
- `core-api/modules/<name>` may import other modules only through their `index.ts` public API, so splitting a module out later is mechanical.

### 5.7 Secrets and config (rule 7)
- `env.ts` per service: Zod schema parsed once at startup; missing or malformed → the process exits with a clear message.
- Local: `.env.example` committed, `.env` ignored. Staging/prod: Secrets Manager → ECS task secrets. `gitleaks` in CI and as a pre-commit hook.

### 5.8 CI gates (rule 8)
`ci.yml` runs on every PR, per changed workspace via `turbo --filter=...[origin/main]`:
1. `pnpm lint` (eslint + boundaries + prettier check)
2. `pnpm typecheck`
3. `pnpm test` with coverage; thresholds per package: `kernel`, `authz`, `outbox`, `identity`, `payments` ≥ 80% lines and branches
4. `pnpm contracts:check` (OpenAPI docs fresh, clients regenerated, contract tests)
5. `pnpm authz:coverage`
6. `gitleaks detect`, `pnpm audit --audit-level=high`, `trivy` on built images
7. `pnpm build`

Merges to `main` require all gates green plus one review.

### 5.9 Brand as configuration (PRD §13.3)
- `@brand/config` exports `brand` (product names, legal entity, GSTIN, invoice address, email sender, WhatsApp sender, domains per env) from `brand.config.ts`, validated by Zod. Apps read names at build; services read senders and legal fields at runtime.
- `@brand/tokens` builds CSS variables and a TS theme from about six seed values (primary, neutral, success, warning, danger, font pair); regenerate with `pnpm tokens:build`.
- Assets are referenced by key (`logo.primary`, `favicon`, `app.icon.512`) and resolved to `https://<assets-domain>/brand/<key>`; the bucket is per environment.
- **Rename rehearsal** (R0-16): change the name and seeds, swap assets, redeploy staging, run the smoke suite; the only diff is config and assets.

### 5.10 PII and observability (§16)
- `@platform/kernel/logger`: pino with redaction paths (`phone`, `email`, `otp`, `token`, `address.*`, `gstin`, `bankAccount`); request id and trace id on every line.
- OpenTelemetry SDK in `@platform/http`, exported to X-Ray (or the chosen APM) in AWS and to the console locally. Sentry in every app and service with the same redaction.

---

## 6. Task list

Columns: **ID** · **Task** · **Deliverables** · **Depends on** · **Gated by (§3)** · **Verify** (details in §8) · **Status**.

Service design pages (data model, state machines, API, events, failure modes) govern the Phase B rows and take precedence over the one-line deliverables below where they differ: `docs/design/identity.md` (R0-05), `docs/design/payments-ledger.md` (R0-06), `docs/design/communications.md` (R0-07).

### Phase A — Bootstrap

| ID | Task | Deliverables | Depends on | Gated by | Verify | Status |
|---|---|---|---|---|---|---|
| R0-00 | Repository bootstrap | `git init` in this folder (own repo), pnpm workspace, Turborepo, base tsconfig/eslint/prettier, `.editorconfig`, `.nvmrc` (Node 22 LTS), empty `apps/*`, `services/*`, `packages/*` each with a `package.json`, `CONTRIBUTING.md` (branching, commit format `type: description`), ADR template, `docs/adr/0001-stack.md` from §2 | — | — | `pnpm install && pnpm lint` on a fresh clone | done 2026-10-13 (verified on a clean copy; commit a84ccf4 pushed to the private repository; CI gate arrives with R0-12) |
| R0-01 | Brand config and design tokens | `@brand/config` + Zod schema + placeholder brand; `@brand/tokens` builder (seeds → CSS vars + TS theme); `@brand/ui` with Storybook and the first components: Button, Input, Select, Badge (incl. SLA variants), Card, Table, EmptyState, ErrorState, Skeleton, Toast; Indian number/currency formatter (lakh/crore) in `@platform/kernel` | R0-00 | D1 (not blocking) | `pnpm --filter "@brand/*" test build`; Storybook renders every state; `pnpm tokens:build` is idempotent | done 2026-10-13 (ADR-0014: seeds and asset keys in brand.config.ts, OKLCH token builder with a staleness test, 10 components in one stylesheet, stories run as tests, Storybook 10 build green, formatInrCompact; D1 still open, placeholder brand) |
| R0-02 | Contracts toolchain | `@platform/contracts` layout; Zod → OpenAPI export script; `openapi-typescript` client generation; Prism contract-test harness; `pnpm contracts:check` fails on stale docs; event schema folder with `identity.user.created.v1` as the sample | R0-00 | — | `pnpm contracts:check` green on a sample route | done 2026-10-13 (provider contract tests instead of Prism, see ADR-0002; staleness and drift both verified to fail) |
| R0-03 | Shared kernel and data kit | `@platform/kernel`: `Money`, ids, `Result`, error envelope, clock, logger with redaction. `@platform/db-kit`: Drizzle setup, per-service schema + role SQL, migration runner (`pnpm db:migrate --service=<svc>`), `audit_log` shape, Testcontainers helper. `@platform/outbox` per §5.5. `@platform/http`: Fastify app factory (zod provider, OpenAPI, error envelope, request id, OTel hooks, rate limiter) | R0-00, R0-02 | — | `pnpm --filter "@platform/*" test` ≥ 80% on `kernel` and `outbox`; property test: `Money.allocate` parts always sum to the total | done 2026-10-13 (ADR-0003: own migration runner, logger as server-only subpath, Testcontainers helpers in @platform/testing; OTel tracing moved to R0-13, request id done) |
| R0-04 | Authorization framework | `@platform/authz`: principal types (end user with org memberships; staff with roles), permission registry, Fastify plugin that refuses to boot on undeclared routes, `authz-coverage` test helper, org-scope helper (`org_id` must match a principal membership) | R0-03 | — | `pnpm authz:coverage` on a sample service: one undeclared route → non-zero exit | done 2026-10-13 (both failure paths of authz:coverage verified; rules documented in OpenAPI; see plan §5.1) |
| R0-14 | Local development stack | `docker-compose.yml` (Postgres 16, Redis 7, ElasticMQ, Mailpit, optional LocalStack S3), `pnpm dev` (Turbo runs all services + ops app), `pnpm db:reset` (all schemas + seeds), seed with a staff admin + demo org, `README.md` quick start | R0-03 | — | Fresh clone → `pnpm install && docker compose up -d && pnpm db:reset && pnpm dev` → Ops login page loads | done locally 2026-10-13: compose (Postgres, Redis, ElasticMQ with DLQ, Mailpit, mock OIDC IdP, optional LocalStack; host ports overridable in .env), `pnpm db:reset` with staff, demo customer and vendor org, service clients, chart and templates, `pnpm dev` via Turbo, `pnpm smoke --env=local` green end to end (staff OIDC sign-in, capture, customer email in Mailpit, release, payout, vendor email), README. Ops login page loads (verified 2026-10-13); done locally |

### Phase B — Foundation services (parallel after Phase A)

| ID | Task | Deliverables | Depends on | Gated by | Verify | Status |
|---|---|---|---|---|---|---|
| R0-05 | Identity & Accounts service | Schema: `users`, `identities` (phone/email, verified), `otp_challenges` (hashed code, attempt cap, expiry), `sessions` (Redis-backed opaque tokens + Postgres record), `organisations`, `memberships` (role), `roles`, `role_permissions`, `addresses`, `legacy_subject` (D2 default). Endpoints: request OTP, verify OTP, me, switch org, list/revoke sessions, org CRUD (owner), invite member, address CRUD, staff OIDC login (Google Workspace first), internal `introspect` for other services. Events: `user.created`, `membership.changed`, `session.revoked`. OTP rate limits (per phone, per IP) and attempt caps. Audit log on every mutation | R0-02, R0-03, R0-04 | D2 | ≥ 80% coverage; `authz:coverage` green; e2e: OTP login → me → switch org; 100 OTP requests/min from one IP → 429 after the cap | done 2026-10-13 (5 slices: OTP login and sessions, service tokens and introspection, organisations and addresses, staff OIDC and admin, consents/step-up/contacts/legacy import; 90 tests; ADR-0004 to ADR-0006) |
| R0-06 | Payments & Ledger service | Schema: `ledger_accounts` (chart seeded from `chart.v1.json`, accounts per D4 incl. TDS 194-O, GST TCS, s.9(5) GST, funds-at-PA, funds-at-escrow-bank), `journal_entries`, `postings`, `holds` (`requested → held → released / refunded / disputed`, each a settlement instruction to the custody partner with the partner's reference), `customer_balances` (read-only view of open holds and pending refunds; **no spendable balance**, D12), `payment_intents`, `payouts` (skeleton with TDS/TCS withholding lines), `provider_events` (raw webhook store), `settlement_reports` (imported from the PA), `reconciliation_runs` (ledger vs PA settlement report, daily). Endpoints: create entry (idempotent), get balance, create/release/refund hold, create payment intent, provider webhook, import settlement report, trigger reconciliation. `PaymentProvider` interface (`createPaymentIntent`, `transfer`, `holdTransfer`, `releaseTransfer`, `refund`, `onboardSubMerchant`, `fetchSettlementReport`) with `RazorpayProvider` (sandbox, Route) and `MockProvider`; `EscrowBankProvider` interface stubbed for D11; webhook signature verification; nightly trial-balance job in `workers`. Events: `ledger.entry.posted`, `hold.released`, `payment.captured`, `payout.settled` | R0-02, R0-03, R0-04 | D4, D5, D10, D11, D12 | ≥ 80% coverage incl. branches on the state machine; property test: postings always sum to zero; idempotency: same key twice → one entry; reconciliation test: ledger matches a fixture settlement report; Razorpay test-mode e2e behind a CI secret (skipped when absent) | done locally 2026-10-13 (4 slices, ADR-0009 to ADR-0012: ledger core; intents, holds, refunds, disputes, webhooks; releases, payouts, auto-release, sub-merchants; Razorpay adapter, settlement import, reconciliation with daily I1/I4/I7 checks; 82 tests, 81% branches). Staging verify waits on R0-11/R0-12; Razorpay test-mode run waits on test keys as a CI secret |
| R0-07 | Communications service | Schema: `message_templates` (versioned, per channel, with a variables schema), `preferences` (per user, per category), `notifications` (requested → sent → delivered / failed), `channel_deliveries`. Consumers for `identity.*`, `ledger.*`, `hold.*` events → render template → dispatch. Channels: `SesEmailChannel` (live), `WhatsAppChannel` + `SmsChannel` behind an interface with `MockChannel` (provider chosen in R1 procurement), push stubbed. Deep links from `@brand/config` domains. Endpoints: list my notifications, mark read, preferences, admin template CRUD (via the Templates module). Suppression when preference = off, except transactional/security categories | R0-03, R0-04, R0-08 | — | ≥ 80% on dispatcher and state machine; integration: post a ledger entry → email arrives in Mailpit from the brand sender; DLQ test: failing channel → retry → DLQ → alarm metric | done locally 2026-10-13 (2 slices, ADR-0008 and ADR-0013: direct send, template copy, suppression, preferences; event-driven notifications for payments events with backoff, DLQ signal (event + DeliveryFailed metric), SES status via verified SNS, in-app list, local SMTP to Mailpit; 43 tests, 82% branches). Mailpit check verified 2026-10-13 by `pnpm smoke --env=local`; SQS DLQ alarm lands with R0-11/R0-13 |
| R0-08 | Templates module (`core-api`) | `core-api` service skeleton with the module convention (§5.6). `templates` module: `templates`, `template_versions` (immutable), ownership `platform / organisation / personal`, type registry (`message`, `quote`, `contract`, `checklist`, `plan`, `macro`, `catalogue-upload`, `boq`, `board`, `view`), share within org, publish/unpublish. Endpoints: CRUD, versions, variables schema per type. Only `message` is used in R0; the other types are registered so R1 adds renderers, not models | R0-03, R0-04 | — | ≥ 80%; e2e: create → publish v1 → edit → publish v2 → v1 still renders | done 2026-10-13 (core-api with module entry-point lint, Templates module, @platform/templating, 11 seeded message templates; ADR-0007) |

### Phase C — Apps and pipeline

| ID | Task | Deliverables | Depends on | Gated by | Verify | Status |
|---|---|---|---|---|---|---|
| R0-09 | Ops shell | `apps/ops` (Next.js): staff OIDC login, session handling, left nav from a module registry, **work-queue list primitive** (columns, SLA badge, saved-filter stub, keyboard shortcuts `j/k/enter`), global search box (stub returning users/orgs), Admin: staff list + role assignment, configuration viewer (brand, fee placeholders), **audit-log viewer** with filters; designed empty/loading/error states; `axe` checks in Playwright | R0-01, R0-05, R0-08 | — | Playwright: login as admin → assign role → audit row appears; axe: zero serious violations; Lighthouse CI accessibility ≥ 95 | done locally 2026-10-13 (ADR-0015: Next.js 15 server-rendered shell, httpOnly staff session via Identity OIDC hand-off, module registry, work-queue primitive over real reconciliation breaks with SLA and j/k/Enter, search stub, staff role assignment, config viewer, audit viewer with filters; Playwright 5/5 with zero serious axe violations; Lighthouse accessibility 100 on every page). Staff list readable by staff:manage holders |
| R0-10 | Analytics pipeline | `@platform/analytics` event envelope (`event, actor, org, props, at, request_id`); emitter from outbox events + explicit app events; sink interface: local JSONL file, AWS Kinesis Firehose → S3 (`s3://<lake>/events/dt=…`); Athena table with partition projection; one KPI query (daily active staff) saved; PII policy: no raw phone/email in events (hashed ids only) | R0-03, R0-11 | — | Local: login event → JSONL; staging: event visible in Athena within 15 min | in_progress Claude Code 2026-10-13. Done locally (ADR-0016): envelope with PII guard, allow-listed domain-event mapping, workers consumer and POST /v1/events, JSONL and Firehose sinks, Athena DDL with partition projection, daily-active-staff query; local Verify passed (staff sign-in in .local/analytics JSONL). Left: staging Athena check after R0-11 |
| R0-13 | Observability baseline | OTel in `@platform/http` and workers, trace propagation over SQS, X-Ray (or chosen APM) exporter; Sentry in every app/service with release tagging from CI; CloudWatch dashboards per service; alarms: p95 latency, 5xx rate, DLQ depth, outbox lag, OTP failure spike, trial-balance failure; alarm routing in staging = owner email | R0-03, R0-11 | — | Force a DLQ message in staging → alarm within 5 min; one trace spans identity → comms via an event | in_progress Claude Code 2026-10-13. Done in code (ADR-0018): @platform/telemetry (OTel with X-Ray ids, OTLP export, undici client spans, Sentry errors-only with no personal data), server spans in @platform/http, trace context carried in event envelopes and continued by consumers, Ops server errors to Sentry, EMF metrics for outbox lag, OTP failures, trial-balance failure and delivery failures; local Jaeger shows Payments→Comms through an event and Comms→Identity over HTTP. ADOT sidecar, dashboards and alarms written in Terraform (R0-11, not yet applied). Left: staging Verify |
| R0-15 | Security baseline | `gitleaks` pre-commit + CI; `pnpm audit` and `trivy` in CI; WAF managed rules + rate limits on `/otp/*` and `/auth/*`; security headers in `@platform/http` and Next.js; Renovate with weekly grouped PRs; one-page STRIDE threat model each for Identity and Ledger; ASVS L2 checklist in `docs/` with R0 items ticked | R0-05, R0-06, R0-11 | — | CI fails on a planted secret; burst to `/otp/request` → 429 at the edge | in_progress Claude Code 2026-10-13. Done in the repository (ADR-0017): security headers on every API response and a nonce CSP plus headers in Ops (e2e-checked, production build), gitleaks config and pre-commit hook (history clean; planted secret fails the scan), Renovate weekly grouped, `pnpm audit --prod` clean with PostCSS and Handlebars overrides, STRIDE models for Identity and Ledger, ASVS L2 checklist. WAF managed rules and rate limits written in Terraform (R0-11, not yet applied). Left: CI scans and Trivy (R0-12), edge 429 Verify on staging |

### Phase D — Cloud (starts day 1, in parallel)

| ID | Task | Deliverables | Depends on | Gated by | Verify | Status |
|---|---|---|---|---|---|---|
| R0-11 | AWS accounts and Terraform | Organizations with `shared` (ECR, CI logs, Terraform state), `dev`, `staging`, `prod`; SCPs (region lock to `ap-south-1`/`ap-south-2`, no root usage); Terraform modules from §4; `envs/staging` fully applied: VPC, ALB, ECS cluster, RDS + Proxy, ElastiCache, SQS + DLQs, EventBridge bus, S3 (assets, lake, backups) + CloudFront, SES identity (production access requested), Secrets Manager, KMS, WAF, GitHub OIDC role; `envs/prod` written but **not applied**; runbooks: bootstrap, rotate, restore | — | — | `terraform plan` clean on staging after apply; `aws sts get-caller-identity` via OIDC from a GitHub Action; RDS PITR ≥ 14 days confirmed | in_progress Claude Code 2026-10-13. Written and validated, not applied (ADR-0019): 15 modules plus the `platform` composition; `envs/management`, `shared`, `staging`, `prod` (`dev` documented as optional); `terraform validate` passes on every root and Trivy finds no HIGH or CRITICAL issue. A `tools` task creates or rotates database roles and Identity clients straight into Secrets Manager (scripts checked against Postgres and LocalStack); runbooks in `infra/docs/` (bootstrap, rotate-secrets, restore-pitr). Deviations: rolling ECS deploys with circuit breaker plus smoke-test rollback instead of CodeDeploy; EventBridge bus reserved for R1. Left: first apply and the three Verify checks, which wait on owner approval to apply to AWS |
| R0-12 | CI/CD | `ci.yml` gates (§5.8); `deploy-staging.yml`: build images per changed service → ECR (`shared`) → ECS blue/green via CodeDeploy, DB migrations as a pre-deploy ECS task, Next.js apps to ECS (or Amplify, decided in ADR-0002), smoke test after deploy with rollback on failure; `deploy-prod.yml` with a manual-approval environment (unused in R0); Turbo remote cache | R0-00, R0-11 | — | A merge deploys staging in < 15 min and the smoke suite passes; a failed smoke test rolls back | in_progress Claude Code 2026-10-13. Written and checked locally (ADR-0019, ADR-0020): `ci.yml` with every §5.8 gate plus the smoke suite and Ops e2e on the local stack; ARM64 images per deployable, Trivy-scanned and pushed to ECR on main; `deploy-staging.yml` after a green CI run and a manual `deploy-prod.yml` behind the `prod` environment, both through `deploy.yml` (register, migrate, roll out with circuit breaker, smoke check, roll back). Services are bundled by esbuild into ~410 MB images that scan clean (were 1.8 GB). Local checks: all seven images build; the smoke suite passes against the bundles; Identity and Ops containers serve; the rollback test passes; actionlint is clean. Turbo remote cache reads `TURBO_TOKEN`/`TURBO_TEAM` when set. Deviations: rolling deploys instead of CodeDeploy (ADR-0019); no Lighthouse CI gate in R0 (axe covers accessibility). Left: first run on GitHub and the staging Verify, after R0-11's apply |

### Phase E — Exit

| ID | Task | Deliverables | Depends on | Gated by | Verify | Status |
|---|---|---|---|---|---|---|
| R0-16 | R0 exit gate | Staging smoke suite (`pnpm smoke --env=staging`): OTP login, staff OIDC login, create org + invite, post ledger entry + hold + release, notification received (SES to a test inbox), audit row visible in Ops, analytics event in Athena. **Rename rehearsal** per §5.9. Coverage report archived. ADRs accepted. D2/D4/D5 recorded as decided in PRD §20.3. R1 kickoff note: which R0 hooks each R1 epic uses | All | D2, D4, D5 | Smoke suite green on two consecutive days; rename diff touches only `brand.config.ts`, token seeds and assets | in_progress Claude Code 2026-10-13. Done (`docs/r0-exit-gate.md`): rename rehearsed locally (diff is `brand.config.ts` plus the two generated token files; smoke and Ops e2e pass under the new name; two hard-coded names found and fixed); coverage archived (19/19 suites, 424 tests, every package ≥ 80%; Identity's branch gap from R0-09 closed) and kept per CI run; ADR-0001 to ADR-0020 accepted; D2/D4/D5 recorded in PRD §20.3; R1 kickoff note in `docs/r1-kickoff.md`. `pnpm smoke --env=staging` written on staging-only test hooks the owner chose (ADR-0021: OTP test contacts, secret-guarded staff test sign-in, one `smoke` secret) and run by every staging deploy, which rolls back if it fails; checked locally up to the SES step. Owner chose a manual Razorpay test payment per release (`docs/r0-exit-gate.md`); staging runs the mock aggregator until Razorpay test keys exist. Left: staging apply, two green days, the rename on staging |

---

## 7. Phases and critical path

```
Phase A (bootstrap)      R0-00 → R0-02 → R0-03 → R0-04
                            └──→ R0-01                 R0-14 (after R0-03)
Phase B (services)       R0-05 │ R0-06 │ R0-08 → R0-07      (all after A; parallel)
Phase C (apps/pipeline)  R0-09 (R0-01,05,08)  R0-10 (R0-11)  R0-13 (R0-11)  R0-15 (05,06,11)
Phase D (cloud)          R0-11 ──────────────→ R0-12          (starts day 1)
Phase E                  R0-16 (everything)
```

**Critical path:** R0-00 → R0-02 → R0-03 → R0-04 → R0-05 → R0-09 → R0-16, with R0-11 → R0-12 running alongside and landing before R0-16.

**Parallelism:** one engineer each on (a) kernel/contracts/authz then Identity, (b) Ledger, (c) Terraform/CI, (d) brand/tokens/UI then Ops shell; Comms + Templates go to whoever finishes first. With a single engineer, follow the critical path and do R0-11 while waiting on reviews.

**Sequencing rules**
- No service code before R0-03 and R0-04 merge: the authz plugin and the db kit shape every route and table.
- No Phase B schema is frozen (migration 0001 merged to `main`) until the gating decision in §3 is confirmed by the owner or its default explicitly accepted.
- `prod` is never applied in R0; the workspace exists so R1 can enable it with a plan review.

Timelines are set at kickoff per PRD §18. As a sizing aid only: the critical path is roughly 6–8 engineer-weeks, plus 3–4 for cloud, which can overlap.

---

## 8. Definition of done and verify commands

A task is `done` when all of these hold:

1. Code merged to `main` with every §5.8 gate green.
2. Unit + integration tests present; coverage threshold met where the task sets one; e2e where the row names one.
3. OpenAPI doc and generated client committed (services) and `pnpm contracts:check` green.
4. `pnpm authz:coverage` green (services).
5. Deployed to staging by `deploy-staging.yml` and the row's **Verify** check performed there (Phase B onward).
6. ADR written if the task made a decision not already in §2.
7. The row's **Status** updated with the date.

Workspace commands (defined in R0-00, used throughout):

```
pnpm install                 # workspace install
pnpm dev                     # all services + ops app locally (docker compose must be up)
pnpm db:reset                # drop + migrate + seed every service schema (local only)
pnpm db:migrate --service=X  # run one service's migrations
pnpm lint                    # eslint + boundaries + prettier
pnpm typecheck
pnpm test                    # vitest across workspaces, coverage on
pnpm test:e2e                # playwright (ops app) against the local stack
pnpm contracts:check         # OpenAPI docs fresh, clients regenerated, contract tests
pnpm authz:coverage          # every route declares auth
pnpm tokens:build            # regenerate tokens from seeds
pnpm smoke --env=staging     # R0-16 smoke suite
```

---

## 9. Environments and the staging gate

| Env | Where | Data | Who deploys | Purpose |
|---|---|---|---|---|
| local | docker compose | seeds | developer | daily work |
| dev | AWS `dev` account (optional in R0; skip to save cost) | seeds | CI on branch opt-in | integration against real AWS services |
| staging | AWS `staging` account | seeds + synthetic test accounts; Razorpay test mode; SES to a test inbox | CI on merge to `main` | R0 exit gate; R1 UAT |
| prod | AWS `prod` account | real | CI with manual approval | **not applied in R0** |

Staging mirrors the prod topology at small sizes. Single-AZ RDS is acceptable in staging to save cost; Multi-AZ is required in prod per §15.2.

---

## 10. Explicitly not in R0

- Any storefront, catalogue, search index, cart or checkout (R1).
- Projects, quotes, contracts, milestones, Pro or Seller Hub screens (R1).
- Pricing, commission, GST/TDS **formulas** (R1 Pricing; R0 only has ledger accounts for them).
- Escrow policy enforcement (dispute freeze, milestone sequencing) and payout scheduling: R1 Projects/Finance on top of the R0 hold primitives. The rules themselves are decided (D5).
- Cash on delivery: dropped from R1 (PA escrow may not be used for COD).
- Bank escrow for large projects (D11): R2.
- WhatsApp/SMS **provider** integration (R0 ships the channel interface + mock; provider chosen in R1 procurement).
- Native apps, Hindi/Kannada, multi-city, AI features, CMS integration, marketing automation.
- Moving users from another system (D2; withdrawn 2026-10-21: there are none, and the `legacy_subject` hook was dropped).
- Applying the `prod` Terraform workspace.

---

## 11. Risks specific to R0

| Risk | Mitigation |
|---|---|
| Ledger account chart changes after D4/D5 are decided | Chart is seeded from a versioned file; a v2 seed adds accounts, never renames; R0-06 primitives stay policy-free |
| Identity model bakes in a migration assumption before D2 | `legacy_subject` is the only migration hook; no shim code in R0; decision recorded before schema freeze |
| AWS account bootstrap blocks on org/billing approvals | Start R0-11 on day 1; everything in Phases A–C works locally without AWS |
| SES stays in sandbox (production access takes days) | Request access during R0-11; the smoke suite uses verified test inboxes until then |
| Razorpay sandbox differs from live (webhook retries, signatures) | Provider behind an interface with one contract test suite that both `Mock` and `Razorpay` adapters must pass |
| Platform drifts into holding customer money itself (regulated PA activity, ₹15–25 crore net worth, cannot co-exist with a marketplace) | Design rule: no platform bank account ever receives customer funds except the platform's own commission/fee settlements; every hold is a settlement instruction to the PA or escrow bank; daily reconciliation against partner reports (compliance note §2.1) |
| Chosen PA refuses or delays split-settlement access under the post-Sept-2025 criteria (turnover, payer-payee transparency) | Procure two PA quotes plus one escrow-as-a-service quote in R0-11; keep the provider interface partner-agnostic (D11) |
| Wallet-like features (refund to wallet, sample credit, points) built as stored value and later found to be a regulated PPI | D12: discounts and coupons only; `customer_balances` is read-only in R0; PRD edits listed in compliance note §3 |
| Over-building the Ops shell before R1 modules exist | The shell holds only the work-queue primitive, admin and audit viewer; the module registry stays empty until R1 |
| "Strict boundaries from day one" eroded by convenience imports | Boundary lint is a CI gate from R0-00; exceptions require an ADR |
| Single-engineer bottleneck on the critical path | Phase D is independent; Phase B services are independent of each other once A lands |
