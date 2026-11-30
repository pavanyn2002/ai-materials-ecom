# Project materials orders — design

| | |
|---|---|
| **Status** | v1.1, 2026-10-17: built (slices A to C); R1-52: the claim window runs from the customer's confirmation of delivery (SVC-5), a rejection takes two Ops members (SVC-8), claim photos go through web's upload route (APP-16) |
| **Plan task** | R1-11 |
| **Inputs** | R1 plan §1 (Wave 1 materials from anchor sellers), §4 (`commerce/`), §5.1 (state machines), §5.2 (price snapshots), §5.3, §5.9 (e-way bills, Rule 46), D6, D9, D14, D15, D16; PRD §5.2–§5.3 (buying, delivery, claims), §8 (seller orders and payouts); compliance note §5.3–§5.4 (TCS, TDS); `catalogue.md` (variants, HSN), `pricing.md` (goods lines, release breakdowns, Q3), `network.md` (eligibility, sellers), `projects.md` (contracted projects), `milestones.md` (holds, disputes, Q3 decided 2026-10-15), `quick-jobs.md` (the pattern reused here), `invoices-and-tax.md`, `payments-ledger.md` |
| **Deployable** | `services/core-api` module `commerce` (new), plus a column in `network`; goods tax invoices and credit notes in `services/payments`; notifications in `services/comms` |

---

## In this product

A project's materials order is a link between the two products of the platform (link L11 in
[editions.md](editions.md) §5): the goods are Materials', the contracted project is Projects'.
This product is Materials alone. Project lookups answer none, the project routes of §5 answer
`FEATURE_OFF`, and Seller Hub hides its project orders section and page. The web, Pro and Ops
pages for project materials (§10) are not part of this product.

The order core this note built stays: `materials_orders`, its lines, the
seller's steps, claims, cancellation, the release and the goods invoices. The store's seller
orders are rows of the same table (`kind = 'marketplace'`, §11a and
[marketplace-orders.md](marketplace-orders.md)). `materials_list_items` stays, empty (E3).

## 1. Purpose and boundary

A contracted project (an accepted quote or package, R1-21) needs materials: tiles, adhesive, plywood, paint. Wave 1 buys them from a few **anchor sellers** that Ops onboarded (D16). Commerce keeps the project's **materials list** (catalogue variants and quantities), the anchor sellers' **price lists**, and **materials orders**: one seller per order, priced by Pricing from that seller's price list, paid in full by the customer into a Payments hold (no COD, D15). The seller confirms, **dispatches** with its tax invoice (issued by the platform on its behalf) and, above ₹50,000, the **e-way bill number**, and **delivers to the site with photo proof**. The customer **confirms the goods arrived** and may raise a **damage claim** within 48 hours of that confirmation; until they confirm, claims stay open until the release (R1-52 SVC-5: the seller's own delivery note starts no clock). Seven days after delivery the hold is **released to the seller** (D14) with TCS, TDS and the commission invoice.

It does **not**:
- keep the catalogue or tax rates (Catalogue, Pricing), addresses (Identity), files (Documents & Media) or who may sell (Network);
- move money or number invoices (Payments; Commerce instructs it with keys derived from the order);
- generate e-way bills (the seller generates its own on the GST portal; the logistics provider does it in Wave 2, R1-09; D9) or carry goods (the anchor seller delivers in Wave 1);
- run the open marketplace (carts, many sellers per checkout, returns: R1-13), vendor procurement (R1-27) or reviews (R1-15);
- show screens: the customer's (web), the seller's (Seller Hub, R1-30) and Ops' (R1-41) screens come later; §10 lists them.

| # | Invariant |
|---|---|
| C1 | An order has one seller and is placed only for a contracted project of the customer, at the project's site; every line is a variant the seller offers in the site's city at the time, at least its minimum quantity |
| C2 | An order's lines and totals are a frozen snapshot of Pricing's goods-line formula over the seller's price list: `amount = taxable + gst` per line and in total, and nothing about them changes once placed (database trigger) |
| C3 | The customer pays the whole amount into one Payments hold before the seller is asked to do anything; the seller sees an order and the site only once it is paid |
| C4 | An order whose consignment value (taxable value plus GST) is above ₹50,000 cannot be dispatched without an e-way bill number; no order is dispatched without the seller's tax invoice |
| C5 | Delivery needs at least one proof photo; the release is scheduled at Payments for exactly 7 days after delivery, and nothing releases the hold while a claim is open (the hold is disputed first) |
| C6 | Each release breakdown releases exactly what the hold still holds: the delivered supply less what claims refunded, with TCS and TDS on that net taxable value, and the commission per line by category |
| C7 | Every refund after the seller's invoice is matched by the seller's credit note for the same lines, so the invoice less its credit notes always equals what the seller is paid on (Payments checks it at release) |
| C8 | A registered supplier's tax invoice carries its registered business address (Rule 46; owner decision 2026-10-15) |

