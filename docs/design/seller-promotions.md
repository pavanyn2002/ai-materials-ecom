# Seller-funded promotions — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-25 (built in R3-06; see "Built" below) |
| **Plan task** | R3-06 |
| **Inputs** | R3 plan W6, §4, §7; R2 plan U4, D23; compliance note §5.4 (194-O gross; seller-funded discounts reduce it); CGST Act s.15(3)(a) (a discount before or at supply, recorded on the invoice, is not part of the value); `promotions.md` (R2-03: rules, eligibility, budgets, the contribution leg), `financing.md` (R2-18: no-cost EMI), `marketplace-orders.md`, `invoices-and-tax.md`, `payments-ledger.md`, `seller-hub.md` |
| **Deployable** | `services/core-api` modules `pricing` (seller promotions on the promotions table, their evaluation, the seller's routes) and `commerce` (the cart and checkout take them off the lines first, the order lines and the goods invoice carry them); `services/payments` (the goods invoice line records the discount); `apps/seller` (Promotions page); `apps/web` (the cart names the seller's offer) |

---

## 1. Purpose and boundary

A seller runs its **own** discounts on its **own** offers: an automatic discount or a coupon code, a percentage (optionally capped) or an amount, with dates, a budget and limits, from Seller Hub. Unlike {Brand}'s promotions (U4), the seller pays for it: it is a **pre-supply discount on the seller's own invoice** (W6). The seller's taxable value, GST, invoice total, hold, commission base, TCS base and 194-O gross all fall with it; {Brand} posts nothing for it.

It does **not**:
- touch {Brand}'s contribution leg: no `promotion_expense`, no contribution on the intent (that stays `promotions.md` §5);
- discount samples, freight or an accepted RFQ bid's lines (a bid is already the seller's negotiated price);
- let a seller target one customer (no `owner_ref`) or run first-order or no-cost EMI offers (those are {Brand}'s);
- give Ops a screen for sellers' promotions (post-v1; Ops' list stays {Brand}'s); Ops may only end one, by its id (S8).

| # | Invariant |
|---|---|
| S1 | A seller promotion is a `pricing_promotions` row with `funder = 'seller'` and its `seller_org_id`; kind `coupon` or `automatic`; no owner. One code space with {Brand}'s coupons (a code names one running coupon) |
| S2 | It covers only its seller's lines, and only the seller's own offers it names (none named: all of them); naming another seller's offer is refused (`PROMOTION_INVALID`, 422) |
| S3 | Its amount is taken off the covered lines' value **before GST** (after any trade tier), spread by value to the paisa; each line keeps at least a paisa of taxable value and each seller order at least the least payment (P6's setting) |
| S4 | Order of stacking: **the seller's discount first**, then {Brand}'s automatic discount and coupon on the discounted lines (with GST), then no-cost EMI on what is left (`financing.md` §4). At most one coupon per checkout: a code is either a seller's or {Brand}'s |
| S5 | The seller's order line, its taxable value and GST, and its goods invoice are at the discounted price; the line keeps `sellerDiscountPaise` (and by promotion, `sellerShares`) and the invoice line records it as `discount_paise` (s.15(3)(a)). Refunds of a line in parts take its discount on the cumulative quantity (floor(D·(before+q)/Q) − floor(D·before/Q)), so they take exactly D in all and the credit notes never pass the invoice |
| S6 | A seller reads and runs only its own promotions, through organisation-scoped routes; another seller's promotion looks absent (404); Ops' routes never show or change a seller's |
| S7 | The seller's discount is reserved, confirmed and released with the checkout under its promotion's row lock, like {Brand}'s (P4); its budget is the most the seller gives away before GST |
| S8 | Codes in their own spaces: a seller's coupon codes start with its **prefix**, a digit and three letters or digits derived from its organisation id (`sellerCodePrefix`, shown in Seller Hub); {Brand}'s codes start with a letter. A seller cannot take {Brand}'s codes or another seller's (but for a rare shared prefix, where the unique index still holds); a taken code is refused without saying who holds it. A seller keeps at most `MAX_SELLER_COUPONS` (20) coupons not ended. Ops may end a seller's promotion (only end), with a reason in the audit |

## 2. Data model

Migration `0123_seller_promotions` (core-api) on `pricing_promotions`:

