# R1 kickoff: what each epic builds on

The R1 tasks themselves are in `R1_IMPLEMENTATION_PLAN.md`. R0 built the platform that R1's epics plug into (R0-16, `R0_IMPLEMENTATION_PLAN.md`). This note maps each R1 epic from PRD §18 to the R0 pieces it uses, then lists what R1 must decide or build first. "Hook" means an API, event, module or package that exists and is tested today.

**Launch order (owner, 2026-10-13).** R1 now ships in two waves, demand first (D16 in `R1_IMPLEMENTATION_PLAN.md`). The services journey, Pro and the Ops pieces below come first, in one city. The storefront and Seller Hub open in Wave 2. The hooks are the same either way.

## The hooks

| R0 piece | What R1 gets | Where |
|---|---|---|
| Identity | OTP sign-in for customers; staff sign-in through the company IdP; organisations, memberships, invites and roles; consents; addresses; service clients and tokens; `legacy_subject` and the import endpoint (D2) | `services/identity`, ADR-0004 to ADR-0006 |
| Authorisation | The permission registry, per-route permissions, `authz:coverage` in CI | `packages/authz`, ADR-0005 |
| Payments & Ledger | Payment intents; holds as PA settlement instructions (F1–F11); releases with the TDS, TCS and commission breakdown; refunds and disputes; vendor sub-merchants; payouts; settlement import and daily reconciliation; the `PaymentProvider` interface (Razorpay, mock) | `services/payments`, ADR-0009 to ADR-0012 |
| Communications | Template-driven sends over email (live), SMS, WhatsApp and push (mock channels); preferences and suppression; events in, notifications out, with retry and DLQ; an in-app feed | `services/comms`, ADR-0008, ADR-0013 |
| Templates | Versioned templates for every type in PRD §10 (`message`, `quote`, `contract`, `checklist`, `plan`, `macro`, `catalogue_upload`, `boq`, `board`, `view`). Only `message` has a renderer in R0 | `services/core-api/src/modules/templates`, ADR-0007 |
| Events | The outbox to SQS, versioned event contracts, trace context carried in every event | `packages/outbox`, `packages/contracts/src/events` |
| Ops shell | Staff session, navigation, work queues with keyboard flow, global search, audit log, admin and configuration pages | `apps/ops`, ADR-0015 |
| Design system | Tokens from brand seeds; `@brand/ui` components with Storybook | `packages/design-tokens`, `packages/ui`, ADR-0014 |
| Brand configuration | Names, legal entity, senders, domains and assets in one file; rename rehearsed (R0-16) | `packages/brand-config` |
| Analytics | The event envelope with a PII guard; Firehose to S3; Athena with partition projection | `packages/analytics`, `services/workers`, ADR-0016 |
| Platform | Terraform for every environment, CI gates, bundled images, deploy with rollback, observability and alarms, the security baseline | `infra/`, `.github/`, ADR-0017 to ADR-0020 |

## Epic by epic

**Storefront** (catalogue, search, PDP, calculators, cart, checkout, delivery, returns, trade accounts)
- Checkout pays through a payment intent and settles with the seller as a sub-merchant: Payments F1, then F2 on delivery. Returns use refunds.
- Customers sign in with OTP at checkout (Identity). Trade accounts are organisations with memberships.
- Order mails and messages are message templates (Comms).
- Apps start from `apps/web`, an empty shell today, using `@brand/ui` and the tokens.
- **Not in R0:** Catalogue, Search (`services/search` is a stub), Orders, Logistics and Pricing services. These are R1 builds.

**Services journey** (request → inspection → quotes → comparison → contract → escrow milestones)
- Milestone escrow is Payments holds: one milestone funded ahead, release on approval or auto-release after 7 days (D5), and disputes freeze a hold.
- Quotes and contracts are `quote` and `contract` templates. R1 adds their renderers. The model needs no change.
- Inspections use `checklist` templates.
- Status messages come from events, routed through Comms.
- **Not in R0:** the Projects and Vendor Network services. D3 (vendor selection) is needed first.

**Pro** (leads, quote templates, milestones, payouts, profile)
- Vendors are organisations in Identity, onboarded as Razorpay sub-merchants (ADR-0011).
- Payouts and their withholding lines come from Payments, and `payments.payout.settled.v1` drives the "payout sent" message.
- Quote templates come from the Templates module.
- **Not in R0:** leads, which come from the Ops lead inbox below, and the `apps/pro` screens.

**Seller Hub** (onboarding, catalogue upload, inventory, orders, payouts)
- Sellers use the same organisation, sub-merchant and payout path as vendors.
- Catalogue upload has a `catalogue_upload` template type.
- **Not in R0:** Catalogue and inventory services, and the `apps/seller` screens. D6 (store model) shapes Catalogue.

**Ops** (lead inbox, presales, projects, vendors, catalogue, orders, finance, support, admin, field inspections)
- Each area is a new route group in the shell: work queue, search, audit and permissions are already there.
- Finance already has reconciliation runs, breaks and settlement import as APIs. R1 adds their screens.
- Support macros are `macro` templates.
- Messages to customers go through Comms with audit.
- **Not in R0:** the lead inbox (needs the WhatsApp provider), ticketing, and the field-mode offline app.

## Decide or build before R1 starts

1. **Staging exit gate (R0-16).** Apply staging (R0-11) and wire CI (R0-12). The staging smoke suite and its test hooks are built (ADR-0021). It then has to be green on two consecutive days. Staging runs the mock aggregator until Razorpay test keys arrive. After that, each release gets one manual Razorpay test payment (`docs/r0-exit-gate.md`).
2. **D2 cut-over:** a compatibility shim or a big-bang cut-over from users-micro, before migrating real users.
3. **D3, D6, D9**, needed by the journeys above. **D1** (the name) only before marketing.
4. **Providers:**
   - The PA contract with Razorpay or another aggregator (D11): the hold duration and the access criteria, in writing.
   - The WhatsApp and SMS providers.
   - SES production access.
5. **Platform follow-ups recorded in ADRs:**
   - Versioned keys for Identity's and Comms' HMAC and data keys (ADR-0019).
   - Protecting the images prod runs from ECR expiry (ADR-0020).
   - JWKS with a next key, so signing-key rotation does not sign everyone out (`infra/docs/rotate-secrets.md`).