## 2. Data model

### core-api (`core_api` schema)

**`network_parties.registered_address`** (jsonb, null): the principal place of business on the GST registration: `line1`, `line2`, `city`, `state` (two-letter, as Identity's addresses), `pincode`. Its state must be the GSTIN's (Pricing's `gstStateCode`). A registered party cannot submit its application without it. It is not one of the fixed business details (I5): a party moving premises updates it at any time, audited. Network's tax facts give it to Projects and Commerce, which pass it to Payments for every supply invoice (C8), vendors' included.

**`commerce_price_items`** (`cpi_…`): `seller_org_id`, `variant_id`, `city`, `price_paise` (per unit, excluding GST; delivery to site in the city included, Q2), `unit` (GST unit quantity code: `NOS`, `PCS`, `BOX`, `BAG`, `ROL`, `SET`, `LTR`, `KGS`, `SQF`, `SQM`, `MTR`), `min_quantity` (≥ 1), `status` (`active` · `withdrawn`), `updated_by`, timestamps. Unique (`seller_org_id`, `variant_id`, `city`). Orders snapshot the price, so a later change never touches them; every change is audited. Since R1-12 every row is an offer (`offers.md` Q1): the price list's rows are its **city-wide offers** (no location, stock not tracked, one lead day), the routes here read and write only those, and sellers' located offers live in the same table. A materials order takes the seller's best live offer in the site's city that can serve each line (its one price-list row, for an anchor seller), within the offer's maximum and its tracked stock (`OUT_OF_STOCK` otherwise); it reads stock but does not hold it (`offers.md` Q4).

**`materials_list_items`** (`mli_…`): `project_id`, `variant_id`, `quantity` (whole units), `note`, `added_by_kind` (`customer`, `vendor`, `staff`), `added_by`, `status` (`open` · `removed`), timestamps. One open line per project and variant (partial unique index).

**`materials_orders`** (`mto_…`)

| Column | Notes |
|---|---|
| `project_id`, `customer_id`, `seller_org_id` | C1 |
| `address_id`, `city`, `pincode`, `site_state_code` | The project's site from Identity; the state is the place of supply |
| `site_note` | Delivery instructions (floor, lift, contact): personal data, never logged, shown to the seller once paid |
| `wanted_by` | The customer's preferred delivery date (optional) |
| `lines` | jsonb snapshot: `lineNo`, `listItemId`, `priceItemId`, `variantId`, `sku`, `description`, `categoryId`, `hsn`, `unit`, `quantity`, `unitPricePaise`, `taxablePaise`, `gstRateBps`, `gstPaise`, `totalPaise` |
| `taxable_paise`, `gst_paise`, `amount_paise` | Sums of the lines (C2) |
| `seller_state_code`, `interstate` | The seller's GSTIN state against the site's |
| `pricing_version`, `priced_at` | |
| `intent_id`, `hold_id` | Payments (`hold_id` unique) |
| `status` | §3 |
| `promised_date`, `confirmed_at` | The seller's delivery date |
| `invoice_id`, `invoice_number` | The seller's tax invoice, issued at Payments (Q4) |
| `eway_bill_number`, `vehicle_number`, `dispatched_at` | C4; the e-way bill number has 12 digits |
| `proof_photo_ids`, `received_by`, `delivered_at`, `release_at` | C5; `received_by` is the name of whoever took delivery, as the seller types it (personal data) |
| `acknowledged_at` | R1-52 SVC-5: when the customer confirmed the goods arrived (set once, only once delivered). The claim window is `min(acknowledged_at + 48 h, release_at)`, and `release_at` while it is null |
| `release_tried_at` | When the overdue sweep last tried to release the order: the next try waits 15 minutes, and the least recently tried go last (§4) |
| `released_at` | |
| `cancel_reason`, `cancelled_by`, `credit_note_id` | `customer`, `seller`, `staff` or `system`; the credit note when an invoiced order is cancelled |
| `refund_tried_at` | When the sweep last asked for a cancellation's refund or credit note: as `release_tried_at` (§4) |
| `version`, `created_at`, `updated_at` | |

Indexes: (`customer_id`, `created_at`), (`seller_org_id`, `status`), (`status`, `release_at`), (`project_id`). Check constraints tie states to their columns (a dispatched order has its invoice and dispatch time; one above ₹50,000 its e-way bill number; a delivered one its proof, times and release time). A trigger freezes the customer, seller, site, lines, money, intent and hold (C2).

**`materials_order_claims`** (`moc_…`): `order_id` (unique: one claim per order), `customer_id`, `description`, `photo_ids` (the customer's own `site_photo` uploads), `lines` (claimed `lineNo` and `quantity`), `status` (`open`, `rejected`, `accepted`, `refunded`, `settled`), `refund_lines` (accepted lines with their taxable value and GST), `refund_paise`, `reject_requested_by`, `reject_requested_at`, `reject_request_note` (R1-52 SVC-8: a rejection one Ops member asked for; all three or none; cleared when declined, kept once approved), `decided_by` (who accepted, or the second person on a rejection), `decided_at`, `decision_note`, `credit_note_id`, `settled_at`, `settle_tried_at` (when the sweep last failed to settle it: the next try waits 15 minutes, and the least recently tried go last), timestamps.

### Payments (`payments` schema)

- `invoices` gains `issuer_address` (the supplier's registered address on `supply` invoices), `original_invoice_id` (credit notes), `request_key` (unique; a credit note's idempotency key) and kind `credit_note` (prefix `CN`, a series per supplier GSTIN). `entry_id` becomes nullable: a goods invoice is issued at dispatch, before any release entry. The one-per-hold index skips credit notes.
- **`invoice_lines`**: `invoice_id`, `line_no`, `description`, `hsn_code`, `quantity`, `unit`, `taxable_paise`, `gst_rate_bps`, `cgst_paise`, `sgst_paise`, `igst_paise`, `total_paise`. Immutable like invoices.

## 3. State machine (order)

| From → to | Trigger | Who |
|---|---|---|
| — → `pending_payment` | place: the lines priced from the seller's price list; Payments makes the intent (purpose `order`) | customer |
| `pending_payment` → `paid` | `payments.hold.held.v1`; `commerce.materials_order.paid.v2` (v1 with `projectId`, for the attach rate in `kpis.md`) | event |
| `pending_payment` → `cancelled` | `payments.intent.expired.v1` (30 minutes) | event |
| `paid` → `confirmed` | the seller confirms with a delivery date | seller, or Ops for it |
| `paid` → `refunding` | the seller declines (out of stock), with a reason | seller, or Ops for it |
| `confirmed` (no invoice yet) → … | the seller's tax invoice is issued at Payments (`invoice`); the order keeps its state | seller, or Ops for it |
| `confirmed` → `dispatched` | dispatch: the invoice is issued if not yet; the e-way bill number when above ₹50,000 (C4) | seller, or Ops for it |
| `dispatched` → `delivered` | delivery with proof photos and who received it; the release is scheduled at Payments for 7 days on (D14) with Pricing's breakdown | seller, or Ops for it |
| `delivered` (no confirmation yet) → … | the customer confirms the goods arrived (`acknowledged_at`); the order keeps its state and the claim window becomes 48 hours from now, never past the release (SVC-5) | customer |
| `delivered` → `claimed` | the customer raises a damage claim while the window is open: the hold is disputed first | customer |
| `claimed` → `delivered` | a second Ops member approves the rejection another asked for (the dispute is cleared), or an accepted claim's refund is settled: credit note, dispute cleared, release rescheduled with the net breakdown | Ops (two people); the sweep |
| `claimed` → `refunded` | an accepted claim refunded the whole order | event |
| `paid` / `confirmed` → `refunding` | cancelled by the customer before the invoice, or by Ops | customer, Ops |
| `dispatched` → `refunding` | Ops cancel (a failed delivery); the invoice is credited in full | Ops |
| `refunding` → `refunded` | `payments.hold.refunded.v1` for the whole hold | event |
| `delivered` → `released` | `payments.hold.released.v1` (the auto-release, or the sweep) | event |

Any other move is 409 `INVALID_TRANSITION` or a named refusal. Each transition writes an audit row in its transaction. Seller and Ops steps are idempotent by state: a repeat returns the order as it is.

**Claim**: `open` → `rejected` (two Ops members: one asks, with the reason the customer will be given; the claim stays `open` with the request recorded; a different one approves it, or declines it, or the asker withdraws it, and then the claim is `open` with no request) · `open` → `accepted` (one Ops member, with the lines and quantities to refund, at most those claimed; refused while a rejection waits) → `refunded` (`payments.hold.refunded.v1` for the accepted amount; Finance refunds the disputed hold with a second person's approval, as for quick jobs) → `settled` (the sweep: the credit note, the dispute cleared, the release rescheduled). Claim decisions take `commerce:claims:resolve` (R1-52 SVC-8), not `commerce:manage`.

**Why accepting stays one person (SVC-8).** Accepting moves no money: it records the accepted lines and their refund, and the hold stays disputed until Finance refunds it at Payments, which itself takes a Finance requester and a second approver (payments-ledger.md §11). Rejecting lets the whole hold go to the seller with no one else involved, so it is the decision that needs the second person.

## 4. Money

- **Pricing.** Each line is Pricing's `priceGoodsLine`: the price list's unit price × quantity, GST at the HSN's rate (`hsnRate`), CGST/SGST when the seller's GSTIN state is the site's, IGST otherwise. Totals are `sumLines`. No platform fee on materials orders (pricing.md Q3; Q8 below).
- **Payment.** The intent is purpose `order`, reference the order id, key `paymentsKey(orderId, 'pay')`; `POST /v1/materials-orders/:id/pay` reopens the checkout while it is open.
- **Tax invoice (Q4).** The seller's goods tax invoice is issued at Payments **when the goods leave** (CGST Act s.31(1)(a)), on the seller's behalf, in its own `SP` series: one line per order line (description, HSN, quantity and unit, taxable value, rate, tax), the seller's GSTIN, legal name and registered address (C8), the customer as recipient, the site's state as place of supply. The seller quotes its number on the e-way bill. Payments refuses a supplier GSTIN that is not the payee's, lines that do not add up, or more than the hold holds.
- **Release (D14).** At delivery, Commerce schedules the hold's release at `delivered_at + 7 days` with Pricing's `releaseBreakdown`: payee the seller (`seller`, registered), supply = what the hold still holds, its taxable value the order's less any credited, the commission summed per line (`party:<seller>`, then the line's category and its ancestors, then `default`), TCS 0.5% of the net taxable value (intra- or inter-state), TDS under 194-O from the seller's PAN and the year's gross at Payments. The release issues the commission invoice to the seller; the supply invoice was issued at dispatch, and Payments checks that the release's supply equals it less its credit notes (C7). core-api's sweep releases delivered orders 15 minutes past their time that Payments parked (a lapsed payout account, the 194-O threshold crossed since), pricing them afresh, 50 at a time: those never tried first, then the least recently tried, so orders Payments keeps refusing cannot hold back newer ones. Each is tried at most once in 15 minutes (`release_tried_at`, stamped at every try), so a release Payments made whose event is late is not asked for again on every pass.
- **Claims (C5–C7).** A claim disputes the hold before it is recorded. Ops reject (two people, SVC-8; once the second approves, the dispute is cleared and the scheduled release goes ahead, at once if its time passed) or accept lines and quantities: their value (Pricing's goods line for the accepted quantity) is the refund Finance makes on the disputed hold. When the refund lands, the sweep issues the seller's credit note for those lines, clears the dispute and reschedules the release with the net breakdown at the later of the original release time and now; a settlement that fails is tried again 15 minutes on, after the claims not tried yet (`settle_tried_at`). An accepted claim for everything ends the order `refunded`.
- **Cancellation.** The cancelling transaction marks the order `refunding`; then what the hold still holds is refunded (`paymentsKey(orderId, 'refund')`) and, for an invoiced order, the seller's credit note for everything is issued (`paymentsKey(orderId, 'credit')`). A failed call is retried by the sweep with the same keys, each order at most once in 15 minutes and those never asked first (`refund_tried_at`, stamped at every try), so refunds Payments keeps refusing cannot hold back newer ones, and one whose event is late is not asked for on every pass.

## 5. API

Customer (signed in; their own projects and orders):

| Route | Purpose |
|---|---|
| `GET /v1/projects/:projectId/materials` | The list with, per line, the sellers offering it in the site's city (price, unit, GST rate, minimum) and the quantity already ordered; the project's orders |
| `POST /v1/projects/:projectId/materials` · `PUT …/:itemId` · `DELETE …/:itemId` | Add (`variantId`, `quantity`, `note`), change or remove a line |
| `GET /v1/projects/:projectId/materials/offers?q=` | What can be ordered for the site (added 2026-10-16 for the screens): each variant a selling seller prices in the site's city, with its cheapest price, unit, minimum, GST rate and how many sellers offer it; matched on title or SKU, at most 50, by title. The vendor's and Ops' list routes have it too |
| `POST /v1/projects/:projectId/materials-orders/preview` | `sellerOrgId`, `lines` (`itemId`, `quantity`): the priced order, nothing saved; says whether an e-way bill will be needed |
| `POST /v1/projects/:projectId/materials-orders` | Place it: as preview plus `wantedBy`, `siteNote`; `Idempotency-Key`. Returns the order and the checkout |
| `GET /v1/materials-orders?projectId=` · `GET /v1/materials-orders/:id` | The customer's orders; one order with its seller, dates, proof photo links, claim and invoices |
| `POST /v1/materials-orders/:id/pay` | The open checkout again |
| `POST /v1/materials-orders/:id/cancel` | `reason`; before the seller's invoice |
| `POST /v1/materials-orders/:id/received` | R1-52 SVC-5: the customer confirms the goods arrived; once only (a repeat returns the order), only while `delivered`. The order's `acknowledgedAt` and `claimBy` show the new window |
| `POST /v1/materials-orders/:id/claim` | `description`, `photoIds` (own `site_photo` uploads), `lines` (`lineNo`, `quantity`); until `claimBy`: 48 hours after the customer's confirmation, or the release while they have not confirmed |

Seller (org-scoped; new `org:orders:read` for members and `org:orders:manage` for owners), the API Seller Hub (R1-30) builds on:

| Route | Purpose |
|---|---|
| `GET /v1/orgs/:orgId/materials-orders?status=` | Paid orders and later, open ones first |
| `GET /v1/orgs/:orgId/materials-orders/:id` | One order: lines, site and note, invoice, e-way bill, proof, claim, and once delivered the release breakdown (commission, TDS, TCS, net) |
| `POST …/:id/confirm` (`promisedDate`) · `/decline` (`reason`) · `/invoice` · `/dispatch` (`ewayBillNumber`, `vehicleNumber`) · `/deliver` (`proofPhotoIds`, `receivedBy`) | §3 |
| `GET /v1/orgs/:orgId/price-list?city=` | Its own price list |

Contracted vendor (org-scoped, `org:projects:read` / `org:projects:manage`): `GET /v1/orgs/:orgId/projects/:projectId/materials`, and `POST`, `PUT`, `DELETE` on its lines, as the customer's.

Ops (new `commerce:read` for ops, support, finance and admin; `commerce:manage` for ops and admin; `commerce:claims:resolve` for ops and admin, R1-52 SVC-8):

| Route | Purpose |
|---|---|
| `GET /admin/commerce/price-list?sellerOrgId=&city=` · `PUT /admin/commerce/price-list` | Read; upsert up to 500 items for a seller and city (D16: Ops load the anchor sellers' lists) |
| `GET`, `POST`, `PUT`, `DELETE /admin/projects/:projectId/materials…` | The list, as the customer's |
| `GET /admin/materials-orders?status=` · `GET /admin/materials-orders/:id` | The queue (paid and not yet confirmed first, claims next) and one order with ids and the scheduled breakdown |
| `POST /admin/materials-orders/:id/confirm` · `/decline` · `/invoice` · `/dispatch` · `/deliver` | The seller's steps on its behalf (Wave 1 has no Seller Hub); proof photos may be staff uploads |
| `POST /admin/materials-orders/:id/cancel` | `reason`; refunds, with a credit note when invoiced |
| `POST /admin/materials-orders/:id/claim/resolve` | `commerce:claims:resolve`. `outcome` (`reject` or `refund`), optional `lines`, `note`. `refund` accepts at once; `reject` records a request (who, when, the note) that waits for a second Ops member, and the claim stays open (`CLAIM_REJECT_PENDING` to anyone else asking or accepting meanwhile; the same person asking again changes nothing) |
| `POST /admin/materials-orders/:id/claim/reject/approve` | `commerce:claims:resolve`. `requestedAt` names the request: a different Ops member approves it, and the claim is rejected with its note. The asker gets 403 `OWN_REJECT_REQUEST`; a request declined, replaced or already decided is 409 `CLAIM_REQUEST_STALE` |
| `POST /admin/materials-orders/:id/claim/reject/decline` | `commerce:claims:resolve`. `requestedAt`, `note`: declined by another member, or withdrawn by the asker; the claim stays open and the money held |

Ops' order view adds `acknowledgedAt` (as every view does), `claimRejectRequest` (`requestedBy`, `requestedAt`, `note`; Ops only) and `claimDecidedBy`.

Network: `registeredAddress` on the application bodies (owner and Ops) and DTOs.

Payments (service, new `payments:invoice:issue` for core-api): `POST /v1/holds/:holdId/supply-invoice` (the goods invoice; issued once per hold, a repeat with the same lines returns it) and `POST /v1/invoices/:invoiceId/credit-notes` (`Idempotency-Key`). The release breakdown gains `supplierAddress`. Invoices list their lines, the issuer's address and the original invoice of a credit note.

## 6. Events

Published (ids and dates only, `commerce.materials_order.*.v1`; a new `commerce.` route to Comms):

| Event | Data | Comms |
|---|---|---|
| `paid` | order, customer, seller | seller: a new order to confirm |
| `confirmed` | order, customer, seller, `promisedDate` | customer: confirmed, with the date |
| `dispatched` | order, customer, seller | customer: on its way |
| `delivered` | order, customer, seller, `releaseAt`, `claimBy` (the release: nothing has been confirmed yet, SVC-5) | customer: delivered; report damage before `claimBy` |
| `claim_raised` | order, customer, seller | seller: a claim was raised; Ops' queue |
| `claim_resolved` | order, customer, seller, `outcome` | customer and seller; for `refund`, Finance's list: a refund to make |
| `released` | order, customer, seller, `payoutIds` | seller: paid out after the return window |
| `cancelled` | order, customer, seller (once paid), `by` | customer, and the seller once paid |

Consumed on core-api's queue: `payments.hold.held.v1`, `payments.intent.expired.v1`, `payments.hold.released.v1`, `payments.hold.refunded.v1`, `payments.refund.failed.v1` with purpose `order`, each applied once.

## 7. Calls to other modules and providers

In process through the commerce ports (wired in `app.ts`): Projects (the customer's project: status, site, contracted vendor), Catalogue (variant facts: SKU, title, HSN, category and its ancestors, status), Pricing (`hsnRate`, commission rules, `priceGoodsLine`, `releaseBreakdown`, `gstStateCode`), Network (eligibility, kind, tax facts with the registered address, names), Media (proof photos owned by the seller or uploaded by staff; the customer's site photos; links). Identity over HTTP for the site. Payments over HTTP for intents, holds, schedules, disputes, refunds, invoices and credit notes, with keys derived from the order.

**Platform delivery (R1-09, not wired yet).** When a seller chooses platform delivery instead of its own (Wave 2), Commerce calls Logistics through `logistics/index.ts` (`logistics.md` §6): at placing, `shipments.create` for the order (`referenceKind: 'materials_order'`) fixes the freight and the promise; on the seller's confirmation, `shipments.book` books the pickup, and above ₹50,000 Commerce issues the goods invoice first and passes it, so the carrier generates the e-way bill (D9; Q4 moves the invoice from dispatch to confirmation for these orders); `logistics.shipment.picked_up.v1` dispatches the order with the shipment's e-way bill number, and `logistics.shipment.delivered.v1` delivers it with the shipment's proof photos (platform-owned, which `deliver` already accepts) and receiver, starting D14's clock; a cancellation before pickup cancels the shipment. An OTP-only proof needs C5 to accept it for these orders (`logistics.md` Q7). The coordinator adds this wiring.

## 8. Failure modes

| Case | Behaviour |
|---|---|
| Payments or Identity down when placing | 503 with nothing written; the customer retries with the same key |
| The seller becomes ineligible or withdraws a price after the preview | Placing re-prices and refuses (`SELLER_INELIGIBLE`, `NOT_OFFERED`); a placed order keeps its snapshot |
| The capture lands for a lapsed order | Audited as unmatched (`commerce.materials_order.hold_unmatched`) for Finance to refund |
| Payments refuses the invoice (GSTIN not the payee's, address missing) | Dispatch fails with that code and nothing changes; Ops fix Network and retry |
| The invoice is issued but dispatch's commit fails | The order keeps `invoice_id` unset until a retry, which gets the same invoice back (one per hold), even after Ops correct the seller's address meanwhile: Payments matches a retry on the order's terms and the GSTIN, and the invoice keeps the address it was issued with |
| Above ₹50,000 without an e-way bill number | 422 `EWAY_BILL_REQUIRED` (C4) |
| The auto-release fires while the customer raises a claim | Payments refuses release on a disputed hold; the dispute is made before the claim is recorded; if the release came first, the claim is refused (`ORDER_RELEASED`) |
| A claim after the window (48 hours after the customer confirmed, or the release) | 409 `CLAIM_WINDOW_CLOSED`: Support takes it (R1-43) |
| The seller marks an order delivered before it arrives, with a name it typed | No clock starts on its word (SVC-5): claims stay open until the release, and the customer's 48 hours start only when they confirm. The release itself stays at delivery + 7 days (D14), so a customer who never got the goods claims, or calls Support, before then |
| Finance refunds a different amount than Ops accepted | The claim stays `accepted` with an audit row; Ops and Finance reconcile it |
| The refund or credit-note call fails after a cancellation committed | The order stays `refunding`; the sweep asks again after 15 minutes with the same keys, then every 15 minutes, after the orders it has not asked yet (§4) |
| The seller's payout account lapses before the release | Payments parks the release; the sweep retries every 15 minutes until it can, after the orders it has not tried yet (§4) |
| Payments made the sweep's release or refund, but its event is late | The order still looks due; the sweep asks again (Payments replays the key) only 15 minutes on, not on every pass |
| Payments refuses or is down when a delivery is recorded | The delivery is recorded (the claim window and D14 clock start); the schedule is audited as deferred (`commerce.materials_order.payments_deferred`) and the overdue sweep releases the order at its time |
| Ops reject and refund the same claim at once | The decision commits before Payments hears of it, so the loser gets `CLAIM_DECIDED` (or `CLAIM_REJECT_PENDING` when the rejection request came first) and changes nothing; only a committed rejection clears the dispute |
| One Ops member rejects a claim alone (SVC-8) | Not possible: their `reject` is a request, the claim stays open and the hold disputed; approving it needs `commerce:claims:resolve` and a different person (`OWN_REJECT_REQUEST` 403 for the asker). Each step (asked, declined or withdrawn, approved) is audited in its transaction |
| Two Ops members approve, or one approves while the asker withdraws, at once | The claim row is locked and the approval names the request (`requestedAt`): the first to commit wins, the other gets `CLAIM_REQUEST_STALE`; a request declined and asked again cannot be approved by its old time |
| Clearing the dispute or scheduling the net release fails after a rejection or a settlement committed | Audited as deferred; the hold stays disputed, so nothing pays out the whole order. Repeating the approval (by anyone but the asker) or the rejection clears it; otherwise the overdue sweep clears it before releasing (a delivered order has no live claim) |
| A claim's dispute is made but its commit fails | The order stays `delivered` with a disputed hold; the customer can claim again, or the overdue sweep clears the dispute before releasing |
| Ops or Finance froze the order's hold at Payments by hand | Commerce clears only its own claim dispute (reference: the order id); the other freeze stays, Payments refuses the release, and the sweep tries again until Finance lifts it (R1-52) |
| A refund the aggregator refuses (`payments.refund.failed.v1`) | Audited; Payments holds the money until Finance retries |

## 9. Tests

Unit and property: the state machine; pricing (lines sum to totals, `amount = taxable + gst`); the e-way bill threshold at ₹50,000 and a paisa above; the release breakdown equals the hold for any order, claim and commission (C6) with TCS and TDS on the net; per-line commission; the claim's refund lines never above what was ordered. Integration (Postgres test container): **the plan's verify**: place → pay → confirm → dispatch with the invoice → deliver with proof → the release scheduled 7 days on → Payments' released event → released; an order above ₹50,000 refused dispatch without an e-way bill number; claims (rejected by two Ops members, never by the asker alone, with stale and racing requests refused; accepted in part, credit note and the net release; accepted in full); the claim window (open after 48 hours without the customer's confirmation, closed at the release, 48 hours from the confirmation); cancellations (before the invoice; Ops after it with a credit note); lapsed payments; visibility (sellers see only their paid orders, the site only then); the price list, the materials list and permissions. Payments: goods invoices with lines and the address, credit notes, the release's check against them, GSTR-8 on the net. The smoke suite runs the plan's verify on the stack: the seller onboarded by Ops, a price list, an order paid through the mock aggregator, confirmed, refused dispatch without an e-way bill number, dispatched with one, delivered with an uploaded photo, the release scheduled 7 days on at Payments, then released with the scheduled breakdown as the auto-release job would, with the supply and commission invoices.

## 10. Screens that remain

- **Customer (web, `apps/web`, after R1-17):** the project's materials list with offers per seller; order preview and checkout; the order page (status, delivery date, proof photos, invoices) with the claim form; a materials tab on the project home (project-home.md Q4: delivered materials from orders).
- **Seller (Seller Hub, `apps/seller`, R1-30):** orders to confirm or decline, invoice and dispatch with the e-way bill number, delivery with photos, claims, the release breakdown; its price list.
- **Ops (`apps/ops`, R1-41/R1-42):** price list upload per anchor seller; the materials order queue with the seller's steps on its behalf; claims to resolve; Finance's refunds of disputed holds.
- **Pro (`apps/pro`, Projects only):** the contracted vendor's view and edits of the project's materials list.

In this product only Ops' `/commerce/price-lists` remains of the screens below; the project pages are Projects'.

**Built 2026-10-16** (all but Seller Hub, which stays R1-30, and Finance's refunds, R1-42):
- **web:** `/account/projects/:id/materials` (the list with offers, the picker over `…/materials/offers`, one order per seller, the orders), `…/materials/order?seller=` (the priced preview, then placing and paying on the aggregator's page), `/account/materials-orders/:id` (next step, steps to the site, goods and GST, dates, invoices and delivery photos, cancel before the invoice, "Everything arrived: confirm delivery" while the window is open and nothing is confirmed (SVC-5), a damage claim with photos until `claimBy`: since R1-52 APP-16 each photo is uploaded as it is picked through web's `/api/uploads`, which web's server sends on to Media as a `site_photo` (the CSP keeps the browser on its own origin; media.md §4), and the claim's server action carries media ids only). A link from the project home once there is a contract. Playwright: `apps/web/e2e/materials.spec.ts`.
- **Pro (Projects only):** `/projects/:id/materials` for the contracted vendor (owners edit; members read), online only.
- **Ops:** `/queues/materials-orders` (views by state; a claim whose rejection waits for a second person says so) and its order page with the seller's steps and claim resolution (R1-52: accept, or ask to reject; another Ops member sees the request with Approve and Decline, the asker sees it waiting and may withdraw it; the delivery card and timeline show whether the customer confirmed receipt and when claims close), `/commerce/price-lists` (one item or a CSV of up to 500, rupees to paise as strings), `/projects` and `/projects/:id/materials`, staff proof-photo uploads.
- **Gaps found while building:** no admin route resolves a SKU to a variant id and the price-list read returns variant ids only, so Ops' CSV takes variant ids (R1-12's offers file sync takes SKUs and location codes: `offers.md` §4); Ops' order view shows invoice numbers but no PDF links (the ops role lacks `payments:invoice:read`); `GET /admin/materials-orders` has no project filter; Terraform gives Ops no `CORE_API_URL` (**owner**).

## 11. Open questions

Defaults built while the owner was away; each can change before launch.

| # | Question | Default built |
|---|---|---|
| Q1 | Who builds the materials list | **The customer, the contracted vendor and Ops** may add, change and remove lines (variants of the catalogue) on a contracted project; the customer orders from it. Lines are not derived automatically from quote lines (quotes price work items, not SKUs) |
| Q2 | Freight | **Price-list prices include delivery to site within the city**; no freight line in R1 |
| Q3 | Who acts for the seller | **The seller, or Ops on its behalf** (Wave 1 has no Seller Hub, D16); every step names who did it |
| Q4 | When the seller's tax invoice is issued | **At dispatch** (s.31(1)(a): goods invoices accompany the goods, and the e-way bill quotes the invoice), by the platform on the seller's behalf; corrections are credit notes. The release issues the commission invoice only |
| Q5 | E-way bill threshold | **₹50,000 of consignment value including GST, for every state**; state-specific intra-state limits are not modelled (D9: captured, not generated) |
| Q6 | Claims | **One per order, within 48 hours of the customer confirming delivery, and until the release while they have not** (R1-52 SVC-5), with photos and the lines affected; Ops decide (a rejection by two people, SVC-8); refunds of a disputed hold are Finance's with a second approver; replacements wait for R1-13 |
| Q7 | Cancellation | **Customer until the seller's invoice is issued; the seller declines only before confirming; Ops any time before delivery** (an invoiced order gets a credit note). No cancellation fee |
| Q8 | Platform fee on materials orders | **None** (pricing.md Q3 left it off by default) |
| Q9 | Commission scope | **Per line: the seller's own rule, else the line's category or its nearest ancestor, else `default`** |
| Q10 | Registered address for parties verified before it existed | **Required at submit for registered parties from now on; editable any time.** Vendors' supply invoices print it when Network has it; a seller's goods invoice is refused without it |
| Q11 | Customer GSTIN on invoices (business purchases, PRD §5.2) | **Not in R1-11**; the invoice is to the customer by name. Comes with R1-13's checkout |

## 11a. As built

- **Ordering of Payments calls** (`commerce/work.ts`): calls that keep money where it is (the goods invoice, disputing a hold for a new claim) come before the transaction; calls that let it move (clearing a dispute, scheduling a release) come after the decision commits. A failure after the commit is audited (`payments_deferred`) and finished by a repeat or by the overdue sweep, whose release clears any dispute left on a delivered order first.
- **Queues**: Ops' queue and the seller's list sort in the query (paid, then claimed, oldest first, then the rest newest first; the seller's open orders first), so the 200-row limit never hides a waiting order.
- **Frozen terms** (C2): the database trigger also freezes the site's city and PIN code, and the invoice number once set.
- **R1-52** (migration `0044_materials_claim_reject_and_receipt`): the claim window is `claimDeadline` in `rules.ts`; Ops' claim decisions live in `claim-decisions.ts`. Orders delivered before it have no confirmation, so their claims stay open until their release. `acknowledged_at` is set once under the order's row lock (a check ties it to `delivered_at`); the trigger does not freeze it.
- **R1-13** (migration `0050_marketplace_orders`, `marketplace-orders.md` Q1): `materials_orders` also holds marketplace seller orders (`kind = 'marketplace'`, `project_id` null, a checkout, freight in the hold, `returning` as a state). This order core serves both: R1-11's routes, lists and events read and publish project orders only (`orders.ofKind`, `PROJECT_ORDER_STATUSES`, `order-events.ts`), so nothing here changed for them. Shared changes: the e-way bill rule moved to Pricing (`pricing/eway.ts`, re-exported here); a claim on a marketplace order refunds its freight too when nothing is kept; `refunded_at` is set when a cancellation's refund lands; the release view (`ReleaseDto`) shows the platform's fee lines (0 here). Platform delivery (§7) is wired for marketplace orders; project orders are still delivered by the seller. Q11's buyer GSTIN moved to R1-14.

## 12. Slices

| Slice | Scope |
|---|---|
| A | Payments: goods tax invoices with lines and the supplier's address, credit notes, the release's check against them, `supplierAddress` on every supply invoice |
| B | Network's registered address (and on vendors' supply invoices); Commerce: price lists, materials lists, preview and placing with payment into a hold, Payments' events, the seller's confirmation and decline, cancellation and refunds, events and Comms |
| C | The invoice at dispatch and the e-way bill rule; delivery with proof and the D14 release; claims; the sweeps; the plan's verify in integration tests and the smoke suite |
