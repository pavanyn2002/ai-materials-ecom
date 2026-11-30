# Trade buying extras — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-21: built against the defaults in §9 |
| **Plan task** | R2-19 |
| **Inputs** | R2 plan §6 row R2-19 and D27 (store pickup); `trade-accounts.md` (T1–T5, Q2: tiers by volume deferred to R2); `marketplace-orders.md` (checkouts, seller orders, M-rules); `pickup-otp.md` (codes checked at a door, P1–P5); `invoices-and-tax.md` (goods invoices and credit notes in Payments); `procurement.md` (a job's project); `client-boards.md` (a board converted into the cart) |
| **Deployable** | `services/core-api` module `commerce` (order labels, trade statements, scheduled reorders, store pickup; migration `0088_trade_extras`), `pricing` (volume rules), `network` (the daily tier assignment); `services/payments` (invoices by id); `services/comms` (two messages); `apps/web` (labels, statements, reorders, pickup at checkout); `apps/seller` (ready for pickup, the code at the counter); `apps/ops` (volume rules) |

---

## 1. Purpose and boundary

Contractors and designers buy for many clients and jobs. R2-19 gives them five things:

1. **Labels:** each order can carry the **client** and the **project** it was bought for, in the buyer's own words, so orders are found and totalled by them.
2. **A monthly trade statement** per trade account: every goods invoice and credit note of the month for the business, with totals, as a PDF.
3. **Scheduled reorders:** a saved list of materials that comes back on its day, priced again, for the buyer to put in the cart and pay; nothing is ever paid without the buyer.
4. **Store pickup** (D27): a consignment from a seller's location can be collected there instead of delivered: no freight, and the seller checks the buyer's code at the counter.
5. **Tiers by volume** (trade-accounts.md Q2): Ops set rules ("₹5 lakh in 90 days → gold"); each day a business whose spend meets a higher tier's rule moves up to it.

It does **not**: keep a payment mandate or charge a reorder (the buyer pays at checkout as for any cart); lower a tier on its own (Ops do); run experience centres (D27: an owner business decision).

| # | Invariant |
|---|---|
| E1 | A checkout's labels are its buyer's: `client` and `project` (each ≤ 60, trimmed, optional), set at checkout or changed later by the buyer; they never change money, invoices or the frozen buyer (T3) |
| E2 | A trade statement for a business and a month lists every goods invoice and credit note Payments issued in that month (IST) for the business's paid checkouts, and its totals are their sums: credit notes subtract. It is computed from Payments' invoices each time, never stored as money |
| E3 | A reorder holds lines (variant, quantity; 1–50) and a schedule (every 1–12 weeks, or monthly on a day 1–28); on its day it is priced again at its place and the buyer is told; putting it in the cart sets those lines (as BOQs do), and nothing is paid until the buyer pays the checkout |
| E4 | A pickup consignment is one from a seller's location whose buyer chose pickup at checkout: it has no freight and no shipment; the seller marks it ready (the order's `dispatched`), the buyer gets a code, and the order is delivered only when the seller enters that code (HMAC-checked, 5 attempts lock it, a new code at most 5 times), as `pickup-otp.md` checks a driver's. Above ₹50,000 the goods still move under an e-way bill: the seller marks it ready with the bill's number, or the buyer's vehicle and one is generated (`gst-services.md` G2) |
| E5 | A volume rule is (tier, 90-day spend at least); each day, a verified trade business whose spend meets a rule for a tier with a larger default discount than its own moves to that tier, audited as the system; a tier is never lowered by a rule; Ops' own change (SVC-8) stays as it is |

## 2. Data model

**`commerce_checkouts`** gains `client_label`, `project_label` (null, ≤ 60) and `pickup_location_ids` (text[], the locations the buyer collects from). Index (`buyer_org_id`, `client_label`) where not null.

