# Warranty wallet, service requests and claims — design

| | |
|---|---|
| **Status** | v1.1, 2026-10-23: the wallet built (R2-40, see "Built (R2-40)"); service requests and claims built (R2-41, see "Built (R2-41)") against the defaults in §9 |
| **Plan task** | R2-40, R2-41 |
| **Inputs** | R2 plan §6 rows R2-40 and R2-41, U1 (`aftersales` module), §5.3 (warranty and service request are audited machines); PRD §3 ("after handover, nobody picks up the phone"), §5 (warranty registration), §14 (Support & Aftersales); compliance note §5.6 (warranty liability sits with the supplier); `marketplace-orders.md` (returns and replacements, M7, Q8–Q9); `support.md` (links, deadlines S3–S4, the breach sweep); `catalogue.md` (products); `media.md` (`attachment`, `site_photo`, `proof_photo`) |
| **Deployable** | `services/core-api` new module `aftersales` (warranties, service requests, the SLA sweep), `catalogue` (warranty terms on products), `commerce` (warranty returns, one event), `support` (a ticket's link to a request); one migration `00NN_warranties` (number assigned at build); `packages/contracts` (events), `packages/authz` (two permissions); `services/comms` (messages); `apps/web` (wallet, requests), `apps/seller` (warranty claims), `apps/ops` (aftersales queue, terms on products) |

---

## In this product

The aftersales module is shared, with a feature per product (editions.md §2.2, link L13). This
product has **goods warranties and returns**: a product warranty per delivered order line, and a
claim the seller answers through a warranty return. Service warranties on finished work, the
vendor's free revisit, paid requests booked as quick jobs, and AMC plans are the other product's:
nothing here registers a service warranty, and a paid request's booking answers `FEATURE_OFF`.
Their columns and states stay in the shared tables (E3). This note describes the goods side.

## Built (R2-40)

The wallet's parts of this design: W1, W2, W5's void on a full return, §2's `aftersales_warranties` and Catalogue's terms, the reminder and expiry of §3's WARRANTY machine, and §4's wallet, document and Ops routes. Migration `0103_warranties`. Where the build settles or departs from the draft:

- **Registration in process, not through the inbox** (§6): Commerce calls Aftersales in the delivery's transaction (`work.deliver`, as samples do). It runs in a savepoint: a failed registration is logged and never undoes the delivery. W1's unique index and `on conflict do nothing` make a replay or a race register once. No new event routes to core-api are needed; §6's AWS row stays for R2-41's events.
- **Reconciliation**: once a day per process, after the reminder hour, the sweep applies again what was delivered or refunded as a return over the last `aftersales.warranties.reconcile_days` (3): W1 makes the rerun register nothing that exists, so only what a failed hook missed is registered, and fully returned lines still active are voided. A repair is logged and counted (`platform/aftersales WarrantiesRepaired`). Within that window a product that gained terms after the delivery would register on the rerun (Q2's "nothing retroactive" holds beyond it); the owner may prefer a narrower window.
- **A cover already over when it registers** lands `expired`, audited, with no registration message.
- **W2, as built**: `ends_on` is the day before the same day-of-month `months` later; when that month lacks the day (31 January + 1 month), cover runs to that month's last day (28 or 29 February). `starts_on` is the IST date of the order's `delivered_at`. `warranty-rules.ts` is `modules/aftersales/rules.ts`, with property tests.
- **W5**: the line returned in full is voided when the return's refund starts (`void_reason` `returned`); Ops void with a note (`POST /admin/warranties/:id/void`, `void_reason` `ops`).
- **The sweep** (§3, Q8) runs from `aftersales.warranties.reminder_hour_ist` (8): it expires warranties past `ends_on`, then publishes `aftersales.warranty.expiring.v1` once, `aftersales.warranties.reminder_days` (30) before the end; a cover shorter than the lead time is not reminded. Both are settings in the register, as is `aftersales.warranties.max_documents` (5; the schema's cap is 10).
- **Messages**: `aftersales.warranty.registered.v1` (new: the customer hears a warranty is in the wallet) and `.expiring.v1`, routed by Comms to the customer with a link to `/account/warranties/:id`; `aftersales.` reaches Comms locally and in Terraform.
- **Documents**: `PUT /v1/warranties/:id/documents` takes the customer's own `attachment` uploads (web's `/api/uploads/document`) with the warranty's `version` (a stale page is refused); a void warranty's cannot change. Files are checked before anything is claimed and claimed once the list is saved, so a refused save leaves new uploads to expire as unclaimed ones do; a file on the warranty whose upload has since gone is dropped rather than blocking the save. A removed file is not released: Media keeps a claimed attachment until its owner deletes it.
- **Damage claims do not void** (W5 covers returns only): a delivered order's damage claim refunded in full (materials-orders.md C5–C7) leaves the line's warranty active, since the goods stay with the customer and the claim settles their condition on arrival, not the cover; Ops void it with a note where it should not stand. **For the owner** to confirm.
- **Invoices**: an order line's warranty lists the order's goods invoice and credit notes from Payments. A marketplace order's detail names its checkout, whose page is the customer's order page.
- **Ops**: `GET /admin/warranties?customerId=&status=` and `/:id` (`aftersales:read`), the void (`aftersales:manage`); both permissions for admin, ops and support. Terms are edited on the product page (`PUT /admin/catalogue/products/:id/warranty`, by version, only the terms); the full product write takes them too. Support's ticket page shows the customer's warranties.
- **Not built here** (R2-41): service requests and claims, `SERVICE_REQUEST`, warranty returns, the support link and the SLA sweep (W3, W4, W5's partial index, W6).

## Built (R2-41)

Service requests and claims: W3–W6, §2's `aftersales_service_requests`, Commerce's warranty returns and Support's link, §3's SERVICE_REQUEST machine and §4's routes. Migration `0107_service_requests`. Where the build settles or departs from the draft:

- **Hooks in process, no new event routes** (§6): as R2-40 did for registration. Commerce's replacement arriving calls Aftersales in the return's transaction (`WarrantyHooks.replaced`); `commerce.seller_order.replaced.v1` is not published. §6's AWS row is not needed beyond `aftersales.` to Comms, which R2-40 routed.
- **Deadlines are settings** (Q6): `aftersales.requests.seller_respond_hours` (48), `seller_resolve_days` (14), stamped on each claim when filed. The response is met by the seller's first answer (accept or decline); the resolution by the request ending. A breach raises the level by one per deadline and is recorded once (`respond_breached_at`, `resolve_breached_at`, `skip locked`).
- **W3 at filing**: `routeOf` reads the warranty's own dates on the IST day, so a cover past its end that the 08:00 sweep has not yet expired is no longer a claim, and a claim filed on the last day is a claim.
- **The seller's photos**: a product claim needs at least one of the customer's photos, since the warranty return carries them (its table requires one).
- **Warranty returns** (W6): `commerce_returns.kind` `warranty` with `service_request_id`; its value lines are the goods' value as the order priced them (the e-way bill and the declared value), never refunded. The customer's return (M7: one per order) and every reader of returns for money, damage exceptions, insights and the seller's "orders with a return" read `kind = 'return'` only. The seller's own steps on the order (`…/return/received`, `…/return/replaced`) act on the open customer return, else the open warranty return. Without stock the warranty return waits in `received` (the sweep tries again every 15 minutes), and the seller may send its own unit through `…/return/replaced` whoever carried the order (Q4). Accepting again for the same request answers the same return.
- **Support**: `serviceRequestId` on customer and staff ticket links (the customer's own only) and as a filter of Support's queue, which then lists every status; the Ops request page lists the linked tickets.
- **Accept and override** claim the step under the request's lock first (`in_progress` with no return yet), then open the warranty return: Commerce's refusal puts the request back as it was (`aftersales.request.return_refused`), and a request closed meanwhile withdraws the return it opened (`return_opened` records the return).
- **Ops close** of a seller claim withdraws its warranty return unless the replacement has left (the pickup cancelled if not collected; goods already back stay with the seller; Q4). The return machine therefore lets a return end `picked_up` or `received`; a customer's return is still withdrawn only before pickup.
- **Messages**: `aftersales.request.opened.v1` to the seller's owners (Seller Hub `/warranty-claims/:id`), `.sla_breached.v1` to `list:support` (Ops `/aftersales/:id`).

## 1. Purpose and boundary

Every warranty a customer earns on {Brand} lands in one **wallet**: a **product warranty** for each delivered order line whose product carries warranty terms. Each shows its terms, start and end dates, the order's invoices and the customer's own documents (a warranty card, a bill); a reminder goes 30 days before it ends. From a warranty the customer files a **service request** in one tap. If the warranty is in force it is a **claim** to the **seller** of the product, who replaces it through the **returns machinery**. Claims run against SLA deadlines in an Ops **aftersales queue**; a support ticket can link to any request.

It does **not**: move money for a claim (a replacement ships under the original invoice, marketplace-orders.md Q9); refund a product after its order was released; give a {Brand} guarantee.

| # | Invariant |
|---|---|
| W1 | One warranty per source: per delivered order line (`order_line`, order id, line number), a unique index; registering again does nothing. Sample orders and products without terms register none |
| W2 | `ends_on` is the day before the same day-of-month `months` later; when that month lacks the day, cover runs to that month's last day (31 January + 1 month → 28 or 29 February); `starts_on` is the IST date of the order's delivery; the terms and months are copied from Catalogue when registered and never change |
| W3 | A request is a claim only when its warranty is `active` and today (IST) ≤ `ends_on` when it is filed. The route is fixed at filing: `seller` for a product warranty in force (`paid` otherwise, whose booking is the other product's and refused here) |
| W4 | Every claim has both SLA deadlines (`respond_by`, `resolve_by`), a database check; a missed deadline is recorded once, raises the level and alerts Support (support.md S4's sweep) |
| W5 | One live request per warranty (partial unique index); a line returned in full voids its warranty |
| W6 | A warranty return moves no money: it never disputes, refunds or reschedules the order's hold and never changes the order's status; its outcome is `replace` |

## 2. Data model

**`catalogue_products`** gains `warranty_months` (int null, 1–120) and `warranty_terms` (text null, ≤ 2,000); both or neither (check).

**`aftersales_warranties`** (`wty_…`): `customer_id`, `kind` (`product` here), `source_kind` (`order_line` here), `source_id`, `line_no`, `variant_id`, `product_id`, `title` (≤ 200), `party_org_id` (the seller), `address_id` (the site), `months`, `terms`, `starts_on`, `ends_on` (dates), `document_ids` (≤ 5 of the customer's own `attachment` uploads), `status` (`active` · `expired` · `void`), `void_reason`, `reminded_at`, `version`, timestamps. Unique (`source_kind`, `source_id`, coalesce(`line_no`, 0)); index (`customer_id`, `ends_on`), (`status`, `ends_on`).

**`aftersales_service_requests`** (`srq_…`): `warranty_id`, `customer_id`, `route` (`seller` here), `party_org_id`, `description` (≤ 2,000), `photo_ids` (0–6 own `site_photo`s), `status` (§3), `return_id`, `decline_reason`, `resolution`, `respond_by`, `resolve_by`, `responded_at`, `respond_breached_at`, `resolve_breached_at`, `level`, `resolved_at`, `version`, timestamps. Partial unique (`warranty_id`) while not `resolved`, `closed` or `withdrawn` (W5); check W4; index (`status`, `resolve_by`), (`party_org_id`, `status`).

The other product's kinds and columns (service warranties, the revisit's booking and proof photos, a paid request's quick job) stay in these shared tables, unused here.

**`commerce_returns`** gains `kind` (`return` default · `warranty`) and `service_request_id`; the unique on `order_id` becomes partial (`kind = 'return'`), and a warranty return is unique per order while open.

**`support_tickets`** gains `service_request_id` (a link, nullable, like the others).

## 3. State machines

**Warranty** (`WARRANTY` in `warranty-rules.ts`): — → `active` (registered) → `expired` (the 08:00 IST sweep, the day after `ends_on`) · `void` (its line returned in full, or Ops with a reason). Audited as `aftersales.warranty.<state>`.

**Service request** (`SERVICE_REQUEST`):

| From → to | Trigger | Who |
|---|---|---|
| — → `open` | filed from the wallet | customer |
| `open` → `in_progress` | the seller accepts; its warranty return is opened | seller, Ops |
| `open` → `declined` | the seller declines with a reason | seller |
| `declined` → `in_progress` · `closed` | Ops override (the warranty return opened) or uphold (`resolution`) | Ops |
| `in_progress` → `resolved` | the replacement delivered for its return | event |
| `open` · `declined` → `withdrawn`; any live → `closed` | the customer withdraws; Ops close with a `resolution` | customer, Ops |

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/warranties` · `GET /v1/warranties/:id` | customer | The wallet, active first by `ends_on`; one with terms, source, invoices (Payments, as the order page lists them), documents and requests |
| `PUT /v1/warranties/:id/documents` | the owner | `documentIds` (≤ 5 own `attachment`s) |
| `POST /v1/warranties/:id/requests` | the owner | `description`, `photoIds`; W3 picks the route; 409 `REQUEST_OPEN`; answers the request |
| `GET /v1/service-requests` · `/:id`; `POST …/:id/withdraw` | the owner | §3 |
| `GET /v1/orgs/:orgId/warranty-claims?status=` · `POST …/:id/accept` · `/decline` | `org:orders:read` · `:manage` | The seller's claims; accept opens the warranty return (`lines`); decline needs a `reason` |
| `GET /admin/aftersales/requests?status=&route=&breached=` · `/:id` | `aftersales:read` | The queue, deadlines first, with linked tickets |
| `POST /admin/aftersales/requests/:id/override` · `/close` · `/assign` | `aftersales:manage` | Override a decline; close with a `resolution`; take it |
| `GET /admin/warranties?customerId=` · `POST /admin/warranties/:id/void` | `aftersales:read` · `:manage` | |
| `PUT /admin/catalogue/products/:id` | `catalogue:manage` | Gain `warrantyMonths`, `warrantyTerms` |
| `POST /v1/support/tickets` · `/admin/support/tickets` | as before | Gain `serviceRequestId` (the customer's own) |

New permissions in `packages/authz/src/permissions.ts`: `aftersales:read` (admin, ops, support), `aftersales:manage` (admin, ops, support).

## 5. Rules (pure)

- `warranty-rules.ts`: `warrantyEnd(startsOn, months)` (W2); `coveredOn(warranty, today)`; the route (W3); `WARRANTY`.
- `request-rules.ts`: `requestDeadlines(route, from)`: the seller 48 h to answer / 14 days to replace; `SERVICE_REQUEST`.

## 6. Calls to other modules

- **Registration** (core-api's inbox, each applied once): `commerce.seller_order.delivered.v1` (the order's lines through Commerce's index, terms through Catalogue's). `commerce.seller_order.refund_started.v1` with `cause = 'returned'` voids lines returned in full.
- **Commerce** (`returns.requestWarranty(order, lines, photos, requestId)`): W6; the pickup and replacement shipments, stock sold from the same offer and the seller-delivery steps exactly as a `replace` return; publishes new `commerce.seller_order.replaced.v1` (ids only) when the replacement is delivered.
- **Support**: the link column and its filter.
- **Comms**: `aftersales.warranty.expiring.v1` (customer), `aftersales.request.opened.v1` (the seller's owners), `aftersales.request.sla_breached.v1` (`list:support`).

| Owner | AWS |
|---|---|
| **(owner)** | EventBridge: `commerce.seller_order.delivered.`, `commerce.seller_order.refund_started.` and `commerce.seller_order.replaced.` to core-api's events queue; `aftersales.` to Comms' |

## 7. Failure modes

| Case | Behaviour |
|---|---|
| An event arrives twice, or a product gains terms later | W1's index: once; nothing registers retroactively (Q2) |
| The replacement's stock has gone | The warranty return waits in `received`; the seller ships one itself (`…/return/replaced`) or Ops close the request; never a refund (Q4) |
| A claim filed on its last day | W3 at filing decides: still a claim |
| The sweep runs twice | `skip locked` and the breach columns record each breach once (W4) |

## 8. Tests

- Pure: `warrantyEnd` (month ends, 29 February, 120 months), coverage on the last day, routes, deadlines, both machines.
- Integration (`aftersales-warranties.test.ts`): **the plan's verify**: every delivered order line with terms appears once (replayed events, a line without terms, a sample order, a two-seller checkout); end dates from delivery; every claim has deadlines and the sweep records a breach once; a seller claim → warranty return → replacement delivered → `resolved` with the order's hold untouched; W5; permissions and audit.
- Apps: web wallet and request screens, seller claims, Ops queue; Playwright `apps/web/e2e/warranties.spec.ts`.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | When a warranty starts | **Delivery date** |
| Q2 | Where terms come from | **Catalogue: per product**, copied at registration |
| Q3 | Who answers a product claim | **The seller**, with the product's consumer-care contact shown as the manufacturer's route |
| Q4 | A product that cannot be replaced (**for the owner**) | **Replacement only**; no refund after release; Ops close with advice |
| Q6 | SLAs | **Seller: 48 h to answer, 14 days to replace**; calendar time |
| Q8 | Reminders | **One, 30 days before `ends_on`**, at 08:00 IST |
