# Product release readiness

Status as of 2026-11-27, reviewed against `batch/22` at `c4105661` (FG-30). The
[product plan](../PRODUCT_PLAN.md) tracks engineering tasks, provider decisions and launch
sign-off. This page says what a buyer should be able to verify before accepting a production
deployment, and what stands between the code and production today.

## Where things stand

**Production cannot boot today.** Each service refuses its mock providers when it runs as
production (the checks in each service's `src/config.ts`), and no real provider is wired yet:

| Service | Refused in production | What it waits for |
| --- | --- | --- |
| Comms | Every SMS and WhatsApp provider it has: only stand-ins exist | An SMS and WhatsApp provider, with DLT registration |
| Payments | The mock payment aggregator and e-invoice (GSP) providers | Razorpay in production (TF-24), the GSP (TF-21) |
| core-api | The mock verification, GSTIN lookup, e-sign, logistics, lending, lead-ads, call, video, AI and transcription providers, where each is configured as `mock` | GSTIN lookup (TF-22), e-sign (TF-23) and each other provider the buyer's scope needs, or that feature switched off |
| Identity | The log-only OTP sender | Comms reaching phones (above) |

So the stack runs locally and in staging with mocks, and a production deployment waits until
the providers its scope needs are contracted and wired. This is by design: a mock would take
real customers' money, signatures or messages and do nothing with them.

**External providers are next version** (owner, 2026-11-24): TF-20 to TF-24 and the release
gate TF-32 are set up per company, by each company's own requirements, not in this version.
The provider adapters, their mocks and the readiness checks are built; each real adapter passes
its test connection before activation (Phase F7).

**TF-30 was dropped** (owner, 2026-11-24): the product is not being sold to the company whose
existing system TF-30 would have migrated, so there is no data migration. A buyer's own data import is part of its pilot (below).

**Phase FG** (owner, 2026-11-27) closes the gaps a review of construction coverage, Indian
compliance and the seams between modules found: cancellation wording, the IT Rules' grievance
timelines and takedown orders, MSME 45-day payments, BIS and RERA on listings, GST documents
(debit notes, the platform's GSTR-1), suppliers' IRNs and invoicing authority, DPDP loose ends
(adults only, the breach register), notifications at every handoff, missing screens, money edge
cases, own delivery, off-platform purchases and this operational work. The rows are
built and gated in batches 21 to 25; the plan's Phase FG table has each row's status. Every value
a statute sets is a setting marked "CA/lawyer to confirm" in
[the compliance checklist](compliance-checklist.md); compliance rows are an engineering reading,
not legal advice.

**Running it.** The runbooks in [docs/runbooks](runbooks/README.md) cover incidents, breaches,
security, takedown orders, order exceptions, e-invoices, supplier credit and rental deposits. Alarms go to one SNS topic that emails and, when configured, also posts to a paging
tool or chat relay and texts phones; log alarms watch the takedown and breach-notice deadlines.
Every on-call role is still unfilled: the owner holds them until people are named.

## What the owner must do

None of these can be built here. Each blocks production, or the feature that needs it.

| Item | Why | Blocks |
| --- | --- | --- |
| **Payment-aggregator agreement**, with the aggregator's written acceptance of holds until delivery and the return window | RBI's payment-aggregator directions; a hold longer than the aggregator's settlement terms needs its consent | Taking any customer money (TF-24) |
| **GSP contract**, and how each supplier delegates its IRP access | E-invoicing of the platform's and suppliers' documents | IRNs in production (TF-21; [e-invoices runbook](runbooks/e-invoices.md)) |
| **SMS DLT**: entity, sender headers and templates | TRAI's rules for commercial SMS in India; SNS SMS to Indian numbers too | Sign-in codes, every SMS, SMS alarms |
| **E-commerce operator GST registration in each state** the platform supplies into | CGST Act s.24(x) and s.52 (TCS) | Invoicing and the GST returns |
| **A named Grievance Officer and nodal officer** | IT Rules r.3(2); E-Commerce Rules r.4(4) and r.4(1)(b) (lawyer to confirm) | The grievance page, takedown orders, breach notices ([runbooks README](runbooks/README.md#who-is-on-call)) |
| **CA and lawyer sign-off** of [the compliance checklist](compliance-checklist.md) and every "to confirm" setting | The statutory values are engineering readings | Switching on each statutory feature |
| **The external penetration test**, and fixes for what it finds | [security-and-load.md](design/security-and-load.md) §7 leaves it to the owner | Production acceptance |
| **Real providers** for SMS, WhatsApp, verification, GSTIN lookup, e-sign, lending and logistics | Production refuses the mocks (above) | Booting production |
| **Alarm routing**: `alarm_https_endpoints` or `alarm_sms_numbers` in prod, and the on-call roles named | Email alone wakes nobody ([runbooks README](runbooks/README.md#who-is-on-call)) | Running production safely |
| **The KPI pipeline in AWS** | The analytics lake's dashboards | Product metrics |
| **The production load test** on the deployed environment | The gate VM's load test covers the code, not AWS's sizing | Production acceptance |

## Release scope

Start with one branded deployment per buyer, as defined in the
[deployment and configuration design](design/adaptability.md#1-purpose-and-boundary). The pilot
uses a small set of categories, one buyer team and a small set of suppliers. A trade buyer can
buy against its bill of quantities (BOQ), receive materials on site and reconcile payment; a
supplier runs its orders and payouts in Seller Hub. The purchaser, receiver and finance operator
each perform their own steps with their assigned permissions.

The [wave 2 rehearsal](rehearsals/wave2.md) passed for ten self-serve sellers and 100
multi-seller orders with mock payment and carrier providers. Procurement covers supplier comparison, purchase orders
(POs), receipt of goods, returns, site inventory and supplier credit. Separate procurement
acceptance, live provider verification and buyer sign-off remain open.

| Delivery stage | Evidence and decision |
| --- | --- |
| Pilot scope | Buyer and owner agree the categories, roles, providers, data to import, accounting outcome and support responsibilities. |
| Buyer staging | Engineering pins a release and records the buyer's configuration revision. Buyer operators complete the acceptance scenario below against approved test data and provider sandboxes. |
| Production cutover | The owner, with the buyer, sets up the providers, the release steps and the deployment for that company (TF-32 is per company, next version). Finance signs the import's control totals and the provider statement comparison before people use the release. |
| Handover | The buyer's named administrator and finance operator can run the accepted workflows, find evidence, export records, request support and identify who owns recovery. |

## Work to close before production acceptance

| Work | Responsibility and dependencies | Acceptance evidence |
| --- | --- | --- |
| Payments and settlement | Owner and Finance select the payment provider (TF-24, next version). Engineering uses the existing ledger, provider interfaces and Finance queues. | Trace one payment, payout and refund from the order to the provider statement, ledger and accounting export. A duplicate or delayed callback has one financial effect. An unmatched transfer or failed payout appears in Finance with an owner, a reason and a supported recovery path. |
| PO, goods receipt and invoice matching | Built (TD-15 on TD-06, TD-10 and TD-12). Purchasing and Finance agree tolerances and who can approve an exception. | Show the issued PO, accepted quantities and supplier invoice together. A shortage, price difference, or duplicate invoice blocks normal approval until an authorized operator resolves it. Record the reason and preserve the PO, receipt and invoice history. Include deposits, supplier credit and its statements (`TD-16`, `TD-17`) when the buyer uses those terms. |
| Data import | Buyer operations and Finance own the source data and opening balances. Engineering prepares mappings, validation and a repeatable dry run. | The import report accounts for each source record as imported, excluded by agreement, or rejected with a reason. Compare counts and totals for customers, sellers and verification state, catalogues and stock, open orders, signed documents, unpaid invoices and balances. Finance signs the opening balances and resolves every money discrepancy before go-live. |
| Buyer configuration and live integrations | Buyer Ops and Finance review categories, document templates, price lists, approval limits, invoice settings, verification checks and messaging templates. The owner contracts and activates the providers needed for the agreed scope (TF-21 to TF-23, next version). | Record the configuration package and approvals. Verify that a PO and an invoice PDF carry the buyer's details, required notifications reach recipients, and invoices post into the buyer's accounting workflow. Test Tally or another agreed export with Finance. Include GST, e-invoicing and signing review where applicable. |
| Production operation and recovery | The owner runs AWS, CI/CD and deployment. Engineering has written the [runbooks](runbooks/README.md) and the alarm routing; the buyer's operators name the on-call roles. Use the [security and load plan](design/security-and-load.md) and the [restore runbook](../infra/docs/restore-pitr.md). | Record the release commit and image digests, staging acceptance, security and load results for the agreed environment, an alarm acknowledged by the named on-call engineer on a phone (not only email), and a rollback and restore exercise. Record actual downtime, data recovery point, and payment and message reconciliation after restore. |
| Buyer takeover | The owner confirms source and asset rights and the commercial terms. Engineering provides the tagged release, deploy and upgrade instructions, dependency and licence inventory, role map and admin walkthrough. The buyer designates account and support owners. | The buyer can provision a clean instance from the handover material, use its own DNS, cloud and provider accounts, set up access, and export agreed data and audit records. Agree who handles patching, provider outages and support after acceptance. |

The existing [seller API and Tally integration](design/seller-api.md) and
[configuration packages](design/adaptability.md#101-configuration-packages) are the starting
points for buyer setup. Buyer-specific domains, accounts, secrets and environment bindings are
set up by their owners.

### Moving a buyer's existing records

The import rehearsal uses an approved export or representative redacted data. Keep a source
snapshot and an ID mapping. Re-running the import must preserve record identity and signed
document versions. Agree how to handle writes during the switch-over window, who can call a
stop, and how to recover or reconcile transactions that arrived before a rollback. Record which
system is authoritative for each record and for any money movement during the transition. The
owner and the buyer's Finance remain responsible for the final import and its financial sign-off.

## Pilot acceptance scenario

1. A trade buyer's purchaser imports a bill of quantities for a site. Verify its lines match
   the source file.
2. The buyer pays for an order, and Finance matches the confirmed provider entry to the order's
   hold in the ledger. Repeat a provider event and check that the totals stay the same.
3. Purchasing creates an approved PO from the BOQ. The supplier sends a partial
   delivery. The receiver records the accepted quantity and evidence from a phone at the site,
   including a reconnect if the connection drops.
4. Finance receives an invoice for more than the accepted quantity. Approval waits for an
   authorized resolution. After a corrected invoice or approved adjustment, verify that the
   PO, receipts, invoice, payment and ledger still reconcile.
5. Run a refund or failed-payout recovery in the provider sandbox and verify the buyer's staff
   can find the exception, its owner and the resolution in the matching runbook. Repeat the
   signed-off happy path with approved production providers as part of rollout acceptance.

Record the release revision, environment, provider mode, redacted record references and result
for each step. The buyer's purchaser, site receiver and finance operator sign the relevant
checks. The owner and buyer agree a production acceptance date after the required checks and
import evidence are complete.

## Decisions before scheduling a pilot

- Which buyer and categories are first, which roles take part, and which workflows need to
  work on the field team's devices and connection conditions?
- Which provider accounts, invoice and tax configuration, languages and accounting export does
  the buyer require? Who provides the specialist and finance sign-offs?
- What source records and documents move, which systems remain authoritative during
  transition, and who signs the import totals?
- Who owns the deployment, commercial rights, incident escalation, support window, the on-call
  roles, and the availability and recovery targets?

Use the existing one-deployment-per-company model for this plan. A shared multi-company service
would require separate design and acceptance for isolation of records, files, settings and
support access. Equipment rental, lender financing and advanced dispatch enter a later scope
when a buyer needs them.