| Column | Notes |
|---|---|
| `funder` | `brand` (default; every existing row) or `seller` |
| `seller_org_id` | Set exactly when `funder = 'seller'`; indexed with `status` |
| `scope` | jsonb gains `offers` (the seller's offer ids, at most 50) for a seller's; {Brand}'s keep categories and brands |

CHECK `pricing_promotions_funder_ck`: the funder is one of the two; `seller_org_id` is set exactly for a seller's; a seller's is a coupon or automatic and has no owner. Redemptions are unchanged (`pricing_redemptions`, the checkout's reservations of every promotion it applied).

Commerce keeps it in the frozen order lines (`materials_orders.lines` jsonb): `sellerDiscountPaise` and `sellerShares` per line; no new column. {Brand}'s `discountPaise`/`promotionShares` and the order's `contribution_paise` stay {Brand}'s only.

Migration `0028_invoice_line_discount` (payments): `invoice_lines.discount_paise` (bigint, default 0, CHECK ≥ 0). `taxable_paise` is already net of it.

## 3. State machines

A seller's promotion follows `promotions.md` §3: `draft` → `active` ⇄ `paused` → `ended` (or `draft` → `ended`), P7's freeze while running (only the name, a later end and a larger budget change). Its redemptions follow the checkout: `reserved` → `confirmed` (paid) or `released` (lapsed or failed). A refund does not give a seller's budget back (D-R3-06-3).

## 4. Evaluation and pricing (S3, S4)

1. **Lines.** Checkout pricing (`checkout-pricing.ts`) resolves the cart's lines; for a customer's cart it hands each goods line that is not a sample or a bid to Pricing as `{ key, orderKey, sellerOrgId, offerId, valuePaise }`, where the value is the line's taxable value before any seller discount.
2. **Sellers' evaluation** (`seller-promotion-rules.ts`, pure): per seller, the live automatic promotion giving the largest discount (ties: earlier start, then id); the coupon in the cart if it names a seller's coupon (refusals as `promotions.md` §4: `COUPON_ENDED`, `COUPON_NOT_FOR_THESE`, `COUPON_MINIMUM`, `COUPON_USED`); amounts as {Brand}'s (percent with cap, or an amount at most the value), minimums on the value before GST; each spread by value; then the line and order floors, the later promotion giving way.
3. **Priced again** with each line's `sellerDiscountPaise`: Pricing's goods line takes it off after the tier discount and before GST (`priceGoodsLine`). The carrier's declared value is this invoice value.
4. **{Brand}'s evaluation** (`promotions.md` §4) on the discounted lines' totals with GST; a code that was a seller's is not looked up again, and the cart's refusal is the seller's.
5. **No-cost EMI** last, on what the lines still cost.
6. **Checkout**: the expected price (`expectedPayPaise`) includes both; the sellers' and {Brand}'s applied amounts are reserved together (`PROMOTION_EXHAUSTED` refuses the lot).

## 5. Money

- **Seller's invoice and share** (Verify): the order's taxable value falls by exactly the seller's discount; its GST is recomputed on the lower value; its hold (the intent's share for it) is the discounted goods with freight, so it falls by exactly what the invoice total falls by (the discount with its GST).
- **{Brand}'s contribution**: computed only from {Brand}'s promotions on the discounted lines; never includes the seller's discount. A fixed {Brand} amount is the same with or without a seller's discount (property-tested); a percentage is of the lower price, as the customer pays it.
- **Release** (`priceOrderRelease`, unchanged): commission at its existing rate per line on the reduced taxable value; TCS and 194-O TDS on the reduced value; the breakdown equals the hold (C6). Payments' goods invoice standing equals the hold, so the release passes C7.
- **Ledger**: nothing new. The capture is for what the customer pays; no expense or contribution posting for the seller's discount; reconciliation sees an ordinary (smaller) capture and transfer.

## 6. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/{orgId}/promotions` | `org:orders:read`, org-scoped | The seller's promotions, newest first |
| `GET /v1/orgs/{orgId}/promotions/{id}` | `org:orders:read`, org-scoped | One of its own; another's 404 |
| `POST /v1/orgs/{orgId}/promotions` | `org:offers:manage`, org-scoped | A draft; its offers must be the seller's own |
| `PUT /v1/orgs/{orgId}/promotions/{id}` | `org:offers:manage`, org-scoped | As Ops' update (P7; `STALE`) |
| `POST /v1/orgs/{orgId}/promotions/{id}/status` | `org:offers:manage`, org-scoped | activate, pause, resume, end |
| `POST /admin/pricing/seller-promotions/{id}/end` | `promotions:manage`, staff | S8: Ops end a seller's promotion with a reason (audited `pricing.promotion.ended_by_ops`); another's id is 404 |
| `GET /v1/cart` | customer | Gains `sellerPromotions` (each with `sellerOrgId`) and per line `sellerDiscountPaise`; a line's `discountPaise` stays the trade tier's |
| `GET /v1/checkouts/{id}` | customer | Order lines gain `sellerDiscountPaise` |
| Payments `POST /v1/holds/{holdId}/supply-invoice` | service | Lines take an optional `discountPaise`; invoice lines show `discount` |

The seller routes serve people only (`kinds: ['user']`), never API keys or services; the list also answers the seller's `codePrefix`. No new permission: a discount is a price decision, taken with `org:offers:manage` like the offers it covers; members read with `org:orders:read` like the offers list. Every change is audited (`pricing.promotion.*`, with `funder` and `seller_org_id` on creation).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A seller's promotion ends or runs out between cart and checkout | The checkout prices again without it: `PRICE_CHANGED` with the new price, or `PROMOTION_EXHAUSTED` at the reservation |
| Two checkouts take the last of a seller's budget | The row lock serialises them, as P4 |
| A seller names another seller's offer | 422 `PROMOTION_INVALID` with the offers refused |
| Another seller reaches for the promotion | 403 on the other organisation's path; 404 through its own |
| A checkout lapses or fails after reserving | All its reservations are released, sellers' and {Brand}'s |
| Payments is down at dispatch | The invoice waits as before; the retry carries the same lines (and discount), so it replays |

## 8. Tests

- `test/seller-promotion-rules.test.ts` (core-api, pure): evaluation and refusals; property tests (R3-06 Verify): the seller's invoice taxable value falls by exactly its discount and its share (hold) by exactly the invoice's fall, the other seller's order unchanged; {Brand}'s contribution unchanged by and never carrying the seller's discount, customer paid + contribution = total; the release on the reduced value reconciles to the hold, with commission, TCS and TDS no higher; partial refunds keep lines whole.
- `test/seller-promotions.test.ts` (core-api, Testcontainers): organisation scoping and own offers; the cart and checkout with a seller's discount and {Brand}'s coupon; reservations confirmed on payment and released on lapse; the goods invoice's lines at dispatch carry the discount.
- `test/seller-discount-invoices.test.ts` (payments, Testcontainers): the invoice line records the discount, the PDF shows it, the release on the reduced value, no promotion expense, GSTR-8 reconciled, and the day reconciles with the aggregator with no break.
- `apps/seller/e2e/promotions.spec.ts` (stack): an owner writes and starts a 10% discount; a buyer's cart shows it before GST; another business is refused; ending it removes it; axe and widths.
- R2-03's and R2-18's tests (`promotion-rules`, `promotions`, `no-cost-emi-checkout`) keep passing.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Should Ops see and pause sellers' promotions? | Not in R3-06; post-v1 (a seller's promotion is its own price) |
| Q2 | GST on a seller's coupon given after the invoice (a post-supply discount, s.15(3)(b)) | Not offered: every seller discount is known at checkout and is on the invoice |
| Q3 | Should the storefront's product pages show a seller's automatic discount before the cart? | Not in R3-06: the cart and checkout show it |

