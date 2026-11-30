# Security and compliance

How the platform protects accounts, data and money, and how it meets Indian law on payments,
tax, data protection and marketplaces. The controls are summarised here with links to the
designs, threat models and runbooks that hold the detail.

## Authentication

| Who | How | Protections |
|---|---|---|
| Customers, trade buyers, sellers | One-time codes by SMS, WhatsApp or email; opaque session tokens stored as SHA-256 hashes | 30-second cooldown, 5 codes per 15 minutes per contact, 20 per hour per address; a new code voids earlier ones; codes bound to their challenge by HMAC; sessions 30 days sliding, 180 days absolute; a fresh code (step-up) for sensitive actions such as downloading or erasing one's data |
| Staff | OIDC with PKCE at the company IdP; staff provisioned by email first | MFA required from the IdP's `amr` claim (`STAFF_SSO_REQUIRE_MFA`); allowed email domains; sessions 12 hours idle, 24 hours absolute |
| Services | Client credentials for 15-minute ES256 JWTs from Identity, verified against its JWKS | One client per service with only the permissions it needs |
| Sellers' systems | Organisation-scoped API keys; outgoing webhooks signed with HMAC | Keys cannot reach routes scoped to other organisations |

The WAF adds per-address rate limits on the sign-in routes. References:
[ADR-0004](../../adr/0004-identity-sessions-and-otp.md),
[ADR-0005](../../adr/0005-service-authentication.md),
[ADR-0006](../../adr/0006-staff-sign-in.md),
[threat-model-identity.md](../../security/threat-model-identity.md).

## Authorization and its coverage check

- **Deny by default.** Every route declares `public`, `authenticated` or a named permission, and
  `orgScoped` when it acts on an organisation. A service with an undeclared route does not start
  (`packages/authz`).
- **One permission registry** (`packages/authz/src/permissions.ts`) and roles defined in code
  (`services/identity/src/roles.ts`). Staff can be limited to cities.
- **Coverage is checked in CI.** `pnpm authz:coverage` boots every service, reads every
  operation and fails if one lacks a rule or a public operation is missing from the reviewed list
  in `packages/contracts/public-operations.json`.
- **Isolation tests.** Organisation-scoped routes are tested so one organisation cannot read or
  change another's records; data exports are tested so a second person's rows never appear.
- **Maker-checker.** Manual ledger entries, statutory and legal settings, rule packs,
  configuration packages and provider activations need a second staff member to approve; nobody
  approves their own proposal.
- **The database enforces service boundaries.** Each service's role can reach only its own schema
  ([ADR-0003](../../adr/0003-database-isolation-and-migrations.md)).

## Data protection (DPDP Act 2023 and Rules 2025)

| Requirement | How the platform meets it | Reference |
|---|---|---|
| Notice and consent | Versioned notices; consents recorded with the notice version; cookie lifetimes stated in the privacy notice and held as dated settings; consent and opt-outs for marketing messages | [compliance.md](../../design/compliance.md), [messaging-consent.md](../../design/messaging-consent.md) |
| Adults only | An account requires a declaration that the person is 18 or over, kept with the consent | [dpdp-loose-ends.md](../../design/dpdp-loose-ends.md) |
| Access and erasure | Self-service download and erasure from the customer's account. Each service and module contributes its part; erasure waits while there is open business and keeps only what law requires, under recorded holds; amounts never change | [data-rights.md](../../design/data-rights.md) |
| Grievances | A named grievance officer (a brand setting) and a tracked grievance queue with deadlines | [support.md](../../design/support.md) |
| Minimisation and masking | Logs, audit diffs and error reports mask personal data (`maskPii`, `scrubError`); analytics events carry no personal data; AI inputs are redacted | [ADR-0023](../../adr/0023-safe-errors-idempotency-and-the-inbox.md), [ADR-0016](../../adr/0016-analytics-pipeline.md) |
| Security at rest | RDS and S3 encrypted with a customer-managed KMS key; contact details and other sensitive fields sealed with AES-256-GCM and found through keyed hashes (`packages/db-kit/src/sealing.ts`) | [ADR-0004](../../adr/0004-identity-sessions-and-otp.md) |
| Retention | Retention periods are settings within legal bounds (`packages/kernel/src/retention-bounds.ts`); sweeps delete expired media and records | [media.md](../../design/media.md) |
| Breaches | A breach register in Ops with the Board's 72-hour report clock and notices to each person; CERT-In's 6-hour report is a runbook step | [personal-data-breach.md](../../runbooks/personal-data-breach.md) |

## Payments and escrow

- **The platform never holds customer money.** Payments are collected by an RBI-authorised
  payment aggregator and settled to sellers onboarded as linked sub-merchants. The platform instructs holds, releases and refunds and keeps the ledger.
  The legal analysis is in
  [PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md](../../../PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md).
- **The ledger cannot be tampered with.** The database rejects unbalanced entries and any change
  to a posted entry; corrections are reversals; manual entries are maker-checker
  ([ADR-0009](../../adr/0009-ledger-invariants-in-the-database.md),
  [threat-model-ledger.md](../../security/threat-model-ledger.md)).
