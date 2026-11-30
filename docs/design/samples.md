# Samples — design

| | |
|---|---|
| **Status** | Draft v0.2, 2026-10-20: built against the defaults in §9; v0.2 adds the review's fixes (S8, S9, Q12–Q15, migration `0083_sample_refund_caps`) |
| **Plan task** | R2-10 |
| **Inputs** | R2 plan §6 row R2-10 and decision D22; D12 (refunds to source, no wallet or stored balance); `marketplace-orders.md` (R1-13: carts, checkouts, seller orders, returns, M1–M9); `offers.md` (R1-12: offers, stock, the buy box); `promotions.md` (R2-03: {Brand}'s contribution, `promotion_expense`, P3, P5); `payments-ledger.md` (holds, refunds, F6/F7, I6); `kpis.md` (R1-46 and R2-38: domain events into the KPIs); compliance note §5.5 (no stored value) |
| **Deployable** | `services/core-api` module `commerce` (sample offers, the sample box, sample seller orders, sample fee refunds; migration `0082_samples`); `services/payments` (a refund {Brand} funds, no migration); `packages/contracts` (events); `packages/analytics` (sample → order conversion); `services/comms` (the refund message); `apps/seller` (sample per offer), `apps/web` (product page, cart, order), `apps/ops` (badge, filter, fees) |

---

## 1. Purpose and boundary

A customer can see a material before buying a room of it. A **seller offers a sample of a variant** at its own sample price, from its own sample stock, on any of its offers (one sample offer per offer, so per variant and origin). The customer puts samples in a **sample box** in the cart, at most **five per order**, and checks them out with or without goods: the samples become a **seller order of their own** (one per seller and origin), **delivered free**, next working day in the launch city where the seller can, priced and paid like any order line, held and released to the seller as R1-13's orders are, but **never returnable**. When the same customer then orders **that product** (any variant) and the order is **delivered**, Payments **refunds the sample's fee to the payment's source**, once per sample line, if that order was paid within **90 days of the sample's delivery**. {Brand} funds that refund, so the seller keeps its sample price, and no balance or credit is ever kept (D12).

It does **not**:
- let a seller make the refund (R3): {Brand} pays it, like an R2 promotion (Q5);
- put samples on promotions, trade tiers or coupons (Q6);
- send samples for project materials orders (R1-11) or a vendor's job purchase (procurement);
- deliver samples outside R1-13's carriers and sellers' own deliveries, or quote freight for them;
- keep any balance: a sample fee comes back to the card, UPI or bank it came from, or not at all.

| # | Invariant |
|---|---|
| S1 | A sample offer belongs to one of the seller's offers: price a paisa to ₹5,000 before GST, stock 0 or more, `active` or `paused`. A paused one, one without stock, or one whose offer is off sale cannot be added or checked out |
| S2 | A cart holds at most five samples, one per variant, also under concurrent adds (the customer's box is locked while counted); a checkout refuses a sixth whatever the cart let in (`SAMPLE_LIMIT`) |
| S3 | Samples are their own seller order (`materials_orders.sample`), with no freight (a database check), each line one piece at the sample price with GST; a checkout takes one of each from sample stock under its row lock when it commits, and a lapse or a cancellation before dispatch gives it back. Returns of a sample order, or of a sample line, are refused (`SAMPLE_NOT_RETURNABLE`) |
| S4 | A sample's promise is the next working day when its seller offers next-day samples, ships from the launch city and delivers there; otherwise the offer's lead days (at least one) |
| S5 | Each delivered sample line gets one refund record (unique per order line) with its clock: from the sample order's delivery, 90 days. A product order counts when it was paid after the sample's checkout and no later than the window's end |
| S6 | The fee is refunded when the same customer's order of a variant of the same product is **delivered** (so paid and never cancelled first); once per sample line whatever orders follow or events are redelivered; to source, by Payments, from {Brand}'s money, the hold untouched; a failed refund is asked again under a new key |
| S7 | What the customer gets back from a hold and from {Brand} together never exceeds what they paid into it (Payments checks both kinds of refund against each other). A fee is refunded up to what is left of what the customer paid (`upToPaid`); with nothing left it ends `not_refundable` |
| S8 | The fees one product order brings back, per product, never exceed what the customer paid for that product's goods in it (with GST, without freight; Q12). A fee that fits is refunded in full, one that does not fit is refunded up to the room left, and with no room left it ends `not_qualifying` (`over_cap`) |
| S9 | A customer who belongs to the sample's selling organisation cannot box its samples (`SAMPLE_OWN_SELLER`, the box and the checkout) and never gets a fee back: checked with Identity before Payments is asked, ending `not_qualifying` (`seller_member`) (Q13) |

## 2. Data model (`core_api` schema, migration `0082_samples`)

**`commerce_sample_offers`** (`smo_…`): `offer_id` (unique, `commerce_price_items`), `seller_org_id`, `variant_id`, `price_paise` (per sample, excluding GST; check `0 < price ≤ 500,000`), `stock` (≥ 0), `next_day`, `status` (`active` · `paused`), `version`, `updated_by`, timestamps.

**`commerce_cart_samples`** (`cts_…`): `customer_id`, `variant_id`, `offer_id`, `created_at`; unique (`customer_id`, `variant_id`). The cap of five is enforced under a transaction-scoped advisory lock on the customer's box.

**`materials_orders.sample`** (boolean, default false): a marketplace order of samples only; check `not sample or (kind = 'marketplace' and freight = 0)`. Order lines (`lines` jsonb) gain `sample: true` on sample lines (unit `PCS`, quantity 1).

**`commerce_sample_refunds`** (`smr_…`)

| Column | Notes |
|---|---|
| `order_id`, `line_no` | The sample order and line; unique together (S6: once per line) |
| `customer_id`, `variant_id`, `product_id` | Who and what; matching is by customer and product (Q2) |
| `hold_id`, `amount_paise` | The sample order's hold (the payment's source) and what the customer paid for the line with GST |
| `sample_paid_at`, `delivered_at`, `window_ends_at` | S5: a product paid after `sample_paid_at` and by `window_ends_at` (`delivered_at` + 90 days) counts |
| `status` | `waiting` → `due` → `requested` → `refunded`; `waiting` → `expired`; `requested` → `due` when the aggregator fails it; `due` → `refunded` when a replayed key's refund completed; `waiting`/`due` → `not_qualifying`; `due` → `not_refundable` |
| `refund_paise` | What is refunded once due: the fee, or less under the product order's cap (S8) or what Payments took (S7); added by `0083_sample_refund_caps` (rows due or further before it: the fee) |
| `closed_reason`, `closed_at` | Why a `not_qualifying` (`over_cap`, `seller_member`) or `not_refundable` (`nothing_left`) fee is not refunded (`0083`) |
| `product_order_id`, `due_at` | The product order whose delivery made it due |
| `refund_id`, `attempts`, `requested_at`, `refunded_at`, `tried_at`, `expired_at` | Payments' refund (unique), and the retry bookkeeping |
| `version`, timestamps | |

**Payments** (no migration): `refunds.kind` gains `platform`: a refund to the source of a hold's payment that {Brand} funds, leaving the hold as it is.

## 3. State machines

Sample refund (`SAMPLE_REFUND` in `sample-rules.ts`):

| From → to | Trigger |
|---|---|
| — → `waiting` | the sample order delivered (Work's delivery, in its transaction); `commerce.sample.delivered.v1` |
| `waiting` → `due` | the customer's goods order with a variant of the product delivered, paid within the window; or, at the sample's own delivery, such an order delivered already; `commerce.sample.converted.v1` |
| `due` → `requested` | Payments took the refund (`POST /v1/holds/:id/platform-refund`, key `sample-refund:<id>:<attempts>`); `commerce.sample.refund_started.v1` (Comms tells the customer) |
| `requested` → `refunded` | `payments.hold.platform_refunded.v1` for that refund |
| `requested` → `due` | `payments.refund.failed.v1` for that refund: attempts + 1, asked again under the next key |
| `waiting` → `not_qualifying` | the product order's cap leaves no room for the fee (S8, `over_cap`) |
| `due` → `not_qualifying` | Identity says the customer belongs to the sample's seller, checked before Payments is asked (S9, `seller_member`) |
| `due` → `not_refundable` | Payments answers `REFUND_NOTHING_LEFT`: a claim or cancellation already gave back what the customer paid (S7, `nothing_left`) |
| `due` → `refunded` | Payments answers a replayed key with a refund already `completed` (its answer was lost) |
| `requested` → `refunded` · `due` | the sweep, when a refund asked 6 hours ago or more has had no answer: Payments' `GET /v1/refunds/:refundId` says `completed`, or `failed`/`rejected` (attempts + 1) |
| `waiting` → `expired` | the sweep, 30 days after the window closed (a product paid on the last day still has time to arrive) |

Seller orders of samples use R1-13's machine unchanged, except that `delivered` → `returning` is refused.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/samples` | `org:orders:read`, org-scoped | The seller's sample offers |
| `PUT /v1/orgs/:orgId/offers/:offerId/sample` | `org:offers:manage`, org-scoped | `pricePaise`, `stock`, `nextDay`, `active`; another seller's offer is 404; `SAMPLE_PRICE_INVALID`, `SAMPLE_STOCK_INVALID` |
| `GET /v1/commerce/variants/:variantId/samples?city=` | public, rate-limited (on `public-operations.json`) | The product page's samples, cheapest first, with the seller's name, the price before GST and the GST rate, next day or not; `maxPerOrder` |
| `PUT /v1/cart/samples/:variantId` | customer | `offerId` or `city` (the cheapest reaching it, never the customer's own seller's); 409 `SAMPLE_LIMIT`, 422 `SAMPLE_NOT_OFFERED`, 409 `SAMPLE_OWN_SELLER` (S9); answers the cart |
| `DELETE /v1/cart/samples/:variantId` | customer | Answers the cart |
| `GET /v1/cart` | customer | Lines gain `sample`; consignments `sample`; `samples: { count, max }`; problem `sample_unavailable` |
| `POST /v1/checkouts` | customer | The box checks out with the goods; 409 `SAMPLE_OUT_OF_STOCK` when a sample ran out since the cart was priced; 409 `SAMPLE_PENDING` when a boxed sample is in another of the customer's checkouts waiting for payment (Q14); 409 `SAMPLE_OWN_SELLER` (S9) |
| `GET /v1/checkouts/:id` | customer | Orders gain `sample`; lines `sample` and `returnable`; `sampleRefunds` (each line's state, window, expected date, refund) |
| `GET /admin/seller-orders?sample=true\|false` | `commerce:read` | Sample orders only, or goods only; orders carry `sample` and `sampleRefunds` |
| Payments `POST /v1/holds/:holdId/platform-refund` | `payments:hold:refund`, services | `amountPaise`, `reason`, `upToPaid`, `Idempotency-Key`; answers the refund with its `status` and `amount` (a replayed key answers what the first refund became); 409 `HOLD_INVALID_TRANSITION` before capture; 422 `REFUND_EXCEEDS_PAID` (S7); with `upToPaid`, at most what is left of what the customer paid, and 422 `REFUND_NOTHING_LEFT` when nothing is |
| Payments `GET /v1/refunds/:refundId` | `payments:hold:read`, staff or services | One refund as it stands (core-api's sweep settles an unanswered sample refund with it) |

No new permissions.

## 5. Events and KPIs

| Event | Data | Consumers |
|---|---|---|
| `commerce.sample.delivered.v1` | sample order, checkout, customer, seller, `sampleRefundId`, variant, product, amount, `windowEndsAt` | analytics `sample_delivered` |
| `commerce.sample.converted.v1` | `sampleRefundId`, sample order, `productOrderId`, customer, product, amount | analytics `sample_converted` |
| `commerce.sample.refund_started.v1` | `sampleRefundId`, order, checkout, customer, amount, `expectedBy` | Comms `marketplace.sample_refund_started` to the customer |
| `payments.hold.platform_refunded.v1` | hold, refund, customer, purpose, purpose ref, amount, reason | core-api (the sample refund `refunded`); under `payments.hold.` so the existing route reaches core-api's queue |

**Sample → order conversion** (`kpisOf`: `samplesDelivered`, `sampleConversion`): of the sample lines delivered in a period, the share whose `sample_converted` exists at any time (looked up in the history, as the fulfilment KPIs pair across periods). `infra/athena/kpis.sql`, `kpis:load` (two columns) and Metabase's "Sample to order conversion per month" follow.

## 6. Money

- **The sample order** is an R1-13 seller order: its hold is the sample lines with GST (no freight), invoiced by the seller, released 7 days after delivery (D14) with commission as for its category; cancellations before dispatch refund it from the hold. No promotion applies to it.
- **The fee's refund** (S6) is {Brand}'s: Payments posts `Dr promotion_expense · Cr refunds_payable[c]` (F6 from {Brand}), then F7 as any refund (`Dr refunds_payable[c] · Cr funds_at_pa`), refunding the hold's own captured payment at the aggregator. The hold, its release and the seller's invoice are untouched, so the refund works the same before or after the seller was paid. A failure reverses the F6 (`Cr promotion_expense`).
- **S7**: Payments sums the hold's own refunds and {Brand}'s refunds of its payment, and refuses either kind past what the customer paid into the hold.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Six adds race | The advisory lock orders them; exactly five land, the sixth gets `SAMPLE_LIMIT` |
| A sample runs out between cart and checkout | The commit's row-locked decrement finds none: 409 `SAMPLE_OUT_OF_STOCK`, nothing committed, the goods' reservations released, the cart shows `sample_unavailable` |
| The seller pauses samples with some in carts | The cart shows `sample_unavailable`; the checkout refuses until removed |
| The checkout lapses, or the sample order is cancelled before dispatch | Each sample back on the sample offer's stock (in the event's or the cancellation's transaction) |
| The product is delivered before the samples (both bought close together) | At the samples' delivery, the customer's delivered goods orders paid in the window are checked: the fee is due at once |
| Payments down when the fee is due | The row stays `due`; the sweep asks again 15 minutes on with the same key, so a refund made despite a timeout is never made twice |
| Payments refuses (4xx) | Attempts + 1 and asked again under the next key, at most 5 times; then it waits for Ops (the order page shows it `due`, worded as qualifying, never as on its way) |
| A replayed key answers a refund that failed since (its event not applied yet) | Attempts + 1 and asked again at once under the next key |
| A replayed key answers a refund that completed (the first answer was lost) | `refunded` at once |
| Payments took the refund but its event never came | The sweep reads the refund 6 hours on (and every 6 hours after) and settles it: `completed` → `refunded`, `failed` → `due` under the next key |
| Identity is down when a fee is due | Nothing is asked of Payments (S9 cannot be checked); the sweep tries again 15 minutes on |
| Two checkouts opened from one box | The second commit, under the box's lock, finds the sample in the first `pending_payment` checkout: 409 `SAMPLE_PENDING`; once the first lapses (or is paid), the box checks out again |
| The aggregator fails the refund | `payments.refund.failed.v1`: back to `due`, the next key next time |
| The event arrives twice | The consumer's inbox applies it once, and every step is guarded by state |
| A damage claim was refunded on a sample order | Payments refunds the fee up to what the customer still paid (S7, `upToPaid`); with nothing left the fee ends `not_refundable` and the customer is told why (Q8, Q15) |

## 8. Tests

- Pure (`sample-rules.test.ts`): the cap, the terms, the promise (next working day, Saturdays, holidays, elsewhere the lead days), the window and its clock, the refund's states, a checkout putting samples in their own free seller order and refusing a sixth.
- Integration (`samples.test.ts`, Postgres container, the harness's carrier and Payments fakes): **the plan's verify** (three samples → delivered → the product ordered → refunded to source once delivered, not when paid; a sixth refused; no balance in the customer's pages); the cap under six concurrent adds; the cheapest sample by city, `SAMPLE_NOT_OFFERED`, `sample_unavailable`; free delivery and the next-day promise; sample stock taken, given back on a lapse and a cancellation; returns refused; once per line (a second product order, a redelivered delivery event); any variant of the product, only the same customer; the 90-day window and expiry; nothing when the product's order is cancelled before dispatch; a failed refund asked again under a new key; Seller Hub's and Ops' routes and the public read.
- Payments (`platform-refunds.test.ts`): the refund to the payment's source from {Brand}'s money with the hold untouched and its own event; replay; S7 both ways; `upToPaid` after a claim and on a hold refunded in full; the refund read; a failure gives {Brand} its money back; no refund before capture; the books balance.
- Review fixes (`samples.test.ts`, `sample-rules.test.ts`): the cap (S8), a seller's member refused in the box and the checkout and never refunded (S9), what a claim left and nothing left (S7), a replayed failed or completed key, the sweep settling unanswered refunds, `SAMPLE_PENDING`; web (`samples.test.tsx`, `alternatives.test.tsx`): the honest wording of each state, no swaps on sample lines.
- Analytics (`analytics.test.ts`, `kpis.test.ts`): both mappings; the conversion with redeliveries and across periods. Comms (`units.test.ts`): the refund message.
- Apps: web (`samples.test.tsx`: the client cap disabling the button, the product page block, the cart's sample group, the order's "not returnable" and fees), Seller Hub (`samples.test.ts`: the form and the summary), Ops (`marketplace.test.ts`: the badge, the count, the fee states).
- Playwright (`apps/web/e2e/samples.spec.ts`, not run here): the plan's verify on the stack through the screens.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | What "per order" means for the cap | **Per checkout** (and per cart): at most five samples across all sellers in one checkout; a sample of each variant at most once in a box |
| Q2 | Same product or same variant | **The same product, any variant**: a customer samples one shade and orders another of the same tile; the sample was for the product. Any seller's offer of it counts, since {Brand} funds the refund |
| Q3 | When the clock starts | **At the sample order's delivery**; the product must be paid after the sample's checkout was paid and within 90 days of that delivery. Bought together in one checkout does not count |
| Q4 | Sample price limits | **₹0.01 to ₹5,000 before GST**, one piece per sample (unit `PCS`), GST at the variant's rate |
| Q5 | Who pays the refund | **{Brand}**, as an R2 promotion (`promotion_expense`): the seller's order, invoice, commission and release stay as sold (`promotions.md` P3). A seller-funded sample credit is R3's |
| Q6 | Promotions, tiers and coupons on samples | **None**: samples are at the seller's sample price and come back another way |
| Q7 | Refund at delivery or after the return window | **At the product order's delivery** (paid and never cancelled before dispatch; cancellation is only possible before). A customer who then returns the product keeps the refunded fee: small amounts, accepted; refunding at the release instead would delay it by 7 days |
| Q8 | Claims on a sample order | **R1-11's damage claim stays open** to samples; a claim's refund and the fee's refund are capped together by Payments (S7) |
| Q9 | Who carries samples | **The offer's own delivery mode**: located offers by the platform's carrier (booked at acceptance; its cost is the platform's, as the freight is 0), city-wide offers by the seller. No carrier quote at checkout: a sample consignment is assumed serviceable |
| Q10 | The launch city | **Bengaluru** (`SAMPLE_NEXT_DAY_CITY`), as the storefront's `LAUNCH_CITY`; more cities with the launch plan |
| Q11 | Guests | **Signed-in only**: "Order a sample" asks a guest to sign in and brings them back; the guest cart does not carry samples |
| Q12 | A cap on what a product order brings back (review, refund farming; **for the owner to confirm**) | **The fees one product order triggers are capped, per product, at that order's goods value for the product** (what the customer paid for its lines, with GST, without freight). Fees are taken oldest delivery first; one that fits is refunded in full, the one that reaches the cap up to the room left, and the rest **do not qualify** (`not_qualifying`, `over_cap`): final, even if a later order of the product would have room. The customer is told plainly that the fee stays paid because the order came to less than the fees |
| Q13 | Members of the selling organisation (review, refund farming; **for the owner to confirm**) | **A customer who is a member of the sample's seller cannot add its samples to the box** (`SAMPLE_OWN_SELLER`; the cheapest-by-city choice skips that seller's offers) **and never qualifies for a refund**: the box and the checkout use the session's memberships; the refund asks Identity's members of the seller (`/internal/subjects/facts`, as Growth's referrals do) just before Payments is asked, so a membership gained after the purchase still counts. Separate accounts the seller controls without membership are not detected; Q12's cap bounds what they can take |
| Q14 | Two checkouts from one box | **The second is refused** (`SAMPLE_PENDING`) while the first waits for payment (30 minutes at most), rather than cancelling the first |
| Q15 | A fee when a claim or cancellation already gave money back | **Refunded up to what is left of what the customer paid** for the sample order; with nothing left, final (`not_refundable`) with honest wording, no Ops step |
