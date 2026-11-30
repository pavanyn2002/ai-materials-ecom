# Marketplace orders — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-17: built against the defaults in §9; the smoke suite runs the verify on the stack (§10) |
| **Plan task** | R1-13 |
| **Inputs** | PRD §5.2 (cart, OTP at checkout, site contact and floor, the promise per item, no COD), §5.3 (tracking, returns, damage and shortage claims, refunds), §8 (acceptance within an SLA, pickup booked on acceptance, returns and claims, payouts); R1 plan T4 (one checkout, one intent, a held share per seller), D6, D9, D14, D15; `materials-orders.md` (the order core reused here), `offers.md` (offers, the buy box, reservations), `logistics.md` (quotes, shipments, tracking events, proof), `payments-ledger.md` (intents, holds, refunds, reconciliation), `pricing.md` (goods lines, release breakdowns), `invoices-and-tax.md` |
| **Deployable** | `services/core-api` module `commerce` (carts, checkouts, seller orders on R1-11's tables, returns) and its wiring to `logistics`; split intents, refunds under one's own dispute and the freight invoice in `services/payments`; notifications in `services/comms` (templates in core-api's templates seeds) |

---

## 1. Purpose and boundary

A signed-in customer fills a **cart** with sellers' offers (the buy box winner unless they pick another seller) and **checks out** to one of their sites. Commerce prices every line on the server from its offer with Pricing's goods-line formula, groups the lines into **consignments** (one per seller and origin: a location, or a city-wide offer's city), asks Logistics for each consignment's freight and promise, holds the stock for the payment window and opens **one payment intent with a held share per consignment** (T4). Each consignment is a **seller order**: a row of R1-11's `materials_orders` of kind `marketplace`, so R1-11's order core serves both kinds: frozen lines, the seller's goods invoice issued at Payments on its behalf, the e-way bill rule, delivery with proof, claims with the customer's acknowledgement and the two-person reject, and the D14 release.

The seller **accepts** within the SLA. For a located offer the platform delivers: Logistics books the pickup (with the e-way bill above ₹50,000, generated from the seller's goods invoice issued first) and its tracking events **dispatch** and **deliver** the order with the carrier's proof. A city-wide offer (an anchor seller's price list, delivery included) is delivered by the seller as in R1-11. Before dispatch an order can be **cancelled** by the customer, the seller, the system or Ops: what the hold holds goes back to its source and the stock back on the shelf. After delivery, within the return window, the customer may **return** lines with photos (collected through Logistics, then refunded to source or replaced) or **claim** doorstep damage or shortage. Each seller is paid 7 days after its own delivery unless its return or claim is open (D14).

It does **not**:
- show screens: the storefront's cart, checkout and order pages (R1-16, `apps/web`), Seller Hub's orders and returns (R1-30), Ops' order exceptions (R1-48); §4 is the API they build on;
- price trade tiers (R1-14: the port answers 0 until then) or put the buyer's GSTIN on invoices (R1-14);
- take cash on delivery (D15): an order exists only behind a payment intent;
- carry goods, quote freight or generate e-way bills (Logistics), move money or number invoices (Payments), keep addresses or sign customers in (Identity: OTP sign-in is Identity's), or decide who may sell (Network).

| # | Invariant |
|---|---|
| M1 | Cart lines are priced on the server from their offers. A checkout's lines are frozen per seller order as Pricing's goods-line formula gives them (`amount = taxable + gst` per line and summed, C2), and the checkout's totals are the sums of its seller orders' goods and freight |
| M2 | One checkout has one payment intent; each seller order has its own hold of exactly its goods plus its freight with GST; a seller is asked to do nothing before its hold is held |
| M3 | A checkout holds its stock under the offers' row locks for the payment window (O2, O6): sold when its order is paid, released when the payment lapses |
| M4 | A seller order is accepted only before its `accept_by` (24 hours after payment); one not accepted by then is cancelled by the system and refunded |
| M5 | A platform-delivered order moves to dispatched and delivered only on Logistics' events: the pickup, then the delivery with its proof (a photo, or the carrier's verified OTP). Above ₹50,000 it is booked only with an e-way bill (L3), generated from the seller's goods invoice, which is issued first |
| M6 | Before dispatch, cancelling refunds what the hold holds to its source (with the seller's credit note once invoiced) and puts the sold stock back; after dispatch only a return, a claim or Ops give money back |
| M7 | An order has at most one return or one claim; while it is open the order's hold is disputed, so nothing releases it, and each seller's release is scheduled 7 days after its own delivery (D14) |
| M8 | A return refunds exactly the returned lines as the order priced them, plus the freight when nothing is kept, to the source; the seller's credit note covers the same lines (C7) and the rest of the hold is released |
| M9 | Every refund goes to the payment's source (D12); the customer is told the amount and when it is expected |

R1-11's C2 (frozen lines), C4 (invoice and e-way bill before dispatch), C6 (the release equals what the hold still holds) and C7 (credit notes match refunds) hold for seller orders unchanged. C1 (a contracted project) and C3 (paid before the seller sees it) read as M1 and M2. C5's proof photo becomes "a photo or the carrier's OTP" for platform deliveries (`logistics.md` Q7).

## 2. Data model (`core_api` schema)

**Reuse (Q1).** Seller orders are rows of `materials_orders` with `kind = 'marketplace'`, claims are rows of `materials_order_claims`, and R1-11's services (`orders.ts`, `work.ts`, `claim-decisions.ts`) act on both kinds. R1-11's routes and lists read only `kind = 'project'`, so its API, DTOs and tests are unchanged. Ids stay `mto_…`: one table, one prefix, one event handler for Payments' holds.

**`commerce_cart_lines`** (`ctl_…`): `customer_id`, `variant_id`, `offer_id` (the seller's offer chosen; the buy box winner by default), `quantity` (1 to 100,000), timestamps. Unique (`customer_id`, `variant_id`): one line per variant. At most 50 lines (one Logistics quote's items) from at most 10 sellers.

**`commerce_checkouts`** (`chk_…`)

| Column | Notes |
|---|---|
| `customer_id`, `address_id`, `city`, `pincode`, `site_state_code` | The site from Identity; the state is the place of supply |
| `delivery` | jsonb: `contactName`, `contactPhone`, `floor`, `note` (PRD §5.2). Personal data: never logged, masked in audit, sent to the carrier on the shipment |
| `taxable_paise`, `gst_paise`, `goods_paise`, `freight_paise`, `freight_gst_paise`, `total_paise` | Sums of its seller orders (M1); a check ties `goods = taxable + gst` and `total = goods + freight + freight GST` |
| `intent_id` | One intent (unique) |
| `status` | §3 |
| `expires_at` | The payment window's end (Payments' intent) |
| `pricing_version`, `priced_at`, `paid_at`, `lapsed_at` | |
| `version`, timestamps | |

A trigger freezes the customer, site, money and intent. Index (`customer_id`, `created_at`).

**`materials_orders`** gains (R1-11's rows take the defaults):

| Column | Notes |
|---|---|
| `kind` | `project` (R1-11, the default) · `marketplace`. `project_id` becomes nullable: a project order has one (check) |
| `checkout_id` | The marketplace order's checkout |
| `delivery_mode` | `platform` (a located offer: Logistics carries it) · `seller` (a city-wide offer: delivery to site included, the seller delivers as in R1-11, Q12) |
| `location_id` | Where a platform order ships from |
| `freight_paise`, `freight_gst_rate_bps`, `freight_gst_paise` | The consignment's freight as quoted at checkout (0 for seller delivery). The hold holds `amount_paise + freight_paise + freight_gst_paise` |
| `accept_by` | M4: 24 hours after payment |
| `shipment_id` | The forward shipment, from acceptance |
| `proof_otp_verified` | M5: the carrier's verified OTP stood in for a photo |
| `refund_requested_at`, `refunded_at` | A cancellation's refund, for its timeline (M9); `refunded_at` is set for R1-11's orders too |

Checks: a marketplace order has its checkout and delivery mode, a platform one its location; freight is never negative and 0 on project orders; the delivered family (now with `returning`) has a photo or the OTP. The trigger also freezes the kind, checkout, delivery mode, location and freight. `site_note` is the checkout's delivery note.

**`commerce_returns`** (`ret_…`)

| Column | Notes |
|---|---|
| `order_id` | Unique: one return per order, and none on an order with a claim (M7) |
| `customer_id`, `reason`, `description` | `damaged`, `defective`, `wrong_item`, `not_as_described`, `not_needed` |
| `photo_ids` | The customer's own `site_photo` uploads: at least one |
| `lines` | `lineNo`, `quantity`; at most what was ordered |
| `outcome` | `refund` · `replace` |
| `status` | §3 |
| `refund_lines`, `refund_paise` | The returned lines priced as the order priced them, plus the freight when nothing is kept (M8) |
| `shipment_id`, `replacement_shipment_id` | The pickup from the site; the replacement's delivery |
| `received_at`, `refund_requested_at`, `refunded_at`, `replaced_at`, `settled_at`, `withdrawn_at` | |
| `credit_note_id` | The seller's credit note for the returned lines (C7) |
| `tried_at` | When the sweep last failed to move the return on (its refund, replacement or settlement): the next try waits 15 minutes, and the least recently tried go last |
| `version`, timestamps | |

**Offers and stock (R1-12).** `commerce_locations` gains `contact_name` and `contact_phone`, the pickup contact the carrier needs (Q13). Stock movements gain kind `restocked` and source `cancellation`.

**Logistics (R1-09).** `logistics_shipments.reference_kind` gains `seller_order_return` (a pickup from the site back to the seller) and `seller_order_replacement`. `logistics_tracking_events` gains `tried_at`: the proof retry orders by it (§7).

**Payments.** No new table: a hold already names its intent, so one intent can fund several holds; an index on `holds.payment_intent_id` serves the capture.

## 3. State machines

**Checkout**: `pending_payment` → `paid` on the first `payments.hold.held.v1` of its holds (one capture funds them all) · `pending_payment` → `lapsed` on `payments.intent.expired.v1`. Both are applied once; a repeat changes nothing.

**Seller order** (R1-11's machine, `rules.ts`, with one new state, `returning`):

| From → to | Trigger | Who |
|---|---|---|
| — → `pending_payment` | the checkout: its lines frozen, its hold one share of the intent | customer |
| `pending_payment` → `paid` | `payments.hold.held.v1`: its stock sold, `accept_by` set | event |
| `pending_payment` → `cancelled` | `payments.intent.expired.v1`: its stock released | event |
| `paid` → `confirmed` | accept. Platform: the goods invoice first above ₹50,000, then the shipment created and booked, the promise from the booking. Seller delivery: a promised date | seller, or Ops for it |
| `paid` → `refunding` | declined by the seller; not accepted by `accept_by` (system); cancelled by the customer or Ops | seller, system, customer, Ops |
| `confirmed` → `refunding` | cancelled before dispatch: the shipment cancelled at the carrier first | customer, seller, Ops |
| `confirmed` → `dispatched` | platform: `logistics.shipment.picked_up.v1` (the invoice issued if not yet; the shipment's e-way bill). Seller delivery: R1-11's dispatch | event; seller |
| `dispatched` → `delivered` | platform: `logistics.shipment.delivered.v1` with the shipment's proof. Seller delivery: R1-11's delivery with photos. Either way the release is scheduled 7 days on (D14) | event; seller |
| `dispatched` → `refunding` | `logistics.shipment.returned.v1` (back at the seller undelivered); Ops | event, Ops |
| `delivered` → `claimed` | R1-11's claim (doorstep damage or shortage), until `claimBy` | customer |
| `delivered` → `returning` | a return, until the release (the return window, D14) | customer |
| `returning` → `delivered` | the return withdrawn, or settled with goods kept (released at its time, or now if that passed), or replaced (released 7 days after the replacement) | customer, Ops, the sweep, event |
| `returning` → `refunded` | the return's refund was everything the hold held | event |
| `claimed` → … · `delivered` → `released` · `refunding` → `refunded` | as R1-11 | |

**Return**:

| From → to | Trigger | Side effects |
|---|---|---|
| — → `requested` | the customer, within the window, with photos (Q8): the hold disputed first | platform: the pickup created and booked (Q14); seller delivery: the seller collects |
| `requested` → `withdrawn` | the customer or Ops, before pickup | the pickup cancelled; the dispute cleared, the release goes ahead |
| `requested` → `picked_up` | `logistics.shipment.picked_up.v1` of the pickup | |
| `requested` / `picked_up` → `received` | the pickup's `delivered` at the seller; seller delivery: the seller (or Ops) says it has the goods | |
| `received` → `refunding` | refund: Payments refunds the return's amount and clears the order's dispute in one transaction (§6) | `refund_started` to the customer with the expected date |
| `refunding` → `refunded` | `payments.hold.refunded.v1` for that amount | the order `refunded` when the hold is empty |
| `refunded` → `settled` | the sweep: the seller's credit note for the lines (C7); the order back to `delivered` with the net release scheduled at the later of its time and now | |
| `received` → `replacing` | replace: the replacement's stock sold from the same offer, its shipment created and booked (Q9) | none on money: the hold stays disputed |
| `replacing` → `replaced` → `settled` | the replacement's `delivered`; seller delivery: the seller's delivery with photos | the dispute cleared, the release rescheduled 7 days after the replacement |

Anything else is 409 `INVALID_TRANSITION` or a named refusal. Each move writes an audit row and its events in its transaction; repeats are idempotent by state.

## 4. API

Customer (signed in; `authenticated`, users only). A guest's cart lives in the browser until they sign in by OTP at checkout (Identity's `/v1/auth/otp/*`, Q3), then the storefront merges it.

| Route | Purpose |
|---|---|
| `GET /v1/cart?addressId=` | The cart priced now: per line the offer, seller, unit price, GST rate, taxable value, GST and total, and whether it can be bought (`problems`: withdrawn, out of stock, quantity, not delivered there). With `addressId`, per seller consignment the freight, its GST and the promise (Logistics), and the promise on every line; totals |
| `PUT /v1/cart/lines/:variantId` | `quantity`, optional `offerId` (another seller's offer of the variant; the buy box winner for the customer's city by default, `city` or the address's) |
| `DELETE /v1/cart/lines/:variantId` | |
| `POST /v1/cart/merge` | `Idempotency-Key` (the storefront's guest cart reference, storefront.md SF11). The guest's lines after sign-in (`variantId`, `quantity`, optional `offerId`): quantities add up once, the cart's limits hold; a line that cannot be offered is skipped and listed |
| `POST /v1/checkouts` | `Idempotency-Key`. `addressId`, `contact` (`name`, `phone`), `floor`, `note`. Prices the cart again, holds the stock, opens the intent; returns the checkout with its seller orders, the `intentId`, `expiresAt` and the aggregator's checkout. 409 `OUT_OF_STOCK`, 422 `CART_EMPTY`, `CART_INVALID` (its `details.lines` name each line's problem, `not_serviceable` and `pickup_contact_missing` among them) |
| `GET /v1/checkouts` · `GET /v1/checkouts/:id` | The customer's orders: each checkout with its seller orders (lines, freight, promise, status, the shipment's state, invoices on its own page, claim, return, refunds with their expected dates) |
| `POST /v1/checkouts/:id/pay` | The open checkout again, while the window is open |
| `POST /v1/checkouts/:id/orders/:orderId/cancel` | `reason`; before dispatch (M6) |
| `POST /v1/checkouts/:id/orders/:orderId/received` | R1-11's acknowledgement: the 48 hours to claim start |
| `POST /v1/checkouts/:id/orders/:orderId/claim` | R1-11's damage or shortage claim (`description`, `photoIds`, `lines`), until `claimBy` |
| `POST /v1/checkouts/:id/orders/:orderId/return` | `reason`, `description`, `photoIds` (own `site_photo`s), `lines`, `outcome`; until `returnBy` (the release) |
| `POST /v1/checkouts/:id/orders/:orderId/return/withdraw` | Before pickup |

Seller (org-scoped; `org:orders:read` to read, `org:orders:manage` for the rest), the API Seller Hub (R1-30) builds on:

| Route | Purpose |
|---|---|
| `GET /v1/orgs/:orgId/seller-orders?status=&issue=` | Paid orders and later, those waiting for acceptance first (by `acceptBy`); `issue=return`, `claim` or `any` keeps the orders with one (Seller Hub's returns page) |
| `GET /v1/orgs/:orgId/seller-orders/:id` | One order: lines, pickup, the promise, the shipment (AWB, pickup day, e-way bill), invoice, claim, return, and once delivered the release breakdown. The customer's site and contact only for seller delivery. Since R1-30: `releaseState` (`estimate` until the return window ends, then `released` with the figures Payments released), the order's `payouts`, its goods `invoices` and credit notes, and the `evidence` (description and photos) the customer sent with a return or claim |
| `POST …/:id/accept` | Platform: no body (the pickup is booked). Seller delivery: `promisedDate`. 409 `ACCEPT_WINDOW_CLOSED` after `acceptBy` |
| `POST …/:id/decline` · `POST …/:id/cancel` | `reason`: before acceptance, or after it and before dispatch |
| `POST …/:id/invoice` · `/dispatch` · `/deliver` | Seller delivery only: R1-11's steps |
| `POST …/:id/return/received` · `/return/replaced` | Seller delivery only: it collected the returned goods; it delivered the replacement (`proofPhotoIds`, `receivedBy`) |

Ops (staff; `commerce:read` to read, `commerce:manage` for the seller's steps and exceptions, `commerce:claims:resolve` for claims, as R1-11):

| Route | Purpose |
|---|---|
| `GET /admin/seller-orders?status=&checkoutId=&late=` · `GET /admin/seller-orders/:id` · `GET /admin/checkouts/:id` | The queue (paid and waiting first, then claims and returns), one order with its ids and the scheduled breakdown, one checkout |
| `POST /admin/seller-orders/:id/accept` · `/decline` · `/cancel` | The seller's steps for it; Ops cancel until delivery |
| `POST /admin/seller-orders/:id/claim/resolve` · `/claim/reject/approve` · `/claim/reject/decline` | R1-11's claim decisions (a rejection takes two Ops members, SVC-8) |
| `POST /admin/seller-orders/:id/return/withdraw` · `/return/received` | A return withdrawn; the goods received when the carrier's proof will not come (R1-48 exceptions) |

No new permissions: the routes take R1-11's. The stock reservation, buy box, quote and offers routes are R1-12's and R1-09's.

## 5. Events

Published (outbox, in the transaction of the change; ids, dates and amounts only):

| Event | Data | Comms |
|---|---|---|
| `commerce.checkout.paid.v1` | `checkoutId`, `customerId`, `orderIds`, `totalPaise` | customer: order placed (`marketplace.order_placed`) |
| `commerce.checkout.lapsed.v1` | `checkoutId`, `customerId` | none (KPIs) |
| `commerce.seller_order.paid.v1` | order, checkout, customer, seller, `acceptBy` | seller: accept by then (`marketplace.order_received`) |
| `commerce.seller_order.accepted.v1` | … `promisedDate` | customer: accepted, with the date |
| `commerce.seller_order.dispatched.v1` | … | customer: on its way |
| `commerce.seller_order.delivered.v1` | … `releaseAt`, `claimBy`, `returnBy` | customer: delivered; return or claim before the dates |
| `commerce.seller_order.cancelled.v1` | … `by` | customer and seller |
| `commerce.seller_order.refund_started.v1` | … `amountPaise`, `expectedBy`, `cause` (`cancelled` · `returned`) | customer: the refund and when it is expected (M9) |
| `commerce.seller_order.return_requested.v1` | … `returnId`, `outcome` | seller: goods coming back |
| `commerce.seller_order.claim_raised.v1` · `claim_resolved.v1` | as R1-11's | seller; customer, seller and Finance (a refund to make) |
| `commerce.seller_order.released.v1` | … `payoutIds` | seller: paid after the return window |

R1-11's code publishes these for marketplace orders and its own `commerce.materials_order.*` for project orders (`order-events.ts`), so the KPIs' attach rate and project messages stay project-only. The `commerce.` route to Comms exists.

Consumed on core-api's queue, each applied once (the consumer's `consumed_events`, and every step idempotent by state): Payments' `hold.held`, `intent.expired`, `hold.refunded`, `hold.released`, `refund.failed` (purpose `order`; R1-11's handlers skip marketplace orders where they differ), and Logistics' `shipment.picked_up`, `delivered` and `returned` for references `seller_order`, `seller_order_return` and `seller_order_replacement`. The events reach the queue through a new `logistics.shipment.` route (local `EVENT_ROUTES`; Terraform is the owner's).

## 6. Calls to other modules and providers

In process: R1-12's `stock.reserve`/`release`/`sell` (35 minutes: the 30-minute window and 5 for the capture's event; Q4), the buy box for the default offer, Pricing (`priceGoodsLine`, `hsnRate`, the release breakdown with freight as the platform's fee), Network (sellers), Media (photos), and Logistics through `createLogistics`' services (`app.ts` builds Logistics first and passes it to Commerce):

| When | Commerce calls |
|---|---|
| Cart with an address, and the checkout | `quotes.quote({ deliveryPincode, consignments })`: per consignment its freight and promise. Frozen on the seller order at checkout |
| Acceptance (platform) | above ₹50,000 the goods invoice at Payments first (materials-orders Q4 moves to acceptance), then `shipments.create({ referenceKind: 'seller_order', … })` and `shipments.book(id, { invoice })`; the promise from the booking. A freight that differs from what the customer paid is audited (`freight_differs`) and is the platform's (Q6) |
| Logistics' events | `shipments.get(id)` then `work.dispatch` (the shipment's e-way bill) or `work.deliver` (its photos or OTP and receiver, owned by the platform) |
| Cancelling before dispatch | `shipments.cancel(id, reason)` first; `SHIPMENT_PICKED_UP` refuses the cancellation (a return now) |
| A return, a replacement | `shipments.create`/`book` with references `seller_order_return` (site → seller's location) and `seller_order_replacement` (location → site); above ₹50,000 the e-way bill from the original invoice's number and the lines carried (Q14) |

**Logistics' ports, wired (R1-09's follow-ups).** R1-12's `DeliveryEstimates` is `logisticsDelivery(quotes)`: a located origin's transit days to a destination PIN code from the carrier (deduplicated per PIN code), and the city rule for city-wide offers, for a destination without a PIN code, without a carrier or while it is down. Logistics' `leadDays` reads the slowest active offer of the seller for those variants (`offerLeadDays`). The e-way bill threshold and pattern moved to Pricing (`pricing/eway.ts`), so Logistics no longer imports Commerce. The local seed (`pnpm seed:catalogue`) adds GST at 18% for freight's SAC 996812 when it has none.

**Payments** (over HTTP with core-api's token; `CheckoutPayments`, `commerce/payments.ts`):
- `POST /v1/payment-intents` with `shares` (new): `purposeRef` the checkout, one share per seller order (`purposeRef` the order, `amountPaise` its goods and freight). Payments opens one aggregator order and one hold per share; the capture funds every hold of the intent with its own `hold.held` event, and the expiry voids them all, one `intent.expired` per hold. A capture of another amount opens an `AMOUNT_MISMATCH` break on each hold, which blocks their releases until Finance explains it.
- `POST /v1/holds/:id/refund` with `disputeRef` (new): the caller's own dispute is cleared in the refund's transaction, so a return's refund lands before the hold is undisputed and the old schedule, which no longer matches, parks rather than paying the seller for returned goods. Another party's open dispute still refuses (`HOLD_DISPUTED`).
- The release breakdown's `platformFeeSacCode` and `platformFeeDescription` (new): freight travels as the platform's fee on the seller's release and its invoice says "Freight" with SAC 996812 (Q6).
- Everything else as R1-11: goods invoices and credit notes per hold, disputes, schedules, releases.

Identity over HTTP for the site (the customer's own addresses only). No third-party provider is called directly.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Two checkouts want the last units | Each reservation locks the offer's row; the second gets 409 `OUT_OF_STOCK`, and that checkout releases what it had reserved; nothing is oversold (O2) |
| Payments or Logistics down at checkout | 503 with nothing committed; the reservations taken are released at once, and any left expire with the sweep |
| The customer never pays | Payments expires the intent at 30 minutes: every seller order `cancelled`, its stock released, the checkout `lapsed`. Should that event be late, the stock sweep releases the holds at 35 minutes |
| The capture lands just before the window closes, its event after the hold expired | §11 (TD-07): the stock is taken again under the offer's lock when it is still there (audited `stock_retaken`); a line that cannot be is audited `stock_short`, its order is paid but its seller is not asked, and the system cancels and refunds it in full while the rest of the checkout stands. The grace past the window (`commerce.checkout.stock_hold_grace_minutes`, 5) makes this rare. Before TD-07 the order was paid anyway and left to the seller to decline |
| A capture for a lapsed checkout | As R1-11: audited `hold_unmatched`; Payments refunds late payments itself. §11: also a `payment_unmatched` case for Ops |
| The seller does not accept in 24 hours | The sweep cancels it (`not_accepted`): refunded in full, stock back |
| The carrier is down at acceptance | 503 and the order stays `paid`; the seller tries again (the shipment and booking are idempotent per order) |
| Payments refuses the invoice at acceptance | 409 with Payments' code (the seller's address missing in Network); nothing booked |
| A pickup or delivery event arrives twice, or out of order | The consumer applies it once; dispatch and delivery are idempotent by state; a delivery before its pickup event dispatches first |
| The proof cannot be fetched | Logistics keeps the delivery `pending` (logistics.md §7); the order stays dispatched until it lands. Retries go least recently tried first, so 50 deliveries that never get their proof no longer block newer ones |
| A cancellation's carrier call or refund fails | The cancellation is refused if the shipment cannot be cancelled; a refund or credit note that fails after the commit is asked again by R1-11's sweep with the same keys |
| The goods come back undelivered (RTO) | The order is cancelled by the system from `dispatched`: refunded in full with the seller's credit note, stock back |
| A return's pickup cannot be booked | The return is refused with Logistics' code; the dispute already made stays until the customer tries again or the overdue sweep clears it before releasing (R1-11's pattern) |
| The return's refund call fails | The return stays `received`; the sweep asks again after 15 minutes with the same key, then every 15 minutes, after the returns it has not tried yet (`tried_at`) |
| Ops or Finance froze the hold too | The return's refund is refused (`HOLD_DISPUTED`) and retried until Finance lifts its freeze; nothing is released meanwhile |
| A replacement's stock has gone | The return switches to a refund (audited); the customer is told |
| No commission rule matches the seller (none for it, its categories or `default`) | The release cannot be priced (`PRICING_RULE_MISSING`, pricing.md §6), never paid at a zero commission: scheduling it is audited `payments_deferred`, Ops' order page shows no release, and the overdue sweep tries again each run until Ops add a rule |
| Comms is down | Events wait in the outbox |

## 8. Tests

- Pure (`commerce-checkout-rules.test.ts`): **property tests**: for any generated cart (sellers, origins, prices, quantities, GST rates, tier discounts, freights), the checkout's totals equal the sums of its seller orders, each line equals Pricing's `priceGoodsLine`, each hold is goods plus freight, lines are grouped one consignment per seller and origin, and shuffling the cart changes nothing; refund lines and the freight rule (only when nothing is kept); the return window; refund timelines in working days.
- Integration (`commerce-marketplace.test.ts`, `commerce-marketplace-returns.test.ts`, Postgres container, core-api's harness fakes for Payments and the mock carrier): **the plan's verify**: a two-seller checkout paid in one intent → both accepted and delivered through the mock carrier's tracking → one return collected and refunded to source with the seller's credit note → the other seller released after its own window, never while the return was open; the cart (server prices, buy box default, merge, limits); stock never oversold by concurrent checkouts; the 30-minute lapse releasing stock and cancelling every order; the SLA sweep; cancellation before dispatch refunding and restocking (customer, seller, Ops), and refused after pickup; Logistics' events driving dispatch and delivery, with the e-way bill above ₹50,000 and an OTP-only proof; claims on a marketplace order with the two-person reject; a replacement; permissions and visibility.
- Payments: split intents (replay, mismatch, capture funding every hold, expiry voiding every hold, a capture of another amount), refunds under one's own dispute, the freight invoice's SAC, and a two-seller flow that ends with a reconciliation run finding no breaks.
- Logistics: the proof retry no longer starved by more than 50 stuck deliveries; the delivery estimates and lead days wired.
- R1-11's and R1-12's suites run unchanged.
- The smoke suite (`scripts/smoke-marketplace.ts`): the plan's verify on the stack (§10).
- Coverage: core-api's 80% gate; `checkout-rules.ts` ≥ 90% branches.

## 9. Open questions

Defaults built while the owner was away; each can change before Wave 2 launches.

| # | Question | Default built |
|---|---|---|
| Q1 | New order tables, or R1-11's generalised? | **R1-11's, with `kind`**: one order core (frozen lines, invoices, e-way bills, proof, claims with the acknowledgement and the two-person reject, releases, sweeps) for both; R1-11's routes read only project orders, so nothing it shows changed. A checkout is new: it is the customer's order, one intent over many seller orders |
| Q2 | What one seller order is | **One per seller and origin** (a location, or the city of a city-wide offer): one pickup, one shipment, one hold. A seller's goods from one location travel together, so in practice one per seller |
| Q3 | Guests | **Signed-in carts only.** A guest's cart lives in the browser; at checkout they sign in by OTP (Identity) and the storefront merges it (`POST /v1/cart/merge`). That is the PRD's "OTP at checkout" |
| Q4 | Payment window and stock | **30 minutes** (Payments' intent); stock held 35 minutes so a capture landing in the last moments still finds it; released at once on the lapse event |
| Q5 | Seller acceptance SLA | **24 hours from payment**, then cancelled by the system with a full refund. Business hours are not modelled |
| Q6 | Freight | **Quoted per consignment at checkout and frozen on the seller order; the shipment is created and booked at acceptance**, not at checkout, so unpaid checkouts leave no shipments. The customer pays the freight with GST into the seller's hold; at release it goes to the platform as its fee with a "Freight" invoice, SAC 996812 at Pricing's rate (logistics.md Q6: the tax adviser confirms the SAC, the rate and that the platform is the supplier). A carrier rate that changed by acceptance is the platform's gain or loss, audited. Freight is refunded on a cancellation before dispatch, and on a return or claim only when nothing is kept |
| Q7 | Cancellation | **Customer and seller before dispatch; the system on a missed SLA or goods returned undelivered; Ops until delivery.** No cancellation fee. An invoiced order gets the seller's credit note |
| Q8 | Returns | **Until the release (7 days after delivery, D14), for any of the five reasons, with at least one photo, approved on request**: the pickup is booked at once and the money refunded when the goods reach the seller. The seller does not approve or inspect in R1; a dispute about the goods' condition goes to Support (R1-43). One return or one claim per order |
| Q9 | Replacements | **From the same offer, when it has the stock; else a refund.** The replacement ships under the original invoice with no money moving (the seller's delivery challan is its own paper; tax adviser), and the seller is paid 7 days after the replacement arrives |
| Q10 | Returned stock | **Not put back automatically**: the seller inspects it and syncs its stock. Stock goes back only on a cancellation before dispatch, or goods returned undelivered |
| Q11 | Refund timelines | **Expected within 7 working days (Monday to Friday) of the refund's request**, the aggregator's longest for cards and net banking; UPI is usually sooner. Shown on the order and in the message |
| Q12 | City-wide offers in a cart | **Delivered by the seller, as in R1-11** (delivery included, no freight, a promised date at acceptance, dispatch and delivery with photos by the seller), so anchor sellers' prices compete in the buy box (offers.md Q7). Their returns are collected by the seller |
| Q13 | The pickup contact | **The location's contact name and phone (new, optional fields)**; a located offer without them cannot be checked out (`PICKUP_CONTACT_MISSING`) until Seller Hub's pickup addresses (R1-30) or Ops add them |
| Q14 | E-way bills for returns and replacements above ₹50,000 | **Generated from the original invoice's number with the lines carried**; whether a return needs the credit note or a delivery challan as its document is for the tax adviser |
| Q15 | Return pickup freight | **The platform's**, not charged to anyone in R1 |
| Q16 | Trade tiers | **A port answering 0** (R1-14 prices tiers and records the discount on the frozen line, which refunds already honour). Built in R1-14: the port prices the business the cart is bought for (trade-accounts.md) |
| Q17 | The buyer's GSTIN on invoices | **Not in R1-13**: R1-14's trade accounts bring it (materials-orders.md Q11 moved there). Built in R1-14: a checkout freezes its business buyer, whose name, address and GSTIN every goods invoice carries (trade-accounts.md T3) |
| Q18 | Delivery slots, partial shipments of one order | **None**: one shipment per seller order, a promised date only |

## 10a. As built (2026-10-17)

- **Migration** `0050_marketplace_orders`: the three tables, `materials_orders`' new columns (`project_id` nullable) with the kind and freight checks, `materials_orders_ck` rewritten (`returning`, a photo or the carrier's OTP), the frozen-terms trigger replaced with the new terms, the checkout's own trigger, locations' pickup contact, stock movements' `restocked`/`cancellation`, Logistics' `tried_at` and reference kinds, and seller-hub.md Q3's one-off category grant. Payments' `0016_split_intents`: the index on `holds.payment_intent_id`.
- **Module** `services/core-api/src/modules/commerce/`: `checkout-rules.ts` (pure), `checkout-pricing.ts`, `cart.ts`, `checkouts.ts`, `seller-orders.ts`, `returns.ts`, `order-events.ts` (R1-11's events by kind), `logistics-port.ts`, `marketplace-dto.ts`, `routes-marketplace.ts` (customer), `routes-seller-orders.ts` (seller and Ops), `schema-marketplace.ts`. R1-11's `work.ts`, `orders.ts`, `claim-decisions.ts` and `stock.ts` gained what both kinds share: a release with the freight as the platform's fee (through `CheckoutPayments`), an OTP proof for platform deliveries, transaction-scoped `sellIn`/`releaseIn`/`restock`, refunded returns netted from the release, and a return or a claim per order.
- **Payments** (`services/payments`): `shares` on `POST /v1/payment-intents` (the response gains `holds`); `disputeRef` on `POST /v1/holds/:id/refund`; `platformFeeSacCode` and `platformFeeDescription` on release breakdowns and the platform-fee invoice. Tests: `test/split-intents.test.ts`, ending in a reconciliation run with no breaks.
- **R1-11's release view** (`ReleaseDto`) shows `platformFeePaise`, `platformFeeGstPaise` and, for freight, its SAC and description, so a scheduled release can be replayed whole.
- **Seller Hub's category hook** (seller-hub.md S2) landed with this task: offers, file rows and R1-11's price lists are refused outside a seller's approved categories (`CATEGORY_NOT_APPROVED`, `category_not_approved`).
- **Wiring**: `app.ts` builds Logistics before Commerce and passes it, Logistics' `leadDays` reads offers (`offerLeadDays`), `server.ts` passes `paymentsCheckout`; the local `EVENT_ROUTES` route `logistics.shipment.` to core-api's queue (`scripts/db-reset.ts`), so a local stack needs `pnpm db:reset` once.
- **Comms**: routes for every §5 event (`services/comms/src/routing.ts`) and the `marketplace.*` templates in core-api's templates seeds; links `checkout` (web `/account/orders/:id`) and `seller_marketplace_order` (Seller Hub `/seller-orders/:id`).

## 11. Checkout recovery (plan TD-07, 2026-11-12)

What happens when a checkout's payment and its stock do not meet as planned. Nothing here moves money by a new path: a refund is R1-11's cancellation refund, and a late or duplicate payment is refunded by Payments itself (payments-ledger.md).

| # | Invariant |
|---|---|
| R1 | Counted stock is never oversold: every hold, sale, release and re-take of an offer's units happens under that offer's row lock (O2). Two buyers after the last 20 units get one checkout and one `OUT_OF_STOCK`, and a refused checkout lets go at once of what it had already held |
| R2 | Sold stock is never released (`RESERVATION_SOLD`); a hold that lapsed is never fulfilled as it was: its units are sold only after they are taken again under the lock (`stock.retakeIn`: the offer on sale, its available stock covering them) |
| R3 | A paid seller order whose stock could not be taken again is never offered to its seller: it is cancelled by the system (`stock_unavailable`) and what its hold holds refunded to source, the stock it did take back on the shelf. The other seller orders of the checkout stand |
| R4 | Payments' events have one effect however often and in whatever order they arrive: each step is idempotent by the order's state under its row lock, in the consumer's transaction with its `consumed_events` row |
| R5 | A payment that Commerce could not turn into a fulfillable order leaves a durable case in the transaction that applied the event; the sweep works it, and Ops see what the system could not recover |
| R6 | A checkout that heard nothing from Payments is not left waiting: after its time to pay and a wait, Commerce asks Payments and applies only an explicit `captured` or `expired` as the event would have been |
| R8 | A short order is never accepted, whatever became of its case: only its refund ends that. Ops cannot close a short order's case while the order is still paid |
| R7 | Only its own customer gives up a checkout, and only while Payments agrees it is unpaid: the intent is closed at Payments first, then the stock released |

**Lock order.** The seller order's row, then each line's offer row and its reservation (`lockBoth`: always the offer first), then the checkout's row, then promotions' rows. `reserve` and `retakeIn` take only the offer and the reservation; a cancellation takes the order, then the offers it restocks. A case row is written and locked after its order.

**Data.** `commerce_checkout_recoveries` (migration 0178), one row per order and kind: `order_id`, `kind` (`stock_short` · `payment_unmatched`), `checkout_id`, `status`, `detail` (the short lines as `lineNo` and `quantity`; or the hold and why: `order_cancelled`, `other_hold`, `not_held`, and up to 20 further holds in `otherHolds`), `attempts`, `last_error` (an error's code, never its text), `tried_at`, `resolved_at`, `resolved_by`, `note` (Ops' own, 3 to 500 characters as the database counts them, required to close; the route counts characters the same way, so an emoji is one). No personal data beyond the ids the order already holds. A stock reservation gains one transition, `released` → `held` (offers.md §3), used only by `retakeIn` in the transaction that sells it. `commerce_checkouts` gains `payment_asked_at` (when Payments was last asked about it; not one of its frozen terms) and the partial index `commerce_checkouts_pending_idx` (`expires_at` where `status = 'pending_payment'`), which the sweep reads.

| Case: from → to | Trigger |
|---|---|
| — → `open` (`stock_short`) | `payments.hold.held.v1` for an order with a line whose stock could not be taken again |
| — → `review` (`payment_unmatched`) | a hold held for a cancelled order, or one the order never asked for; or the sweep finding an intent captured whose hold holds nothing (the order cancelled and the case written in one transaction) |
| `open` → `recovered` | the sweep cancelled the order for the system; its refund is R1-11's (asked again by the cancellations' sweep with the same key while Payments is down) |
| `open` → `review` | the cancellation failed `commerce.checkout.recovery.max_attempts` times (each try `retry_minutes` after the last). A try that failed because Payments or the carrier was down (`PAYMENTS_UNAVAILABLE`, `LOGISTICS_UNAVAILABLE`) is tried again after the wait and not counted: an outage hands nothing to Ops |
| `review` → `recovered` | the sweep finds the order refunding or refunded (Ops cancelled it by hand) |
| `review` → `closed` | Ops, with a note: an unmatched payment at any time; a short order's case only once the order is refunding or refunded (409 `RECOVERY_ORDER_NOT_REFUNDED` while it is still paid, R8) |
| `closed` → `review` | a further, different hold the order cannot take arrives: it is named on the case (`otherHolds`), which comes back to Ops. The same hold again changes nothing |

**The cases the roadmap names.**

| Case | Behaviour |
|---|---|
| Two buyers, the last 20 units | R1. The loser's cart is kept; a miss is counted for the seller (A5) |
| Duplicate submit | The same `Idempotency-Key` replays the first checkout, and the second request's own holds and promotion reservations are released at once. Its intent at Payments, never shown to anyone, lapses unpaid. Another key is another checkout: both hold stock until one lapses or is given up (web shows the open one first) |
| Failed payment | Nothing changes: the checkout waits, its stock held, and `POST /v1/checkouts/:id/pay` replays the same intent while the window is open |
| Abandoned checkout | `POST /v1/checkouts/:id/cancel` (new): Payments closes the intent (`POST /v1/payment-intents/:id/cancel`: 409 `INTENT_PAID` if just paid, `PAYMENT_PROCESSING` while a payment waits to be processed, and then nothing is released); every order is then `cancelled` (`checkout_abandoned`, by the customer) and its stock released at once, promotions and a trade credit drawdown as on a lapse. Payments' own `intent.expired` events then change nothing. Without it, the lapse does the same at the window's end |
| Hold expiry | The lapse event releases at once; should it be late, the stock sweep releases at the window plus the grace (unchanged) |
| Late success: the event after the hold lapsed | R2, R3. Per line: sold as held; else taken again; else short. A short order moves to `paid` (its hold is held) with a `stock_short` case, no `seller_order.paid` event, and `accept` refuses 409 `STOCK_SHORT` (before anything is booked, and again under the order's lock). The sweep cancels it: `refunding`, `cancelled_by` `system`, reason `stock_unavailable`, `seller_order.cancelled` and `refund_started` events, a business's purchase order cancelled with it |
| Late success: paid after the checkout lapsed | Payments refunds it as a late payment and emits no `hold.held`. Should one arrive for a cancelled order all the same, nothing is sold and a `payment_unmatched` case goes to Ops |
| Webhook replay, out of order | R4. A second `hold.held` or an `intent.expired` after it changes nothing; an expiry first cancels, and a later `hold.held` is the row above. Provider webhooks are deduplicated by Payments (payments-ledger.md) before any event exists |
| Crash between payment confirmation and the order's update | Payments commits the capture with its outbox rows; core-api's consumer applies each `hold.held` in one transaction, so a crash rolls it back whole and the redelivery applies it. Should an event never arrive, R6: `commerce.checkout.recovery.unconfirmed_after_minutes` after the window, the sweep reads the intent (`GET /v1/payment-intents/:id`): `captured` pays each order still waiting whose hold holds money (through the same handler: stock sold, taken again or short), those first, then cancels one whose hold holds nothing with a `not_held` case, so the checkout is paid and never lapsed under a paid order; `expired` lapses them; `created`, and any state Commerce does not know, is left alone. Each checkout is asked about once in `retry_minutes`, those never asked first and then the least recently asked (`payment_asked_at`), so one Payments keeps open or cannot answer for never starves newer ones. Audited `commerce.checkout.reconciled`; a question that failed is audited `commerce.checkout.reconcile_failed` with the error's code |
| A seller rejects one part of a paid multi-supplier checkout | Unchanged and now tested end to end: that order `refunding`, exactly its hold refunded to source with the credit note once invoiced, its stock back; the checkout stays `paid`, the other orders are accepted, delivered and released on their own |

**API.**

| Route | Purpose |
|---|---|
| `POST /v1/checkouts/:id/cancel` | The customer's own open checkout given up (another's is 404). 200 with the checkout, `lapsed`; a repeat is the same. 409 `CHECKOUT_PAID`, `INTENT_PAID`, `PAYMENT_PROCESSING`. At most `commerce.checkout.recovery.cancels_per_hour` (30) an hour per customer, then 429 |
| `GET /admin/seller-orders/recoveries?status=` | Ops (`commerce:read`): the cases, those to review first, each with its order's seller, status and amount; staff scoped to cities see only theirs |
| `POST /admin/seller-orders/:id/recovery/close` | Ops (`commerce:manage`; the order's city guard): `kind`, `note`. Only a case in `review`; 409 `RECOVERY_NOT_IN_REVIEW` otherwise, `RECOVERY_ORDER_NOT_REFUNDED` for a short order still paid |

The customer's checkout already shows what they need: the cancelled part's `cancelReason`, who cancelled it and its refund with the expected date (M9).

**Screens** (en, hi, kn on the storefront). The customer's order page says under a part's status why it was cancelled and refunded (the stock had gone, the seller rejected it, the seller did not accept in time), adds that the rest of the order is not affected while another part goes on, and offers "Cancel this order" beside "Pay now" while the order waits for payment (`lib/account/order-recovery.ts`, `components/account/shop-order-ending.tsx`). Seller Hub and Ops word `STOCK_SHORT` on an acceptance. Ops' "Payment recoveries" (`/marketplace/recoveries`, linked from the marketplace orders page): the cases, those needing a person first, with what happened, what to do next, the tries and the last error's code, and every hold named; an unmatched payment in review is closed there with a note, a short order's case is not (cancelling the order closes it).

**Settings** (`checkout-recovery-settings.ts`; Commerce edits each alone, none public): `commerce.checkout.stock_hold_grace_minutes` (5; the constant it replaced; with the time to pay it must fit within `commerce.stock.hold_max_minutes`), `commerce.checkout.recovery.unconfirmed_after_minutes` (10), `.retry_minutes` (15; also the wait between two questions about one checkout), `.max_attempts` (5), `.batch` (50), `.cancels_per_hour` (30).

**Not built here.** The buyer's and supplier's money states and reconciliation exceptions with owners and ages (TD-12); bank-transfer checkouts' slow windows (TD-13, since built: material-bank-transfer.md); a second open checkout of the same cart is not refused or replaced (the buyer gives the first up); the lines of a short order do not go back into the cart; a short order shows in its seller's list as paid until the sweep cancels it (acceptance is refused meanwhile), and the seller then hears of its cancellation without having been asked to accept; an installation's quick job bought with the goods follows Projects' own handlers, not this sweep; the hold of a prepared checkout that never committed (a crash between the intent and the commit) lapses unpaid at Payments, and a `hold.held` for an order Commerce never wrote is ignored as before.

**Tests.** `commerce-checkout-recovery.test.ts` (each row above, on Postgres with the harness's Payments fake), `commerce-checkout-recovery-rules.test.ts` (the case machine, the reservation's new transition, the settings).

## 10. Smoke and screens

**The smoke suite** (`scripts/smoke-marketplace.ts`, after the materials step): a second seller signs up by OTP and is onboarded by Ops as the first was, and Ops set the smoke category's commission, which prices its release (the anchor seller keeps its own rate); each seller opens a Bengaluru location with a pickup contact and an offer with stock; the customer fills the cart with both, checks out to their site with a contact and a floor, and pays once through the mock aggregator; both holds are held and each seller accepts (the pickups booked on the mock carrier); the mock carrier's signed tracking webhooks (posted by the run at the stack's time, since the mock's own poll replays fixed days ahead) dispatch and deliver both; the customer returns one box of the first seller's order with a photo; its pickup is collected and delivered back the same way, the refund goes to source (the run plays the aggregator's `refund.processed`) and the seller's credit note follows; the second seller's release is scheduled 7 days after its delivery and the run releases it as Payments' job would, with the freight invoiced under SAC 996812; a reconciliation run of yesterday (a day that is over) balances and no open break names either hold. A same-day run cannot see today's settlement lines, so the whole flow's settlement and reconciliation, with no breaks, is proved in Payments' `split-intents.test.ts`.

**Screens:** the storefront's cart, checkout and orders were built with R1-16 (storefront.md slice F), and Seller Hub's marketplace orders (accept within the SLA, the packing slip, pickups, returns, the payout per order, payouts and GST reports) with R1-30 (seller-hub.md §4.2). Ops' exceptions (late, failed delivery, RTO, stuck proofs, returns) were built with R1-48 (marketplace-operations.md §4.1: the board and the order page with its notes).