- **Reconciliation.** Settlements from the aggregator are matched to the ledger daily; breaks
  raise alerts and the trial-balance alarm pages on-call
  ([ADR-0012](../../adr/0012-razorpay-settlements-and-reconciliation.md)).
- **Webhooks** are verified by signature and handled idempotently.
- **No card data** touches the platform: card entry happens on the aggregator's side.

## Tax (GST, TDS, TCS)

- GST, e-commerce TCS (CGST s.52), TDS under s.194-O and output GST under s.9(5) are computed on
  the server by one pricing module, stored as an immutable snapshot on each order, and posted to
  their own ledger accounts.
- Rates and thresholds come from dated settings and yearly rule packs, so an issued document
  keeps the rate it was issued with ([configuration.md](configuration.md#rule-packs)).
- Invoices, credit and debit notes follow GST numbering rules; e-invoices get their IRN through a
  GSP; e-way bill rules apply to goods movements.
- Designs: [invoices-and-tax.md](../../design/invoices-and-tax.md),
  [gst-documents.md](../../design/gst-documents.md),
  [gst-services.md](../../design/gst-services.md),
  [seller-invoicing.md](../../design/seller-invoicing.md). The full checklist of Indian obligations
  and where each is met: [compliance-checklist.md](../../compliance-checklist.md).

## Marketplace rules

Consumer Protection (E-Commerce) Rules, intermediary takedowns, MSME payment terms, RERA and BIS
listings each have a design note:
[consumer-protection-2026.md](../../design/consumer-protection-2026.md),
[intermediary-takedowns.md](../../design/intermediary-takedowns.md),
[msme-payments.md](../../design/msme-payments.md),
[bis-rera-listings.md](../../design/bis-rera-listings.md).

## Audit

Every service writes an audit row (actor, action, aggregate, masked before and after, request
id) in the same transaction as each change (`packages/db-kit/src/audit.ts`). Rows are never
updated. Ops can read the trail; data-rights and breach records audit ids, kinds and counts, never
personal data.

## Secrets

- No secret is in the repository. gitleaks runs in the pre-commit hook and in CI
  (`.gitleaks.toml`).
- In AWS every secret is in Secrets Manager, encrypted with the environment's KMS key, injected
  into tasks by ECS; provider secrets are read by name and never returned by any API.
- CI reaches AWS by OIDC role assumption; there are no long-lived keys.
- The RDS master password is managed and rotated by RDS. Rotation steps for the rest, and the keys
  that cannot be rotated yet, are in [rotate-secrets.md](../../../infra/docs/rotate-secrets.md).
- Production refuses development-only settings: mock providers, log-only senders, secrets from
  environment variables.

## Application security

- **Headers.** APIs send a deny-all CSP, HSTS, `nosniff`, `X-Frame-Options: DENY` and
  `Cache-Control: no-store`; the apps use a per-request nonce CSP with `strict-dynamic`
  ([ADR-0017](../../adr/0017-security-baseline.md)).
- **Input.** Every request and response is validated by Zod schemas; unexpected errors return
  `INTERNAL` without details.
- **Templates.** Message templates use restricted Handlebars (no partials, known helpers only,
  escaped HTML).
- **Uploads.** Media goes to S3 through short-lived presigned URLs with size and type limits.
- **Rate limits.** Per-route limits in the services and per-address limits at the WAF.

## Security testing

| Check | Where |
|---|---|
| Secret scanning | gitleaks, pre-commit and CI |
| Dependency audit | `pnpm audit --prod` in CI; Renovate opens weekly grouped updates (`renovate.json`) |
| Image and infrastructure scanning | Trivy on every image and on the Terraform, in CI |
| Authorization coverage | `pnpm authz:coverage` in CI |
| Threat models | STRIDE models for [Identity](../../security/threat-model-identity.md) and the [ledger](../../security/threat-model-ledger.md) |
| Verification standard | An OWASP ASVS 4.0.3 Level 2 checklist with evidence: [asvs-l2.md](../../security/asvs-l2.md) |
| Security and load review | [security-and-load.md](../../design/security-and-load.md) |

An external penetration test before production is part of the buyer's acceptance
([product-release-readiness.md](../../product-release-readiness.md)).

## Incidents

| Situation | Runbook |
|---|---|
| Running any incident; severity levels and the rules for money | [incident-response.md](../../runbooks/incident-response.md) |
| Personal data exposed, lost or changed | [personal-data-breach.md](../../runbooks/personal-data-breach.md) |
| A compromised staff account, secret or vendor; OTP abuse | [security-incident.md](../../runbooks/security-incident.md) |
| A takedown order from a court, agency or person | [takedown-orders.md](../../runbooks/takedown-orders.md) |
| Alarms and daily checks | [on-call.md](../../runbooks/on-call.md) |

The full list is in the [runbooks index](../../runbooks/README.md).