**`materials_orders`**: `delivery_mode` gains `pickup`; it gains `pickup_code_hmac`, `pickup_code_issued_at`, `pickup_code_issues`, `pickup_code_attempts`, `picked_up_at` (as `logistics_shipments`' pickup columns, migration 0078).

**`commerce_reorders`** (`rod_…`): `customer_id`, `buyer_org_id` (null: for oneself), `name` (≤ 60), `lines` (jsonb `{variantId, quantity}`, 1–50), `cadence` (`weeks` · `monthly`), `every_weeks` (1–12) or `day_of_month` (1–28), `city`, `pincode`, `next_on` (date, IST), `last_offered_on`, `status` (`active` · `paused` · `ended`), `version`, timestamps. Index (`status`, `next_on`); at most 20 live per customer.

**`pricing_trade_volume_rules`**: `tier`, `min_spend_paise` (> 0), `effective_from`, `created_by`, `created_at`; the rule in force per tier is its latest `effective_from` ≤ now.

`commerce_reorders` also keeps `last_attempted_at`: the daily sweep takes the ones tried longest ago first, so one that keeps failing does not hold the batch. Migration `0090_pickup_eway` adds it and drops 0088's pickup exemption from `materials_orders_ck`'s e-way bill clause.

Payments: no table changes; `GET /v1/invoices` takes `ids` (≤ 200) and `issuedFrom`/`issuedTo` (ISO times, the end left out), so a statement asks only its month's documents, at most four calls at a time.

## 3. State machines

- A reorder (`REORDER` in `reorder-rules.ts`): — → `active` → `paused` ↔ `active` → `ended`. On its day (08:00 IST sweep, like the projects digest) an `active` one is offered: `last_offered_on` set, `next_on` moved on, `commerce.reorder.due.v1` sent.
- A pickup order: `confirmed` → `dispatched` (seller: ready; the code issued) → `delivered` (seller: the buyer's code) → as any delivered order (M-rules: claims, returns, release). A new code may be asked while `dispatched`.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/checkouts` | customer | gains `clientLabel`, `projectLabel`, `pickupLocationIds` (each must be a location of a consignment in the cart, else 422 `PICKUP_NOT_OFFERED`) |
| `PUT /v1/checkouts/:id/labels` | the buyer | `clientLabel`, `projectLabel` (null clears); E1 |
| `GET /v1/checkouts?client=&project=` | customer | gains filters by label, and answers labels |
| `GET /v1/orgs/:orgId/trade-statement?month=YYYY-MM` | an owner (org:money:read) | E2: invoices and credit notes, each with its order, labels and amounts; totals; by client |
| `POST /v1/orgs/:orgId/trade-statement/document` | an owner (org:money:read) | The month's statement as a PDF (Media's document pipeline); answers the media id to download. Asked again for the same month within 10 minutes, the same request answers unless its render failed; the request and its audit row commit together |
| `GET/POST /v1/reorders`, `GET/PUT/DELETE /v1/reorders/:id` | the owner | Make (from the cart or lines), change, pause, end; at most 20 |
| `GET /v1/reorders/:id/priced` | the owner | E3: its lines priced now at its place (buy box, the cart's buyer) |
| `POST /v1/reorders/:id/cart` | the owner | Sets its lines in the cart; answers `added` and `skipped` |
| `POST /v1/orgs/:orgId/seller-orders/:id/ready-for-pickup` | the seller | A pickup order's `confirmed` → `dispatched`; the code issued. Above ₹50,000, `ewayBillNumber` or the buyer's `vehicleNumber` (else 422 `VEHICLE_REQUIRED`) |
| `POST /v1/orgs/:orgId/seller-orders/:id/picked-up` | the seller | `code`; E4; `delivered` |
| `POST /v1/checkouts/:id/orders/:orderId/pickup-code` | the buyer | A new code (≤ 5 issues), shown once |
| `GET/POST /admin/pricing/trade-volume-rules` | `pricing:manage` | E5's rules |

## 5. Rules (pure)

- `statement-rules.ts`: the month's bounds in IST; a statement's totals (taxable, CGST, SGST, IGST, total; credit notes negative); grouping by client label.
- `reorder-rules.ts`: the next date from a cadence (weekly from the last; monthly on the day); limits; the machine.
- `pickup-rules.ts` in Commerce reuses Logistics' code helpers through its index (`issueCode`, `checkCode`): six digits, HMAC under the platform key over (order, issue, code).
- `volume-rules.ts` in Pricing: the tier a spend earns (the rule with the largest default discount whose threshold is met), and whether it is higher than the current tier.

## 6. Calls to other modules

Payments: `GET /v1/invoices?ids=&issuedFrom=&issuedTo=` for a statement (E2). Media: `requestDocument` for the PDF (as invoices). Comms: `commerce.reorder.due.v1` and `commerce.seller_order.ready_for_pickup.v1` (with the code, never logged), routed to the buyer. Network: verified trade parties and `setTradeTier` as the system for E5. Logistics: no shipment for a pickup consignment.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Payments down while a statement is asked | 503; nothing is cached as money |
| A month with no invoices | An empty statement with zero totals |
| A reorder's variant goes off sale | Its priced view says so; the cart skips it with the cart's code |
| A reorder's day passes while the service is down | The next sweep offers it once and moves `next_on` past today |
| The buyer never comes for a pickup | It stays `dispatched`; the seller may cancel it as any undelivered order (refunded) |
| Five wrong codes at the counter | The code locks; the buyer asks a new one (≤ 5) |
| A rule meets a business already at a higher tier | Nothing changes (E5) |
| A business's tier move fails in the daily sweep | Logged; the others go on, and the day is swept again until a run has no failure |

## 8. Tests

- Pure: statement totals and IST month bounds; reorder dates (weeks, month ends, the 28th); pickup codes (expiry of issues, attempts); the tier a spend earns.
- Integration: **the plan's verify**: a statement's totals equal Payments' invoices of the month, with a credit note; a scheduled reorder is priced again on its day and never paid without the buyer; a pickup order has no freight or shipment and is delivered only with its code; labels set and filtered; the daily tier move up only.
- Apps: web (labels, statement view, reorder screens, pickup choice), seller (ready and the code), ops (volume rules).
- Playwright: a trade buyer picks up at a seller's location (no freight), the seller marks ready and enters the code; the statement shows the order.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | What labels are | **Free text per checkout** (client and project), the buyer's words; Pro's projects keep their own link (procurement.md) |
| Q2 | Statement month | **Calendar month in IST**, by invoice date; a credit note counts in the month it is issued |
| Q3 | Reorder reminder | **One message on the day at 08:00 IST** (Comms), and the account's reorders page |
| Q4 | Pickup choice | **Per seller location**, at checkout, for any located offer; no hours are kept (locations have none) |
| Q5 | Tier rules | **Up only, daily**, from 90-day paid goods spend (`tradeSpend`); Ops lower tiers by hand |
