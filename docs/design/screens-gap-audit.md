# Screens gap audit: API routes no app calls

Read-only audit of the repository at `main` (6f3f6447), 2026-11-25. Nothing in the
repository was changed.

**In this product.** The audit is a record of the whole platform on that day, before it was
offered as two products. This copy keeps only the rows of this product and the shared base: the
rows on projects, quick jobs, packages, milestones, snags, financing of a project, design,
permits, the schedule, labour, the Pro app, Pro's subscriptions and templates, payment links,
AMC, market rates and enquiries belonged to the platform's other product, Projects, which is not
part of this product ([editions.md](editions.md) §2.2), and were removed. The counts below are of
the rows kept; the method's totals are of the whole platform. The FS and FG tasks
later built screens for the gaps; for this product's parts see
[ops-order-operations.md](ops-order-operations.md),
[ops-logistics-finance.md](ops-logistics-finance.md),
[ops-projects-catalogue.md](ops-projects-catalogue.md),
[procurement-screens.md](procurement-screens.md), [identity-screens.md](identity-screens.md),
[offers-marketing-screens.md](offers-marketing-screens.md),
[config-console-screens.md](config-console-screens.md) and [missing-screens.md](missing-screens.md).

## Method

- `uncalled-all.js` (scratchpad) lists every path in `packages/contracts/openapi/{core-api,payments,identity}.json`
  (internal, webhook, health-of-internal and metrics paths excluded, as the original script did) whose
  normalised path no `apps/*/src` file names as a string literal. Results: core-api 259 of 1,220,
  payments 42 of 77, identity 17 of 49. Counts are **paths**; a path with GET and PUT counts once.
- `callers.js` then searched `apps`, `packages` and every other service (not the owner) for exact
  literal callers, and `tails.js` searched app sources for each path's tail after its last
  parameter, to catch paths built from a base variable. Hits were read by hand.
- Each design note's "Screens", "Left", "Not built" and "Not yet" lists, and the plan rows' status,
  were checked for every group. The classification rules are in `classify.js`; `classified.json`
  holds the result.