## Decisions taken unattended

| # | Decision |
|---|---|
| D-R3-06-1 | Seller promotions live in `pricing_promotions` with a funder column, not a table of their own: one code space for coupons, one reservation and budget path (P4) |
| D-R3-06-2 | Seller benefits and minimums are before GST, as sellers price their offers; the customer saves the discount with its GST |
| D-R3-06-3 | A refund does not give a seller's budget back (the budget counts what was given at sale); {Brand}'s keep P5 |
| D-R3-06-4 | No new permission: `org:offers:manage` writes, `org:orders:read` reads |
| D-R3-06-5 | The invoice records only the seller's promotional discount per line (`discount_paise`); the trade tier's discount stays inside the unit-price arithmetic as before |
| D-R3-06-6 | One coupon per checkout across sellers and {Brand} (P6 kept); a seller's automatic discount stacks with {Brand}'s coupon and automatic discount |
| D-R3-06-7 | (Review M1) Code spaces: sellers' codes start with a digit-led per-seller prefix, {Brand}'s with a letter; at most 20 seller coupons not ended; Ops' end-only route. A paid checkout's seller coupon leaves the cart like {Brand}'s, named by Pricing from the checkout's redemptions |

## Built

R3-06, 2026-10-25, on `feat/r3-06`: migrations core-api `0123_seller_promotions`, payments `0028_invoice_line_discount`; Pricing `seller-promotion-rules.ts`, `routes-seller-promotions.ts`, owner-scoped `promotions.ts`; Commerce checkout pricing, cart and checkout, order lines and goods invoice; Payments invoice lines and PDF; Seller Hub `/promotions`; the storefront cart's seller-offer rows.
