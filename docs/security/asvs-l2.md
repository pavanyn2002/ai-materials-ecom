# OWASP ASVS 4.0.3 Level 2: checklist

Two parts: what R0 covered (reviewed 2026-10-13, R0-15), and the R1 review of every Wave 1 app and service ([R1, Wave 1](#r1-wave-1-r1-52), reviewed 2026-10-17, R1-52). Each item says where the evidence lives; an unticked item names its finding or the owner's AWS work. Findings and their fixes: `docs/design/security-and-load.md` §2.

# R0

## V1 Architecture

- [x] 1.1.2 Threat modelling for each design change: STRIDE models for Identity and the Ledger (`docs/security/`); ADRs record decisions.
- [x] 1.2.3 One vetted authentication mechanism: Identity issues opaque sessions and ES256 service JWTs; every service verifies through `@platform/authz` (ADR-0005).
- [x] 1.4.1 Access control enforced at a trusted service layer: deny by default; `authz:coverage` fails CI for any route without a rule.
- [x] 1.5.3 Input validated server-side: Zod schemas on every route, event and config (S7).
- [x] 1.6.2 Secrets not in source: gitleaks in pre-commit and CI; config from the environment, refused when missing.
- [x] 1.14.6 No unsupported client-side technology: none used.
- [ ] 1.9.2 Encrypted service-to-service traffic (TLS inside the VPC): R0-11.

## V2 Authentication

- [x] 2.2.1 Anti-automation: OTP attempt caps, per-contact and per-IP limits (identity tests). Edge WAF limits come in R0-11.
- [x] 2.5.6 Account recovery: the new contact requires step-up on an existing contact (ADR-0006).
- [x] 2.7.2 OTP expiry and single use: 5-minute codes, latest code only, digest stored.
- [x] 2.7.6 OTPs are random and generated server-side.
- [x] 2.8.x Staff authentication: OIDC with PKCE, MFA claim required in production (ADR-0006).
- [ ] 2.2.3 Notify users after authentication changes: `session.new_device` is seeded but not yet routed (ADR-0013).

## V3 Session management

- [x] 3.2.2 Session tokens have at least 128 bits of entropy and are stored hashed.
- [x] 3.3.1 Logout and expiry invalidate the session server-side; revocation is immediate.
- [x] 3.4.1–3.4.3 Cookie attributes: Ops uses `httpOnly`, `Secure` on HTTPS, `SameSite=Lax`, path `/`.
- [x] 3.5.2 Tokens are not sent in URLs: Ops exchanges a one-time hand-off code server-side.

## V4 Access control

- [x] 4.1.1 Server-side enforcement: `@platform/authz` on every route; Ops re-checks per page.
- [x] 4.2.1 Protection against IDOR: owner checks return 404 for other people's records.
- [x] 4.3.1 Admin interfaces use MFA: staff MFA through the IdP.

## V5 Validation, sanitisation and encoding

- [x] 5.1.3 Allow-list input validation (Zod, strict schemas; events strict by version).
- [x] 5.2.x HTML templates escape output: email bodies are HTML-escaped (ADR-0008).
- [x] 5.3.4 Parameterised queries: Drizzle; no string-built SQL; LIKE wildcards escaped in audit and org search.

## V7 Errors and logging

- [x] 7.1.1 No credentials or payment details in logs: pino redaction of the sensitive keys.
- [x] 7.1.3 Security events logged: audit rows for authentication, roles, sessions and money movements.
- [x] 7.4.1 Generic error message with a reference: the error envelope carries a request id; unexpected errors become `INTERNAL`.
- [ ] 7.1.4 Central log retention and alerting: R0-13.

## V8 Data protection

- [x] 8.3.4 Sensitive data identified: `SENSITIVE_KEYS` in the kernel; the compliance note's retention schedule.
- [x] 8.3.1 Sensitive data not in URLs or analytics: analytics PII guard (ADR-0016).
- [ ] 8.3.8 Retention enforcement jobs: comms purges variables at 90 days; the full schedule is R1.

## V9 Communications

- [x] 9.1.1 TLS for clients: HSTS on every API and Ops response; `upgrade-insecure-requests` in the Ops CSP.
- [ ] 9.1.2 TLS configuration (ALB policies): R0-11.

## V10 Malicious code

- [x] 10.3.2 Dependency integrity: lockfile; Renovate weekly; `pnpm audit --prod` gates CI (clean on 2026-10-13); PostCSS and Handlebars pinned to patched versions by override.

## V12 Files and resources

- [x] 12.1.1 Request size limits: webhook bodies capped at 256 KB; Fastify defaults elsewhere.

## V13 API

- [x] 13.1.3 API URLs do not expose secrets.
- [x] 13.2.1 HTTP methods checked by route.
- [x] 13.2.6 Content types enforced: unsupported types return 415.

## V14 Configuration

- [x] 14.2.1 Components up to date: Renovate; audit gate.
- [x] 14.4.x Security headers: APIs send CSP `default-src 'none'`, `nosniff`, `DENY` framing, HSTS and `no-store`. Ops sends a nonce-based CSP with `strict-dynamic`, `frame-ancestors 'none'` and `form-action 'self'`, plus HSTS, COOP and a Permissions-Policy. The Ops e2e suite checks the headers and that no CSP violations occur.
- [ ] 14.1.x Hardened build pipeline and images (Trivy scan): R0-12.

## Accepted findings

| Finding | Why accepted | Revisit |
|---|---|---|
| `braces` 3.0.3 (high, ReDoS) via `eslint-plugin-boundaries` | Dev-only lint dependency; no patched release exists | When a fix ships (Renovate) |
| `esbuild` < 0.25 (moderate) via `drizzle-kit` | Dev-only; only the esbuild dev server is affected, which drizzle-kit does not start | Next drizzle-kit release |

# R1, Wave 1 (R1-52)

Reviewed 2026-10-17 for every Wave 1 app (`web`, `pro`, `ops`, `cms`) and service (`identity`, `core-api` with its R1 modules, `payments`, `comms`, `workers`). The seller app and the search service are Wave 2: R1-62 repeats this review for them. Two reviews ran, one over the apps and one over the services; every High and most Mediums were traced end to end. Finding ids (APP-n, SVC-n) are listed with their fixes in `docs/design/security-and-load.md` §2. R0's ticks above still hold unless a line below says otherwise. A ticked item with a remainder names it, and every remainder is in [R1 accepted findings](#r1-accepted-findings). `ca/` is `services/core-api/src/modules/`.

## V1 Architecture

- [x] 1.4.1 Access control at a trusted layer: `pnpm authz:coverage` passes (29 public operations, all on the allow-list; every `/admin` route names a permission). It proves declarations only; owner predicates were reviewed by hand (V4). All 61 core-api `/v1/orgs/:orgId` routes are `orgScoped`; no staff role or service client holds an `org:*` permission.
- [x] 1.4.4 One mechanism: `@platform/authz`; internal routes are `kinds: ['service']`.
- [x] 1.5.3 Zod on every R1 body; webhooks parse raw bodies after the signature check.
- [x] 1.11.2 / 1.11.3 High-value flows are thread-safe: refunds and payouts are locked across the aggregator call, and a retry reuses a transfer that landed (SVC-3, fixed: `payments/src/releases/payouts.ts`, `holds/refunds.ts`); a quick job's payment is scheduled after its commit, for the vendor re-checked under the lock (SVC-4, fixed: `ca/projects/quick-job-work.ts`); a customer's cancel, a quote, a vendor's capacity and the consultation cap are re-checked under locks; a cancel marks milestones `refunding` before any refund is asked for; the auto-release reads its breakdown under the hold's lock; a settlement import or run takes only a day that is over, one run per day (SVC-23, fixed: `ca/projects/milestones.ts`, `payments/src/releases/releases.ts`, `reconciliation/reconciliation.ts`); a milestone's auto-release is scheduled after its completion commits (`ca/projects/milestone-work.ts`).
- [x] 1.12.2 Uploaded files: private documents are served as downloads with their type pinned (SVC-24, fixed: `ca/media/store.ts`). The media bucket's host off the apps' domain: owner.
- [ ] 1.9.2 TLS inside the VPC: R0-11 (owner).

## V2 Authentication

- [x] 2.2.1 Anti-automation: per-contact and per-challenge caps, and per-IP caps that now count the visitor, not the app's server (SVC-1/APP-1, fixed: `trustProxy` on private hops in `packages/http/src/create-app.ts`; the apps forward their visitor's X-Forwarded-For). A forged SES bounce can no longer stop sign-in emails (SVC-14, fixed). The limits live in each task's memory until they move to Redis, and WAF rate rules on the apps' sign-in posts and the lead form: owner.
- [x] 2.2.1 (ops, cms): staff sign in through the IdP, with the account chooser on every sign-in (APP-5, fixed: `services/identity/src/staff/sso.ts`; only the local mock IdP turns it off, `STAFF_SSO_ACCOUNT_CHOOSER=false`, which production refuses).
- [ ] 2.2.3 Notify after authentication changes: `session.new_device` is still not routed (R0 note stands).
- [x] 2.10.1–2.10.4 Service authentication: 32-byte client secrets stored as SHA-256 and compared in constant time; ES256 service JWTs checked for issuer and audience; least privilege per client (`identity/src/auth/service-clients.ts`), apart from core-api's `payments:tax:read` (SVC-13).

## V3 Session management

- [x] 3.2.1 A new token at every sign-in (web, pro, ops, cms). Login CSRF on the Ops and CMS hand-off (APP-10): accepted.
- [x] 3.3.1 Logout revokes server-side in every app; Ops and Pro sign-out also clear the device's offline queues (APP-4, fixed), and Ops' sign-out refuses another origin (APP-8, fixed). The CMS's sign-out is a GET, and its staff cache keeps a revoked session for up to 30 seconds (APP-8, APP-16): accepted. The IdP's own session on shared devices: owner policy.
- [ ] 3.3.2 Re-authentication period (APP-12, accepted): customer and vendor sessions are 30 days idle and 180 absolute; staff sessions 12 hours idle and 24 absolute.
- [ ] 3.3.4 View and end other sessions (web, pro): the API exists (`/v1/me/sessions`); the screens are R2 (APP-12).
- [x] 3.4.1–3.4.3, 3.4.5 Cookie attributes in every app: httpOnly, Secure in production, SameSite=Lax, path `/`, host-only.
- [ ] 3.4.4 `__Host-` prefix (APP-9): accepted.
- [x] 3.5.2 / 3.2.3 Tokens never in URLs or script storage: httpOnly cookies; Ops and the CMS exchange a one-time hand-off code server-side.

## V4 Access control

- [x] 4.1.1 Server-side re-check on every signed-in page, server action and route handler (`requireCustomer`, `requireVendor`/`apiVendor`, `requireStaff`, the CMS's Identity strategy).
- [x] 4.1.2 / 4.1.5 The APIs enforce the same rules; no app calls a service with a service token for a person.
- [x] 4.2.1 IDOR: owner predicates return 404 (projects, quick jobs, materials orders, tickets, bookings, reviews, rate cards, templates, media, payments `assertCanRead`, push). Over-disclosure: other parties get a photo's stripped variant (SVC-6/APP-3, fixed: `ca/media/service.ts`); a vendor sees the street address only after accepting the invitation, one visit at a time, each reveal audited (SVC-7, fixed: `ca/projects/vendor-jobs.ts`); staff link and dispute only the ticket customer's own work (SVC-19, fixed: `ca/support/service.ts`). Remainder: sellers and quick-job vendors still read the address after an order or job ends (SVC-27).
- [x] 4.2.2 / 13.2.3 CSRF: server actions rely on Next's Origin check; the APIs take bearer tokens only (no cookies, no CORS); the CMS refuses cross-site cookie writes; Pro's route handlers refuse another origin (403) and anything but JSON (415), and Ops' sign-out, uploads and field inspections need Ops' own Origin (APP-8, fixed: `apps/pro/src/lib/same-origin.ts`, `apps/ops/src/lib/same-origin.ts`).
- [x] 4.1.3 Least privilege: KYC files need `network:manage` (SVC-26, fixed); an organisation's invoices need `org:money:read`, and Pro's money files are the owner's (APP-14, fixed); CMS redirects and page deletes need `content:publish` (APP-6, fixed). core-api's client holds only `payments:tax:summary`, and the 194-O and GSTR-8 reports are Finance's alone (SVC-13, fixed: `services/identity/src/auth/service-clients.ts`, `payments/src/routes/invoices.ts`). Accepted: missing `kinds` on some vendor routes and on Payments' ledger reads (SVC-27).
- [x] 4.3.3 Segregation of duties for money: maker and checker differ on manual entries; disputed refunds need two people; a dispute is cleared only by the party that raised it or by Finance, never Support (SVC-2, fixed); a release pays only its scheduled payee (SVC-9, fixed); no one approves a network application they created or submitted, and a release of a disputed milestone or quick job, a cancel that refunds completed work, a materials claim reject and a payout retry each take a second staff member who did not ask for it (SVC-8, fixed: `ca/network/service.ts`, `ca/projects/decisions.ts`, `ca/commerce/claim-decisions.ts`, `payments/src/releases/payouts.ts`).
- [x] 4.3.1 Admin interfaces need MFA: unchanged.

## V5 Validation, sanitisation and encoding

- [x] 5.1.2 Mass assignment: status, amounts, prices, payee and vendor never come from a customer's or vendor's body; database triggers freeze contract and quote terms.
- [x] 5.1.3 Allow-list validation in every action, route handler and route.
- [x] 5.1.4 Typed amounts: positive integers of at most 15 digits stored as bigint; database checks on milestones and holds. Remainder: materials order totals are unbounded (SVC-27).
- [x] 5.1.5 Redirects stay on the site: `safeNext`/`sitePath` in the apps, Identity's exact `returnTo` list, and CMS redirects (APP-6, fixed: same-site paths only, publishers only; `isSitePath` in `packages/contracts/src/content.ts`).
- [x] 5.2.x / 5.3.3 Output encoding: no `dangerouslySetInnerHTML` except JSON-LD, which escapes `<`; CMS rich text through an allow-listed renderer; contract and invoice HTML escaped; Handlebars `strict`, `knownHelpersOnly`.
- [x] 5.2.4 Untrusted schemas: a variables schema an organisation or person wrote may use only vetted patterns and formats, and no `$id`, remote `$ref`, `patternProperties` or `uniqueItems`, at most 16 KB and 16 levels; each schema compiles on its own Ajv instance, with at most 256 validators cached by content (SVC-10, fixed: `packages/templating/src/schema.ts`; `templates.md` T7).
- [x] 5.2.6 / 12.6.1 SSRF: the PDF renderer is offline (JavaScript off, every request aborted); web push goes only to the browsers' push services, checked at registration and again at send (SVC-15, fixed: `comms/src/push.ts`); the SNS certificate and `SubscribeURL` hosts are checked, and the `SubscribeURL` must name our topic (SVC-14, fixed: `comms/src/sns.ts`).
- [x] 5.3.1 Spreadsheet output: the Payments ledger export (SVC-21, fixed: `payments/src/invoices/reports.ts`), Pro's statement (APP-13, fixed: `apps/pro/src/lib/statement.ts`) and Ops' CSVs (`apps/ops/src/lib/csv.ts`) neutralise a leading `= + - @`, tab or CR; Ops' amount columns stay numbers.
- [x] 5.3.4 Parameterised queries (Drizzle); LIKE wildcards escaped.

## V6 / V8 Data protection

- [x] 6.1.1 / 6.1.3 Regulated data encrypted at rest: CRM contacts and Comms thread phones are sealed (AES-256-GCM), and now the network PAN, background-check findings and review notes, with a keyed hash for Ops' exact PAN search (SVC-13, fixed: `ca/network/store.ts`, migration 0043), and Payments' sub-merchant PANs (`PAYMENTS_DATA_KEY`, payments migration 0015), whose request hashes are keyed; raw provider payloads are erased 90 days after receipt (`payments/src/retention.ts`). Every sealer pins the GCM tag length to 16 bytes (SVC-27: `packages/db-kit/src/sealing.ts`, `services/identity/src/crypto.ts`, `services/comms/src/seal.ts`).
- [x] 8.2.1 No caching of signed-in data: service workers cache offline pages and hashed assets only; signed-in pages are dynamic; JSON and CSV are `no-store`.
- [x] 8.2.2 / 8.2.3 Client storage: the offline queues hold an owner and are deleted at sign-out (APP-4, fixed: `apps/pro/src/lib/outbox.ts`, `apps/ops/src/lib/field-outbox.ts`).
- [x] 8.3.1 No personal data in URLs: the sign-in contact moved to a cookie in web and Pro, and Ops sends Sentry the path without its query (APP-11, fixed: `apps/web/src/app/account/sign-in/contact.ts`, `apps/pro/src/app/sign-in/contact.ts`, `apps/ops/src/instrumentation.ts`). Remainder: Ops' search terms stay in its URL (APP-11).
- [x] 8.3.3 Consent tied to the data subject: a background check's subject is the signed-in user; any PAN they give must be a person's and, after consent, issued in their name at the source; only they see the outcome (SVC-16, fixed: `ca/network/checks.ts`, `routes.ts`). A merged lead keeps its first consent time, and every consent is an audit row (SVC-27, fixed: `ca/crm/leads.ts`). A subject who gives another ID is bound by the real provider's own consent step: owner (D17).
- [x] 8.3.4 Location in photos and other parties' files: other parties get a photo's `medium` variant, stripped by the worker, and nothing until it exists; owners keep the original (SVC-6/APP-3, fixed). Remainder: public catalogue images are originals, now uploaded by staff only (SVC-6).
- [x] 8.3.4 Bank details never stored (last 4 only); PAN shown as last 4; background-check findings reach `network:manage` only; the public pro page carries no contact or tax data.
- [x] 8.3.5 Access to sensitive data audited: every staff read of a private file writes `media.object.read` (SVC-26, fixed: `ca/media/service.ts`).
- [x] 8.3.x Consent withdrawal honoured everywhere a gallery is served (APP-2, fixed: the CMS's own API hides photos and story without an active consent; only staff may list images). Remainder: the image files stay at their CDN URLs (APP-2).
- [ ] 8.3.8 Retention: Identity erases sign-in codes, sessions and access logs a year on (`services/identity/src/retention.ts`, R1-52); Comms purges message details at 90 days and inbox and thread messages a year on (`services/comms/src/retention.ts`, R2-05); Media expires KYC files at 30 days, abandoned uploads at an hour and uploads nothing takes at 14 days, and deletes a rendered PDF's HTML once the PDF is recorded (SVC-12, SVC-24). Not yet enforced: Payments' raw provider payloads, CRM leads, Comms' notification metadata, analytics lake events, and other media once attached (compliance checklist §4, "Retention schedule": built in part).

## V7 Errors and logging

- [x] 7.1.1 Redaction covers R1's personal keys (`packages/kernel/src/pii.ts`), now with `legalName`, `receivedBy` and `siteNote` (SVC-25); audit diffs go through `maskPii`.
- [ ] 7.1.2 Other personal data in audit rows and logs: network decision notes and CRM status reasons are audited by their length only (SVC-25, fixed in part: `ca/network/store.ts`, `ca/crm/leads.ts`). Accepted: free-text notes in project, quick-job and commerce audits; Razorpay's error text; the customer's hold DTO; lead names and activity for `crm:read` staff (SVC-25).
- [x] 7.1.3 Security events: audit rows for money moves, disputes, decisions, check reviews, ticket links and template publishes, and from R1-52 address reveals to vendors (`projects.site.revealed`), staff reads of private files (`media.object.read`), dispute clears (`hold.dispute_cleared`), PAN name overrides (`network.party.pan_name_overridden`), every lead consent (`crm.lead.contact_consented`), and from TP-04 each read of a quote or contract version (`projects.quote_version.read`, `projects.contract_version.read`).
- [x] 7.4.1 Generic errors with a reference; the CMS callback no longer echoes the IdP's error (APP-16, fixed). Remainder: Payments passes Razorpay's error text on (SVC-25).
- [ ] 7.1.4 Alerting that can fire: metrics with dimensions are also published without them, so the OTP-failure and delivery-failure alarms see data, and dead outbox events are logged at error level (R1-52: `packages/kernel/src/logger.ts`, `packages/outbox/src/loops.ts`). Central log retention to one year: owner (R0-13).

## V10 Malicious code

- [x] 10.3.2 / 14.2.1 Dependencies: `apps/cms` takes `sharp` 0.35.5, and root overrides pin `sharp` 0.35.5, `undici` 7.29.1 or later and `dompurify` 3.4.16 or later, so `pnpm audit --prod --audit-level=high` passes again (APP-7, fixed: `package.json`, `apps/cms/package.json`). `braces` (high, no fix, build time only; ignored by id in the root `pnpm.auditConfig`) and `esbuild` (moderate, dev server only) are accepted, now on CMS paths too.

## V11 Business logic

- [x] 11.1.1 State machines enforced under `FOR UPDATE`; funding needs both signatures; one milestone in money at a time.
- [x] 11.1.1 / 11.1.2 The dispute freeze and realistic timing: each dispute is a row that only the party that raised it, or Finance, clears, and release and the auto-release refuse while any is open (SVC-2, fixed: `payments/src/holds/holds.ts`, payments migration 0014); a quick job cannot be completed earlier than 30 minutes before its time (SVC-5, fixed: `ca/projects/quick-job-rules.ts`). An order's claim window runs from the customer's own confirmation of delivery, or to the release when they never confirm (SVC-5, fixed: `ca/commerce/rules.ts`).
- [x] 11.1.4 Anti-automation on public and costly routes: per-client limits count the visitor (SVC-1); app events cannot use domain event names and are limited per person (SVC-11, fixed: `services/workers/src/app.ts`); uploads are capped per owner and per person (SVC-12, fixed: `ca/media/`); the package routes share the storefront's limit, a customer holds at most two unpaid quick jobs, and bookings, consultations, tickets, ticket messages and reviews have per-person limits (SVC-18, fixed in part). Remainder: four routes without a limit (SVC-18).
- [x] 11.1.5 Money limits: refunds at most what is held; a release equals the releasable amount and pays only the payee its auto-release was scheduled for (SVC-9, fixed: `PAYEE_MISMATCH`); one release per hold; balanced entries enforced by a deferred constraint; prices computed on the server; manual entries take a reversal link only as a reversal, fixed line roles and no future date (SVC-22, fixed: `payments/src/ledger/manual.ts`); a party whose onboarded details change can be neither approved nor given work until its payout account is onboarded again (SVC-17, fixed in core-api). Remainder: back-dated manual entries (SVC-22); Payments' side of SVC-17.
- [x] 11.1.6 TOCTOU: as 1.11.2 (SVC-3, SVC-4, SVC-23, fixed).
- [x] 11.1.x Idempotency keys scoped per actor, with a matching request hash (`packages/db-kit/src/idempotency.ts`). Remainder: optional on materials orders, absent on payment links (SVC-27).

## V12 Files and resources

- [x] 12.1.1 Size limits per purpose signed into the PUT and checked at completion; webhook bodies capped; CMS uploads at 15 MB (APP-16, fixed). Web's server actions take 1 MB: claim and review photos go one at a time through `apps/web/src/app/api/uploads/route.ts`, at most 15 MB, after Media signs them (APP-16, fixed).
- [x] 12.1.2 / 12.1.3 / 12.2.1 / 12.5.2: sharp refuses images over 50 megapixels (12.1.2); each purpose names its uploaders, each owner may sign 300 files and 2 GiB a day and each person 60 a minute, and uploads nothing takes are swept after 14 days (12.1.3); completion checks the file's first bytes against its type (12.2.1); private reads pin the type and serve documents as downloads (12.5.2). SVC-12 and SVC-24, fixed: `ca/media/`, `services/workers/src/media.ts`.
- [ ] 12.4.2 Malware scan of untrusted files: not done; the signed PUT can also replace a file within its 600 seconds after completion (SVC-24, accepted).
- [x] 12.3.1 / 12.3.3 Server-chosen keys; image or PDF types only; SVG and HTML refused.
- [x] 12.4.1 Private prefixes behind 300-second signed reads after a per-request check.

## V13 / V14 API and configuration

- [x] 13.1.4 Authorization by route and by resource.
- [x] 13.2.1 / 13.2.2 / 13.2.5 Methods per route; a Zod schema per body; unsupported content types 415. Remainder: Payments' webhook scope parses `text/plain` up to Fastify's 1 MiB before the signature fails (SVC-27).
- [x] Pagination: server caps on lists (200 in Payments, 50 in projects and the CRM; Comms caps a client's `limit` at 50). Remainder: four unbounded reads (SVC-27).
- [x] 14.5.3 No CORS on any service; the apps call the APIs from their servers.
- [x] 14.3.2 `poweredByHeader: false`; no browser source maps; no `NEXT_PUBLIC_*` secrets.
- [x] 14.4.3 CSP: nonce CSPs with `strict-dynamic` in web, pro and ops, whose middleware now covers paths that end like an image file too (APP-15, fixed: `apps/pro/src/middleware.ts`, `apps/ops/src/middleware.ts`); the CMS now sends a CSP for plugins, framing, base and form targets (APP-15, fixed: `apps/cms/next.config.ts`). Remainder: the CMS leaves scripts to Payload's admin (APP-15).
- [x] 14.4.4–14.4.7 HSTS, nosniff, `DENY` framing, Referrer-Policy and Permissions-Policy everywhere; COOP in every app: web and Pro `same-origin-allow-popups`, so a payment popup still works, and Ops and the CMS `same-origin` (APP-15, fixed).
- [x] Payload: GraphQL off; `serverURL` and `csrf` pinned; no local editor login.
- [ ] Webhook replay windows (SVC-20): HMAC in constant time everywhere and a one-hour limit on SNS; Razorpay dedupes on an id outside the signature, and the CRM, e-sign and messaging HMACs carry no timestamp. Accepted; the real providers' contracts should require signed timestamps (owner).

## R1 accepted findings

Every finding, or part of one, that R1-52 left open or accepted. The rest are fixed (`docs/design/security-and-load.md` §2).

| Finding | Why open or accepted | Revisit |
|---|---|---|
| APP-12 Session lifetimes: 30 days idle and 180 absolute for customers and vendors; 12 hours idle and 24 absolute for staff | Accepted. A consumer OTP app; sessions are revocable server-side at once; staff sign in through the IdP with MFA | R2, with the signed-in devices screens |
| APP-10 Login CSRF on staff hand-off codes | Accepted. Needs a staff member to forward their own link; codes last a minute | Before the CMS opens to more editors |
| APP-9 No `__Host-` cookie prefix | Accepted. Cookies are host-only already; needs a compromised sibling subdomain | With the final domains (D1) |
| APP-8 (rest) The CMS's sign-out is a GET | Accepted. Another site can only sign an editor out, and the session is revoked with it | With APP-10 |
| APP-16 (rest) The CMS's 30-second staff cache | Accepted and documented (`apps/cms/src/auth/staff.ts`): a revoked staff session can last up to 30 seconds in the CMS | With APP-10 |
| APP-2 (rest) A withdrawn gallery's image files stay at their CDN URLs | Accepted. The CMS no longer shows or lists them, so only someone who saw a URL before knows it | When a withdrawal unpublishes the gallery and deletes its files (an event from Projects) |
| APP-11 (rest) Ops' search terms, a phone or an email, in its URL | Accepted. Staff only; Sentry no longer gets the query | With central log retention (R0-13) |
| APP-15 (rest) The CMS's CSP leaves scripts to Payload's admin | Accepted. Staff only; plugins, framing, base and form targets are closed | A nonce CSP tested against the admin |
| `braces` 3.0.3 (high, ReDoS), now also via `@payloadcms/next > sass > chokidar` | Accepted. Build time only; no patched release; ignored by id in `pnpm.auditConfig` | When a fix ships (Renovate) |
| `esbuild` < 0.25 (moderate), now also via `@payloadcms/db-postgres > drizzle-kit` | Accepted. Only the esbuild dev server is affected, which nothing starts | Next drizzle-kit release |
| SVC-6 (rest) Public catalogue images are originals, with their EXIF | Accepted. Only staff upload them now | When the worker writes a stripped original |
| SVC-18 (rest) No per-client limit on the public pro page, the gallery-consent lookup, the e-sign webhook and the quote preview | Accepted. The webhook is signed, the preview needs a vendor session, and the two public reads are one row each | With the WAF rate rules (owner) |
| SVC-20 Webhook replay windows | Accepted. Signatures verified; the real providers are not yet procured | With each provider's contract |
| SVC-22 (rest) Manual entries can be back-dated into a filed period | Accepted. No closed-period concept yet; maker and checker differ | When GST and TDS periods close |
| SVC-24 (rest) The signed PUT can replace a file within its 600 seconds after completion; no malware scan | Accepted. Other parties see re-encoded variants; documents download with a pinned type | With a malware-scanning service |
| SVC-25 (rest) Free-text notes in project, quick-job and commerce audits; Razorpay's error text returned and logged; the customer's hold DTO shows `autoReleaseError`, `requestedBy` and `approvedBy`; `crm:read` staff see lead names and activity | Accepted. Audit rows and the CRM are staff-only; the hold DTO shows staff ids and an error message | R1-62's review |
| SVC-27 (rest) `kinds` gaps; Payments' webhook `text/plain` parse and missing currency and amount checks; payment links; materials orders (an optional Idempotency-Key, unbounded totals, the address after the order ends, the seller list's internal calls); Comms' AAD, SNS certificate path and a 500 on bad JSON; any owner can withdraw a subject's consent; a booking's `contextRef`; four unbounded reads. The mock e-sign page is development-only already (`apps/web/src/lib/config.ts`) | Accepted. Hardening; none exploitable today | R1-62's review |

# R2 (R2-70)

Reviewed 2026-10-25 for every R2 surface: the AI gateway and its purposes, visual search and the visualiser, Seller Hub's API, webhooks, Tally and POS, the storefront's promotions, growth, samples, RFQs, BOQs, shared carts and client boards, every R2 money flow in Payments and core-api, Pro team, crew, QC, snags and the toolkit, aftersales, data rights, Comms' R2 parts, settings and rule packs, and Ops' R2 pages. Seven area reviews ran (AI-, SEL-, SHOP-, PAY-, PRO-, AFT-, CFG-); their findings and fixes are in `docs/design/security-and-load.md` §9. No Critical or High finding; 11 Medium (nine fixed, four of them in part) and 34 Low. R1's ticks above still hold unless a line below says otherwise. `ca/` is `services/core-api/src/modules/`.

## V1 Architecture

- [x] 1.4.1 / 1.4.4 One mechanism: every R2 route declares its auth through `@platform/authz`; org routes are `orgScoped`; internal routes are `kinds: ['service']`; the seller API's keys reach only routes whose `kinds` list `apiKey`, and `orgScoped` with `apiKey` is refused at boot (`packages/authz/src/authorize.ts`).
- [x] 1.11.2 / 1.11.3 Thread-safe money and stock: promotion budgets and caps re-checked under the promotion's lock; points under the account's lock; samples under an advisory lock; POS bills under the block's and offers' locks in one order; refunds, platform refunds and escrow shares lock the hold across provider calls; lender disbursals serialised on the loan row.

## V2 / V3 Authentication and sessions

- [x] 2.10 / 3.x API keys: a 256-bit secret stored as SHA-256 and compared in constant time, shown once, rotated with a 24-hour overlap, revoked within 60 seconds (`services/identity/src/auth/api-keys.ts`). Remainder: a key outlives its creator (SEL-7).
- [x] 3.3.1 Removing a member revokes their sessions for that organisation in the same transaction; the principal is rebuilt from active memberships (`services/identity/src/orgs/service.ts`, `auth/sessions.ts`).
- [x] 3.3.4 Signed-in devices: a person lists and ends their own sessions in web and Pro (R2-30). APP-12's screens are done.
- [ ] 3.3.1 Offline queues on sign-out: Pro clears its outbox at sign-out (APP-4 holds), but not when the session ends on another device (PRO-5); the POS tablet keeps its snapshot and queued bills and bills offline after sign-out (SEL-2, open).

## V4 Access control

- [x] 4.1.1 / 4.1.2 Every R2 route re-checked on the server; Ops' server actions call core-api with the staff member's own token; Pro, Ops and Seller Hub route handlers check Origin and JSON.
- [x] 4.2.1 IDOR: owner predicates with 404 on warranties, service requests, AMC plans, BOQs, RFQs, shared carts, client boards, financing applications, data-rights requests, quote questions and feedback; seller-scoped POS devices, blocks and bills, webhooks, deliveries and Tally imports; toolkit rows read and locked by `(id, orgId)`.
- [x] 4.1.3 Least privilege across Pro roles: no member raises their own role or invites an owner; estimators, supervisors and accountants hold no `org:money:manage`; site work needs the member's own valid check (T5), now on warranty revisits too (PRO-2, fixed). Remainders: PRO-3, PRO-4, PRO-7.
- [x] 4.3.3 Two people: settings activation and rule packs by different staff, enforced by database checks too (`migrations/0092_settings.sql`, `0100_rule_packs.sql`); partial dispute settlement and escrow share retries by two people. Remainder: one-person referral and bank-transfer settings (CFG-5, accepted).

## V5 Validation, sanitisation and encoding

- [x] 5.1.3 Zod on every R2 body, query and path; amounts, discounts, tax and contributions computed on the server (the client sends only what it was shown, `PRICE_CHANGED` otherwise).
- [x] 5.2 / 5.3 Output encoding: no `dangerouslySetInnerHTML` from data in any R2 page (JSON-LD escaped); AI output rendered as text; the inspection, statement and invoice HTML escaped; brand colours are hex-only into a nonce'd style; email headers RFC 2047 encoded. Remainder: brand one-line text accepts bidi characters (CFG-4).
- [x] 5.5.2 / 5.2.x XML: Tally's import parser refuses DTDs and entities, with size, depth and element limits (`ca/sellerapi/xml-parse.ts`).
- [x] 5.2.6 / 12.6.1 SSRF: webhook URLs checked at save and at every send, pinned to the checked address, no redirects (`ca/sellerapi/transport.ts`); product images for embeddings read only from the media host (`services/search/src/image-vectors.ts`); no user URL fetched by an AI provider. Remainder: any port on a webhook URL (SEL-6).
- [x] 5.1.x Prompt injection: people's text in labelled, escaped blocks; output schema-checked and mapped onto offered ids; a person accepts every draft (`packages/ai`). Remainder: AI-4.

## V7 Errors and logging

- [x] 7.1.1 / 7.1.2 The AI call log holds ids, tokens and outcome, never content; audit rows and events of R2 carry ids, kinds and amounts, not customer data (POS bills, webhooks, toolkit, board decisions, WhatsApp steps); privacy failures log a code only.

## V8 Data protection

- [x] 8.3.4 Minimisation: prompts redact personal data and send the city, not the address; the seller API omits customer contacts; a vendor's rating of a customer never reaches the customer's screens; crew never shown to customers; market rates only above their minimum sample.
- [x] 8.3.x Data rights: exports by the requester's id only; erasure keeps legal holds; the export download needs a fresh step-up. Remainders: AFT-2, AFT-3, PAY-5.
- [ ] 8.3.4 Codes in events: the counter-pickup code travels in an event and in Comms' payload (SEL-8, AFT-4).

## V11 Business logic

- [x] 11.1.1 / 11.1.5 Promotions and points never become money (plan §5.2): no spendable balance anywhere; every refund to source; {Brand}'s contribution back to `promotion_expense`; a seller's own goods take no {Brand}-funded promotion (SHOP-1, fixed in part).
- [x] 11.1.4 Anti-automation on R2's costly and public routes: every AI route (the BOQ assist since AI-2), photo search 30 a minute per client, the GSTIN lookup 30 an hour per person (AFT-1), coupon codes 30 an hour (SHOP-2), financing applications 5 a day per subject (PAY-1), webhook test pings and replays 10 a minute per seller (SEL-1), invitations 20 an hour per person (PRO-1), shared-cart and board links, public quote links. Remainders: SHOP-3 (open), the rests of PAY-1, SEL-1, PRO-1 and AFT-1, AI-5 to AI-7.
- [x] 11.1.6 TOCTOU: as 1.11.2. Remainder: Tally apply (SEL-5).

## V12 Files and resources

- [x] 12.1.1 / 12.2.1 Photo search takes only image bodies up to 5 MB, sniffed, at most 2,048 px a side read from the header before decoding, and keeps nothing; warranty, request, attendance and proof photos must be the uploader's own purpose-typed uploads; draft documents capped at 10 MB. Remainder: brochure page caps (AI-5).

## V13 API

- [x] 13.1 / 13.2 Methods and content types per route; the seller API's per-key and per-address limits; webhooks signed with HMAC over timestamp and body.
- [x] Pagination: R2 lists capped (seller API 100, POS bills 500, warranties and requests 200, toolkit 500, escrow 200). Remainders: points history (SHOP-5), settings drafts (CFG-2).

## V14 Configuration

- [x] 14.1 Mocks refused in production: AI, transcription and embeddings, GST services, lending, escrow bank, video and messaging providers, insecure webhook hosts (`services/*/src/config.ts`).
- [x] 14.4.3 CSP: nonce CSPs with `strict-dynamic` cover the R2 pages in web, Pro, Ops and Seller Hub, with `worker-src` and `manifest-src 'self'` for the POS.

## R2 accepted findings

The open Mediums and the rests of those fixed in part are in `docs/design/security-and-load.md` §9.4, each with its owner. The Lows are listed in §9.2.

# R3 (R3-11)

Reviewed 2026-10-26 for every R3 surface: multi-city and staff city scopes, Hindi and Kannada, the PWAs and web push, the own-photo visualiser and its segmentation provider, sponsored placement, seller-funded promotions, Pro subscription, working-capital credit, certification and supply-chain roles. Five area reviews ran (ADS-, VIS-/PWA-, NET-, PAY-, CITY-/I18N-), and the fixes had their own review; findings and fixes are in `docs/design/security-and-load.md` §13. Six Highs, all fixed; 10 Mediums (eight fixed, one in part, one open) and 25 Lows. R1's and R2's ticks above still hold unless a line below says otherwise. `ca/` is `services/core-api/src/modules/`.

## V1 Architecture

- [x] 1.1.2 Threat notes for click fraud, the segmentation provider and web push (§13.5–§13.7).
- [x] 1.4.1 Scoping on the API: the city guard is one `preHandler` after authorization, and places are read by the modules that own the rows; return shipments are placed by their order (CITY-1).
- [x] 1.11.3 Thread-safe money: ad budgets under the day row's lock with a conditional update and a CHECK; voids and statements serialised per seller and month; working-capital drawdowns under the line's lock with lender deadlines; push device counts under an advisory lock.

## V2 / V3 Authentication and sessions

- [x] 3.3.1 A revoked session's push devices are deleted (Identity's event to Comms). Remainder: a 5-second cache window (PWA-2).
- [x] The locale route takes users only, an allow-list, 30 changes an hour per person (R3-02).

## V4 Access control

- [x] 4.1.3 Least privilege for city scopes: a scoped person cannot change the city registry, create unscoped staff, or change roles, cities or access of anyone outside their cities; two unscoped `roles:assign` holders always remain (CITY-2, -3, -4, -10).
- [x] 4.2.1 IDOR: rooms and room photos owner-only (relay `private, no-store`); campaigns, statements, authorisations, price lists, subscriptions, consents and drawdowns scoped by organisation with 404; support actions follow the work's city (CITY-5).
- [x] 4.2.2 Business rules on the server: brand-restricted lines refused on every path that sells goods (NET-1); a working-capital line never pays the buyer's own seller organisation (PAY-1); locked templates give no content (NET-2).

## V5 Validation, sanitisation and encoding

- [x] 5.1.3 zod on every R3 route; GSTIN, state, PIN and slug patterns; a B2B discount at most 90% (NET-4); the language switch's return address checked after normalisation (R3-02).
- [x] 5.1.5 Redirects: the ad click goes only to `/products/<slug>`; the language switch only to a path on the site.

## V7 Errors and logging

- [x] 7.2.2 Audits: campaign moves, statements (with the staff member, ADS-7), day voids, city and staff scope changes, push devices (PWA-3), consents and drawdowns.
- [ ] 7.1.x The city guard's refusals are not logged (CITY-8).

## V8 Data protection

- [x] 8.3.4 Room photos EXIF-free in every variant others could see; deleted after 30 days unless saved. Remainders: the owner's original (VIS-1), bucket versions (VIS-4).
- [ ] 8.3.x The ad token's payload is readable (ADS-3, open until ads are switched on).

## V11 Business logic

- [x] 11.1.4 Anti-automation on clicks: per address, per network per campaign-day, a browser's navigation from our pages, and Ops' void before invoicing (ADS-1, -2, -9). Remainder: proxy pools across networks (§13.4).
- [x] 11.1.4 Limits on push devices (PWA-1), the lender's routes (PAY-4) and the supply routes (NET-3).

## V12 Files and resources

- [x] 12.1.1 Room photos: a type allowlist, 15 MB, the first bytes checked, `limitInputPixels`, re-encoded. Remainder: the relay's timeout (VIS-2).

## V13 / V14 API and configuration

- [x] 13.2.x Every R3 route has a response schema and a rate limit (supply routes since NET-3, push since PWA-1, lender calls since PAY-4).
- [x] 14.x `ADS_CLICK_KEY` checked at start (ads off without it); the segmentation mock refused in production; Hindi and Kannada drafts unpublished and unindexed until the translator signs off.

## R3 accepted findings

The open Mediums and the rests of those fixed in part are in `docs/design/security-and-load.md` §13.4, each with its owner. The Lows are listed in §13.2.