- Caveat: an app calling a route through a variable that holds the **whole** path would be missed;
  the tails search found only one such client (Ops' custom fields). Scripts under `scripts/` and
  `services/core-api/scripts/` are not apps: a route only they call counts as uncalled, except the
  configuration-package CLI, which is the designed interface (class a).

## Counts (205 uncalled paths of this product across the three services)

The whole platform had 318; the other 113 were Projects'.

| Class | Paths | core-api | payments | identity |
|---|---|---|---|---|
| (a) machine API by design | 46 | 17 | 26 | 3 |
| (b) called indirectly | 16 | 16 | 0 | 0 |
| (c) a screen is missing (new findings) | 79 | 60 | 6 | 13 |
| (d) unclear or superseded | 12 | 7 | 4 | 1 |
| Known, already reopened (TD-17, TX-05, TX-06) | 52 | 52 | 0 | 0 |

Known: TD-17 18 paths, TX-05 invoice discounting 7, TX-06 rentals 27. (TX-01 to TX-04, design,
permits, the schedule and labour, were Projects'.)

## Class (c) by task, with a rough size for its screens

Size: S = a form, button or panel on an existing page (under a day); M = a new page or a few
panels with actions (1 to 3 days); L = a new area. "Listed" = the design note itself says the
screen is left.

| Task (status in plan) | Design note | App | Paths | What is missing | Size | Listed as left? |
|---|---|---|---|---|---|---|
| TD-09 (done) | supplier-fulfilment.md | ops, web | 6 | Ops exception workspace: open, take, assign, respond, resolve; a business site's facts form | M | Yes for Ops (§7 item 6; grounded-assistance.md repeats it). Site facts: no |
| TD-11 + TD-10 (done) | returns.md, goods-receiving.md | ops | 4 | Ops returns screen: list, decide, retry refund; record a shortfall | M | Yes (returns.md "an Ops screen for returns") |
| TD-15 (done) | invoice-matching.md | web | 8 | Buyer records and confirms a supplier invoice it was handed (upload, AI read, confirm, withdraw); quotations page (capture, read, confirm, withdraw) | M | Yes (§8 Left) |
| TD-10 (done) | goods-receiving.md | web | 3 | Receipt corrections (personal and business order); withdraw a specification-approval request | S | Yes for corrections (§8 item 7); withdraw: no |
| TD-19 (done) | handover.md | ops | 1 | Handover panel on Ops' order page | S | Yes (comes with TD-09's Ops screen) |
| TD-24 (done) | shared-transport.md | ops | 3 | Shared trips list, detail, re-sequence stops | M | Yes ("Ops: none yet") |
| TD-27 (done) | rate-agreements.md | web | 1 | Propose a new version of an agreement | S | No |
| TD-05 (done) | purchasing.md §8 | web | 1 | "Ask for approval" of an RFQ's chosen bids | S | No |
| TD-01 / TD-04 (done) | purchasing.md | web | 1 | Edit or archive a business site (identity route) | S | No |
| R0-05 (done) | identity.md | ops; web, seller | 9 | Ops user detail, suspend, reactivate, sign out everywhere, disable staff, roles list; add or replace a phone/email with step-up | M | No |
| R2-30 (done) | pro-team.md | seller, web | 3 | Invitee's screen to see, accept or decline an invitation (e2e accepts via the API) | S | No |
| R1-07 (done) | scheduling (a Projects note) | web, ops | 5 | Web "my bookings" and self-booked consultation; Ops edit calendar, hours, time off, list bookings, book for someone | M | No |
| R1-09 / R1-48 (done) | logistics.md, marketplace-operations.md | ops | 9 | Shipment queue, create/book/cancel/poll, serviceability check, holidays, parcel defaults | M | Yes (logistics.md §10 "Screens that remain") |
| R1-12 (done) | offers.md | seller, ops | 3 | Seller offer-file sync; Ops offer movements and buy box | M | No |
| R1-05 (done) | catalogue.md | ops | 2 | Category activate/archive; anchor-seller range import (D16) | S | No |
| R1-04 (done) | network.md | ops | 1 | Submit a party for review on its behalf | S | No |
| R2-40 (done) | warranties.md | ops | 2 | Open and void a warranty | S | No |
| R3-05 (done) | sponsored-placement.md | seller, ops | 3 | Seller opens/edits a campaign; Ops voids a disputed day, issues statements by hand | S | No |
| R3-06 (done) | seller-promotions.md | seller, ops | 2 | Seller opens/edits a promotion; Ops ends a seller's promotion | S | No |
| R3-15 (done) | adaptability.md §4.2 | ops | 1 | Add a levy rate (page says "Finance adds rates", no form) | S | No |
| R3-16 / R3-17 (done) | adaptability.md §4.2–4.3 | ops | 2 | Levies and withholding-heads return inputs on the Finance tax page | S | No |
| R3-18 (done) | adaptability.md §4.4 | ops | 4 | E-invoice (IRN) queue: list, detail, retry, cancel | M | Yes ("Ops has no page for the queue yet") |
| R3-30 (done) | adaptability.md §6.4 | ops | 2 | Document-template editor with preview | M | Yes ("an Ops editor page"; the row asked for none) |
| R3-32 (done) | adaptability.md §8 | ops | 2 | Provider instances list and "test connection" | S | Yes (console screens not built) |
| R3-38 (done) | adaptability.md §10 | ops | 1 | A configuration version's detail page | S | Yes ("Not yet ... the route is ready") |

Rough total: 10 M and 15 S. By app: Ops carries most of it (19 of the 25 rows touch Ops); the
web gaps cluster in TD-09/10/15 procurement and account settings.

## Tasks marked done whose user-facing part is missing

All 25 rows above sit on tasks marked **done**. The ones where a person cannot complete the
task's main flow without the missing screen (not just a convenience) are:

1. **TD-09** (P0): Ops cannot work an order exception at all (take, answer, resolve); only the
   derived board and an AI summary exist.
2. **TD-11** (P0): Ops cannot decide a refused return or retry a failed refund; TD-10's shortfall
   cannot be recorded by Ops.
3. **TD-15** (P1): a business cannot record a supplier's invoice it was handed, and private
   quotations have no page at all.
4. **TD-24** (P2): Ops cannot see or re-sequence shared trips.
5. **TD-19** (P1): Ops cannot see handover proof (rides on TD-09's screen).
6. **TD-10** (P0): receipt corrections have no form.
7. **R2-30**: an invited team member cannot accept the invitation in any app.
8. **R0-05**: Ops cannot suspend a user or end their sessions; users cannot change their phone or email.
9. **R1-09 / R1-48**: Ops has no shipment queue, holidays or parcel defaults.
10. **R3-18**: Finance has no e-invoice queue, so a refused IRN cannot be retried or cancelled.
11. **R1-07**: Ops cannot edit a calendar's hours or time off.

TD-05, TD-27 and TD-01/04 each miss one action (S) but their main flows work.

## Notes on classes (a), (b) and (d)

- (a) **Configuration packages** (`/admin/customise/packages*`, 9 paths) are driven by the
  operator CLI (`pnpm config:promote`, `config:diff`; `services/core-api/scripts/config-kit.ts`),
  as R3-36/R3-39 designed. adaptability.md also says "Not yet: Ops screens (the routes are ready)";
  if the owner wants non-technical staff to import packages, that is a further M on Ops.
- (a) **Payments**: 26 paths are service-to-service, called by core-api through the generated
  payments client (verified in `services/core-api/src`).
- (b) Only Ops' custom-fields client builds paths dynamically, for its six record types. Four are
  this product's or shared (CRM leads, materials orders, network parties, support tickets); the
  other two, projects and quick jobs, were Projects'.
- (d) Vehicle bands are superseded (folded into the settings register) and are a candidate for
  removal rather than a screen.

# Per-class tables

## (a) Machine API by design (46)

| Service | Method | Path | Task | App | Why |
|---|---|---|---|---|---|
| core-api | GET | `/v1/health` | - | - | health probe for load balancers and gates |
| identity | GET | `/v1/health` | - | - | health probe for load balancers and gates |
| payments | GET | `/v1/health` | - | - | health probe for load balancers and gates |
| identity | GET | `/.well-known/jwks.json` | R0-05 | - | JWKS for service-token verification (packages/authz) |
| identity | GET | `/v1/auth/staff/callback` | R0-05 | - | OIDC redirect target from the staff IdP (browser redirect, not an app call) |
| core-api | GET | `/seller-api/v1/me` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | GET | `/seller-api/v1/offers` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | GET | `/seller-api/v1/offers/{offerId}` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | GET | `/seller-api/v1/orders` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | GET | `/seller-api/v1/orders/{orderId}` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | POST | `/seller-api/v1/orders/{orderId}/accept` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | POST | `/seller-api/v1/prices` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | POST | `/seller-api/v1/stock` | R2-51 | - | seller's own systems with an API key (seller-api.md); seller app manages keys only |
| core-api | GET,POST | `/admin/customise/packages` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | GET | `/admin/customise/packages/{id}` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | POST | `/admin/customise/packages/{id}/activate` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | POST | `/admin/customise/packages/{id}/discard` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | POST | `/admin/customise/packages/{id}/entries/{entryId}/accept` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | POST | `/admin/customise/packages/{id}/entries/{entryId}/exclude` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | POST | `/admin/customise/packages/compare` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| core-api | GET | `/admin/customise/packages/export` | R3-36, R3-39 | (ops later) | operator CLI by design: `pnpm config:promote/diff` (services/core-api/scripts/config-kit.ts) calls export, compare, import, accept, discard, activate; adaptability.md §10 "Not yet: Ops screens (the routes are ready)" |
| payments | POST,GET | `/v1/ad-invoices` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/checkout-options` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/customers/{customerRef}/statement` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | PATCH | `/v1/holds/{holdId}/auto-release` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/holds/{holdId}/earn` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/holds/{holdId}/platform-refund` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST,GET | `/v1/holds/{holdId}/release` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/holds/{holdId}/supply-invoice` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/holds/{holdId}/top-ups` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/invoices/{invoiceId}/credit-notes` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/parties/{partyRef}/gst-report` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/parties/{partyRef}/invoices` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/parties/{partyRef}/invoices/{invoiceId}/cancel` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/parties/{partyRef}/statement` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/parties/{partyRef}/tax-summary` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/payment-intents` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/payment-intents/{intentId}` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/payment-intents/{intentId}/cancel` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/payment-intents/{intentId}/credits` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/payment-intents/{intentId}/supplier-credit/settle` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/refunds/{refundId}` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/sub-merchants` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | GET | `/v1/sub-merchants/{partyRef}` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/sub-merchants/{partyRef}/outdated` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |
| payments | POST | `/v1/sub-merchants/{partyRef}/replace` | various | - | service-to-service: called by core-api through the payments client (verified in services/core-api/src) |

## (b) Called indirectly (16)

| Service | Method | Path | Task | App | Why |
|---|---|---|---|---|---|
| core-api | GET,PATCH | `/admin/custom-fields/crm_leads/{id}` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/crm_leads/{id}/history` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/crm_leads/definitions` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | POST | `/admin/custom-fields/crm_leads/search` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET,PATCH | `/admin/custom-fields/materials_orders/{id}` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/materials_orders/{id}/history` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/materials_orders/definitions` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | POST | `/admin/custom-fields/materials_orders/search` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET,PATCH | `/admin/custom-fields/network_parties/{id}` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/network_parties/{id}/history` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/network_parties/definitions` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | POST | `/admin/custom-fields/network_parties/search` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET,PATCH | `/admin/custom-fields/support_tickets/{id}` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/support_tickets/{id}/history` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | GET | `/admin/custom-fields/support_tickets/definitions` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |
| core-api | POST | `/admin/custom-fields/support_tickets/search` | R3-25 | ops | apps/ops/src/app/(shell)/custom-fields/data.ts builds `/admin/custom-fields/${type}/…` for the six types in CUSTOM_RECORDS |

## (c) A screen is missing (79)

| Service | Method | Path | Task | App | Why |
|---|---|---|---|---|---|
| identity | GET | `/admin/roles` | R0-05 | ops | user detail, suspend, reactivate, sign out everywhere; disable staff; list roles |
| identity | POST | `/admin/staff/{userId}/disable` | R0-05 | ops | user detail, suspend, reactivate, sign out everywhere; disable staff; list roles |
| identity | GET | `/admin/users/{userId}` | R0-05 | ops | user detail, suspend, reactivate, sign out everywhere; disable staff; list roles |
| identity | POST | `/admin/users/{userId}/reactivate` | R0-05 | ops | user detail, suspend, reactivate, sign out everywhere; disable staff; list roles |
| identity | POST | `/admin/users/{userId}/sessions/revoke-all` | R0-05 | ops | user detail, suspend, reactivate, sign out everywhere; disable staff; list roles |
| identity | POST | `/admin/users/{userId}/suspend` | R0-05 | ops | user detail, suspend, reactivate, sign out everywhere; disable staff; list roles |
| identity | POST | `/v1/me/identities` | R0-05 | web, seller | add or replace a phone/email with step-up (identity.md §4.6); account security pages have sessions only |
| identity | DELETE | `/v1/me/identities/{identityId}` | R0-05 | web, seller | add or replace a phone/email with step-up (identity.md §4.6); account security pages have sessions only |
| identity | POST | `/v1/me/identities/verify` | R0-05 | web, seller | add or replace a phone/email with step-up (identity.md §4.6); account security pages have sessions only |
| core-api | POST | `/admin/network/parties/{orgId}/submit` | R1-04 | ops | Ops cannot submit a party for review on its behalf |
| core-api | POST | `/admin/catalogue/categories/{id}/status` | R1-05 | ops | category activate/archive; anchor-seller range import (D16) is only used by scripts/smoke-materials.ts |
| core-api | POST | `/admin/catalogue/import` | R1-05 | ops | category activate/archive; anchor-seller range import (D16) is only used by scripts/smoke-materials.ts |
| core-api | GET,POST | `/admin/scheduling/bookings` | R1-07 | ops | Ops lists calendars and slots but cannot edit a calendar, its hours or time off, list bookings or book for someone |
| core-api | PUT | `/admin/scheduling/resources/{id}` | R1-07 | ops | Ops lists calendars and slots but cannot edit a calendar, its hours or time off, list bookings or book for someone |
| core-api | PUT | `/admin/scheduling/resources/{id}/hours` | R1-07 | ops | Ops lists calendars and slots but cannot edit a calendar, its hours or time off, list bookings or book for someone |
| core-api | POST | `/admin/scheduling/resources/{id}/time-off` | R1-07 | ops | Ops lists calendars and slots but cannot edit a calendar, its hours or time off, list bookings or book for someone |
| core-api | POST,GET | `/v1/scheduling/bookings` | R1-07 | web | no 'my bookings' list and no self-booked consultation (bookings are reached only from a project or a message link) |
| core-api | GET | `/admin/logistics/holidays` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | PUT,DELETE | `/admin/logistics/holidays/{date}` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | GET | `/admin/logistics/parcel-defaults` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | PUT | `/admin/logistics/parcel-defaults/{categoryId}` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | GET | `/admin/logistics/serviceability` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | GET,POST | `/admin/logistics/shipments` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | POST | `/admin/logistics/shipments/{id}/book` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | POST | `/admin/logistics/shipments/{id}/cancel` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | POST | `/admin/logistics/shipments/{id}/poll` | R1-09, R1-48 | ops | shipment queue, booking/cancel/poll, serviceability check, holidays and parcel defaults (logistics.md §10 'Screens that remain') |
| core-api | GET | `/admin/commerce/buy-box` | R1-12 | ops | Ops cannot see an offer's stock movements or the buy box (the routes exist; no screen calls them) |
| core-api | GET | `/admin/commerce/offers/{offerId}/movements` | R1-12 | ops | Ops cannot see an offer's stock movements or the buy box (the routes exist; no screen calls them) |
| core-api | POST | `/v1/orgs/{orgId}/offers/sync` | R1-12 | seller | Seller Hub has no offer-file sync (Ops has one) |
| identity | GET | `/v1/me/invitations` | R2-30 | seller, web | invitee has no screen to see, accept or decline an invitation (e2e accepts through the API) |
| identity | POST | `/v1/me/invitations/{membershipId}/accept` | R2-30 | seller, web | invitee has no screen to see, accept or decline an invitation (e2e accepts through the API) |
| identity | POST | `/v1/me/invitations/{membershipId}/decline` | R2-30 | seller, web | invitee has no screen to see, accept or decline an invitation (e2e accepts through the API) |
| core-api | GET | `/admin/warranties/{id}` | R2-40 | ops | Ops lists warranties but cannot open or void one (W5) |
| core-api | POST | `/admin/warranties/{id}/void` | R2-40 | ops | Ops lists warranties but cannot open or void one (W5) |
| core-api | POST | `/admin/ads/campaigns/{id}/days/{day}/void` | R3-05 | ops | Ops cannot void a disputed day's clicks or issue the monthly statements by hand (the job does) |
| core-api | POST | `/admin/ads/statements/issue` | R3-05 | ops | Ops cannot void a disputed day's clicks or issue the monthly statements by hand (the job does) |
| core-api | GET,PUT | `/v1/orgs/{orgId}/ads/campaigns/{id}` | R3-05 | seller | Seller Hub lists campaigns and changes status but cannot open or edit one |
| core-api | POST | `/admin/pricing/seller-promotions/{id}/end` | R3-06 | ops | Ops cannot end a seller's promotion (S8) |
| core-api | GET,PUT | `/v1/orgs/{orgId}/promotions/{id}` | R3-06 | seller | Seller Hub lists promotions and changes status but cannot open or edit one |
| core-api | POST | `/admin/pricing/levy-rates` | R3-15 | ops | Ops pricing page lists levy rates ("Finance adds rates") but has no add form |
| payments | GET | `/v1/tax/levies` | R3-16, R3-17 | ops | Finance tax page offers GSTR-8, TDS 194-O and labour levies; the levies and withholding-heads return inputs have no tab |
| payments | GET | `/v1/tax/withholdings` | R3-16, R3-17 | ops | Finance tax page offers GSTR-8, TDS 194-O and labour levies; the levies and withholding-heads return inputs have no tab |
| payments | GET | `/v1/einvoices` | R3-18 | ops | Finance's e-invoice (IRN) queue: list, detail, retry, cancel |
| payments | GET | `/v1/einvoices/{invoiceId}` | R3-18 | ops | Finance's e-invoice (IRN) queue: list, detail, retry, cancel |
| payments | POST | `/v1/einvoices/{invoiceId}/cancel` | R3-18 | ops | Finance's e-invoice (IRN) queue: list, detail, retry, cancel |
| payments | POST | `/v1/einvoices/{invoiceId}/retry` | R3-18 | ops | Finance's e-invoice (IRN) queue: list, detail, retry, cancel |
| core-api | GET | `/admin/customise/documents` | R3-30 | ops | document-template editor with preview (adaptability.md: 'an Ops editor page' not built; generic draft form serves) |
| core-api | POST | `/admin/customise/documents/preview` | R3-30 | ops | document-template editor with preview (adaptability.md: 'an Ops editor page' not built; generic draft form serves) |
| core-api | GET | `/admin/customise/providers` | R3-32 | ops | provider instances list and 'test connection' (adaptability.md: console screens not built) |
| core-api | POST | `/admin/customise/providers/{itemId}/test` | R3-32 | ops | provider instances list and 'test connection' (adaptability.md: console screens not built) |
| core-api | GET | `/admin/customise/versions/{id}` | R3-38 | ops | a version's detail page (adaptability.md: 'Not yet ... the route is ready') |
| identity | PATCH,DELETE | `/v1/orgs/{orgId}/addresses/{addressId}` | TD-01, TD-04 | web | a business's sites can be listed and added but not edited or archived |
| core-api | POST | `/v1/rfqs/{id}/approval` | TD-05 | web | RFQ page has checkout but no 'ask for approval' of the chosen bids |
| core-api | GET | `/admin/order-exceptions/{id}` | TD-09 | ops | exception workspace: open, take, assign, respond, resolve (supplier-fulfilment.md §7 item 6) |
| core-api | POST | `/admin/order-exceptions/{id}/assign` | TD-09 | ops | exception workspace: open, take, assign, respond, resolve (supplier-fulfilment.md §7 item 6) |
| core-api | POST | `/admin/order-exceptions/{id}/resolve` | TD-09 | ops | exception workspace: open, take, assign, respond, resolve (supplier-fulfilment.md §7 item 6) |
| core-api | POST | `/admin/order-exceptions/{id}/respond` | TD-09 | ops | exception workspace: open, take, assign, respond, resolve (supplier-fulfilment.md §7 item 6) |
| core-api | POST | `/admin/order-exceptions/{id}/take` | TD-09 | ops | exception workspace: open, take, assign, respond, resolve (supplier-fulfilment.md §7 item 6) |
| core-api | GET,PUT | `/v1/orgs/{orgId}/addresses/{addressId}/site-facts` | TD-09 | web | a business site's facts (the personal-address form exists) |
| core-api | POST | `/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/corrections` | TD-10 | web | receipt corrections (goods-receiving.md §8 item 7: "a web form for corrections") |
| core-api | POST | `/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/corrections` | TD-10 | web | receipt corrections (goods-receiving.md §8 item 7: "a web form for corrections") |
| core-api | POST | `/v1/orgs/{orgId}/spec-approvals/{approvalId}/withdraw` | TD-10 | web | withdrawing a specification-approval request |
| core-api | GET | `/admin/seller-orders/{id}/returns` | TD-11, TD-10 | ops | Ops returns screen: list, decide, retry refund; record a shortfall |
| core-api | POST | `/admin/seller-orders/{id}/returns/{returnId}/decision` | TD-11, TD-10 | ops | Ops returns screen: list, decide, retry refund; record a shortfall |
| core-api | POST | `/admin/seller-orders/{id}/returns/{returnId}/refund/retry` | TD-11, TD-10 | ops | Ops returns screen: list, decide, retry refund; record a shortfall |
| core-api | POST | `/admin/seller-orders/{id}/shortfall` | TD-11, TD-10 | ops | Ops returns screen: list, decide, retry refund; record a shortfall |
| core-api | POST | `/v1/orgs/{orgId}/matching/{orderId}/documents` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | POST | `/v1/orgs/{orgId}/matching/{orderId}/documents/{documentId}/confirm` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | POST | `/v1/orgs/{orgId}/matching/{orderId}/documents/{documentId}/withdraw` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | POST | `/v1/orgs/{orgId}/matching/{orderId}/documents/extract` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | GET,POST | `/v1/orgs/{orgId}/quotations` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | POST | `/v1/orgs/{orgId}/quotations/{documentId}/confirm` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | POST | `/v1/orgs/{orgId}/quotations/{documentId}/withdraw` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | POST | `/v1/orgs/{orgId}/quotations/extract` | TD-15 | web | buyer records/reads a supplier invoice it was handed; supplier quotations page (invoice-matching.md §8 Left) |
| core-api | GET | `/admin/seller-orders/{id}/handovers` | TD-19 | ops | handover panel on Ops' order page (handover.md: comes with TD-09's Ops screen) |
| core-api | GET | `/admin/shared-trips` | TD-24 | ops | shared trips list, detail, re-sequence (shared-transport.md: 'Ops: none yet') |
| core-api | GET | `/admin/shared-trips/{id}` | TD-24 | ops | shared trips list, detail, re-sequence (shared-transport.md: 'Ops: none yet') |
| core-api | POST | `/admin/shared-trips/{id}/sequence` | TD-24 | ops | shared trips list, detail, re-sequence (shared-transport.md: 'Ops: none yet') |
| core-api | POST | `/v1/orgs/{orgId}/rate-agreements/{agreementId}/versions` | TD-27 | web | buyer cannot propose a new version of an agreement |

## (d) Unclear, or superseded by another route (12)

| Service | Method | Path | Task | App | Why |
|---|---|---|---|---|---|
| identity | GET,PATCH | `/v1/orgs/{orgId}` | R0-05 | - | org profile read/rename; apps read orgs through /v1/me and core-api network profiles |
| payments | GET | `/v1/customers/{customerRef}/summary` | R0-06 | ops | generic Finance reads; Ops uses ledger export, manual entries and the runs list; customer summary superseded by core-api statement |
| payments | GET | `/v1/ledger/balances` | R0-06 | ops | generic Finance reads; Ops uses ledger export, manual entries and the runs list; customer summary superseded by core-api statement |
| payments | GET | `/v1/ledger/journal-entries/{entryId}` | R0-06 | ops | generic Finance reads; Ops uses ledger export, manual entries and the runs list; customer summary superseded by core-api statement |
| payments | GET | `/v1/reconciliation/runs/{runId}` | R0-06 | ops | generic Finance reads; Ops uses ledger export, manual entries and the runs list; customer summary superseded by core-api statement |
| core-api | GET | `/v1/orgs/{orgId}/price-list` | R1-11 | seller | a seller's own anchor price list (Ops loads it, D16); Seller Hub works offers instead |
| core-api | GET | `/admin/checkouts/{id}` | R1-48 | ops | Ops works seller orders; a checkout-level view is unused |
| core-api | GET,PUT | `/admin/logistics/vehicle-bands` | R2-55 | ops | superseded: folded into the settings register (R2-74); pickup-otp.md still says "no Ops screen yet" |
| core-api | GET | `/v1/cities/{slug}` | R3-01 | web | apps read /v1/cities (list); single-city read unused |
| core-api | GET | `/admin/customise/items/{id}` | R3-13 | ops | Ops uses the items list and key history instead |
| core-api | GET | `/v1/orgs/{orgId}/receipts` | TD-10 | web | cross-order receipts list for a business; receiving is shown per order |
| core-api | GET | `/v1/orgs/{orgId}/rate-agreements/{agreementId}/call-offs/{callOffId}` | TD-27 | web | agreement page lists call-offs and acts on them; detail read unused |

## Known and already reopened (TD-17, TX-05, TX-06): listed only (52)

| Service | Method | Path | Task | App | Why |
|---|---|---|---|---|---|
| core-api | GET | `/admin/supplier-credit` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/admin/supplier-credit/{accountId}` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/admin/supplier-credit/{accountId}/pause` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/admin/supplier-credit/{accountId}/resume` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/v1/cart/supplier-credit` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/v1/orgs/{orgId}/credit-accounts` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/v1/orgs/{orgId}/credit-accounts/{accountId}` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/credit-accounts/{accountId}/over-limit/{id}/decide` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/credit-accounts/{accountId}/payments` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/credit-accounts/{accountId}/payments/{paymentId}/reverse` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | PUT | `/v1/orgs/{orgId}/credit-accounts/{buyerOrgId}` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | PUT | `/v1/orgs/{orgId}/credit-offer` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/v1/orgs/{orgId}/supplier-credit` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/v1/orgs/{orgId}/supplier-credit/{accountId}` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/supplier-credit/{accountId}/accept` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/supplier-credit/{accountId}/over-limit` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/supplier-credit/{accountId}/over-limit/{id}/withdraw` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | POST | `/v1/orgs/{orgId}/supplier-credit/{accountId}/payments/{paymentId}/flag` | TD-17 | web, seller, ops | supplier credit (known) |
| core-api | GET | `/admin/orgs/{orgId}/invoice-discounting` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | GET | `/v1/orgs/{orgId}/invoice-discounting` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | POST | `/v1/orgs/{orgId}/invoice-discounting/consents/{consentId}/revoke` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | POST | `/v1/orgs/{orgId}/invoice-discounting/requests` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | GET | `/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | POST | `/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/accept` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | POST | `/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/withdraw` | TX-05 | seller, ops | invoice discounting (known) |
| core-api | GET | `/admin/rentals/bookings` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/admin/rentals/bookings/{id}` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/admin/rentals/disputes` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/admin/rentals/disputes/{id}/decide` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/orgs/{orgId}/rentals/bookings` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/orgs/{orgId}/rentals/bookings/{id}` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/bookings/{id}/cancel` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/bookings/{id}/confirm` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/bookings/{id}/decline` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/bookings/{id}/handover` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/bookings/{id}/return` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/bookings/{id}/settle` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET,POST | `/v1/orgs/{orgId}/rentals/equipment` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | PUT | `/v1/orgs/{orgId}/rentals/equipment/{id}` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET,POST | `/v1/orgs/{orgId}/rentals/equipment/{id}/blocks` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | DELETE | `/v1/orgs/{orgId}/rentals/equipment/{id}/blocks/{blockId}` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/orgs/{orgId}/rentals/equipment/{id}/status` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/rentals/bookings` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/rentals/bookings/{id}` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/rentals/bookings/{id}/accept-claim` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/rentals/bookings/{id}/cancel` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/rentals/bookings/{id}/dispute` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/rentals/equipment` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/rentals/equipment/{id}` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | GET | `/v1/rentals/equipment/{id}/availability` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/rentals/equipment/{id}/bookings` | TX-06 | web, seller, ops | equipment rental (known) |
| core-api | POST | `/v1/rentals/equipment/{id}/quote` | TX-06 | web, seller, ops | equipment rental (known) |
