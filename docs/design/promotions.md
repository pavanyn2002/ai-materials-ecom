# Promotions — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18 (built in R2-03) |
| **Plan task** | R2-03 |
| **Inputs** | PRD §5.2 (promotions: coupon codes, automatic discounts, first-order offer), §9 (Ops marketing: promotions and coupons), §12; R2 plan U4, U5, §5.2, D23; ADR-0024; compliance note §5.4 (194-O gross: {Brand}-funded discounts do not reduce it), §5.5 (no stored value); `marketplace-orders.md` (checkouts, seller orders, holds, returns), `payments-ledger.md` (holds, intents, F1, F6), `pricing.md` (rules, snapshots), `storefront.md` (cart, checkout) |
| **Deployable** | `services/core-api` modules `pricing` (promotions, evaluation, redemptions) and `commerce` (the cart and checkout apply them); `services/payments` ({Brand}'s contribution to a hold, refunds that return it, transfers from {Brand}'s balance); screens in `apps/ops` (promotions) and `apps/web` (coupon in the cart) |

---

## 1. Purpose and boundary

{Brand} runs promotions on the marketplace: a **coupon code** a customer types, an **automatic discount** on what is in the cart (a category, a brand, a cart value), and a **first-order offer**. Every R2 promotion is **{Brand}-funded** (D23): the customer pays less, the seller's order, invoice and share stay at the offer price, and {Brand} pays the difference into the seller's hold. That keeps the seller's money, GST and 194-O gross untouched (compliance §5.4) and nothing becomes stored value (§5.5): a promotion only lowers the price of the order it is applied to.

It does **not**:
- discount freight, project materials orders (R1-11), quick jobs, milestones or packages: marketplace goods only in R2;
- let sellers fund discounts (R3, W6; **built in R3-06**, `seller-promotions.md`: a seller's own discount comes off its lines before GST first, then these promotions apply to the discounted lines, then no-cost EMI) or show bank offers (the PA's Offers product, with EMI in R2-18);
- give points or referral rewards (R2-02 issues them as single-use coupons through this module);
- hold any balance: a coupon is a right to a discount on one order, not money.

| # | Invariant |
|---|---|
| P1 | The server evaluates promotions; the cart shows what the checkout will charge, and the checkout's snapshot freezes each applied promotion, its amount and how it is spread over lines |
| P2 | Customer pays + {Brand}'s contribution = the checkout's total, and per seller order: its hold = what the customer paid for it + its contribution |
| P3 | A seller's hold, invoice, release breakdown, commission, TCS and TDS are exactly what they would be without the promotion |
| P4 | A promotion's budget and limits are never exceeded, also under concurrent checkouts: a checkout reserves its discount under the promotion's row lock; a lapsed checkout gives it back |
| P5 | Refunds return what the customer paid for the refunded lines to source, and the contribution on those lines to {Brand}, never to the customer |
| P6 | At most one coupon and one automatic discount (the best one) per checkout; the customer always pays at least ₹1 for a seller order |
| P7 | Every change to a promotion is audited; a running promotion's benefit, scope and dates are frozen (pause, extend the end, or raise the budget only) |

## 2. Data model

**`pricing_promotions`** (`prm_…`)

| Column | Notes |
|---|---|
| `name` | Ops' name, shown to customers |
| `kind` | `coupon` (needs `code`), `automatic`, `first_order` (automatic for a customer's first paid marketplace order) |
| `code` | Upper-case, 4–20 letters and digits, unique among coupons that are not ended |
| `benefit_kind` | `percent` (`benefit_bps`, 1–9,000, with `cap_paise`) or `amount` (`benefit_paise`) |
| `min_goods_paise` | The eligible goods (with GST) a cart needs |
| `scope` | jsonb: `{ categories?: string[], brands?: string[] }`; empty means every product |
| `starts_at`, `ends_at` | |
| `budget_paise` | The most {Brand} spends on it; `reserved_paise`, `spent_paise` and `uses` (checkouts holding or having used it) are kept beside it under the row lock |
| `per_customer` | Uses a customer may make (default 1) |
| `total_uses` | Uses in all, or null |
| `owner_ref` | For a coupon made for one customer (R2-02's rewards, made by the system as a single-use `amount` coupon with a 12-character code): only they can use it, and Ops may only end it |
| `status` | §3 |
| `version`, `created_by`, timestamps | |

**`pricing_redemptions`** (`rdm_…`): `promotion_id`, `customer_id`, `checkout_id` (unique with the promotion), `amount_paise`, `returned_paise`, `status` (`reserved`, `confirmed`, `released`), timestamps. The per-customer count and the totals come from these rows.

**Commerce.** `commerce_cart_coupons` keeps the coupon a customer typed (one per customer, upper-cased). `commerce_checkouts` gains `discount_paise` (below its total) and `promotions` (jsonb: each applied promotion's id, name, code, amount, and its amount in each seller order, `orders`, for refunds). Seller orders (`materials_orders` of kind `marketplace`) gain `contribution_paise` (below the order's goods and freight) and `contribution_returned_paise` (what refunds gave back so far); each order line in `lines` gains `discountPaise` (its share, P1) and `promotionShares` (that share by promotion), and a refund line the same for the refunded quantity. The hold is still the order's goods plus freight (P2); the intent is for what the customer pays.

**Payments.** `holds` gains `contribution_paise` and `contribution_returned_paise`. Chart v2 adds `promotion_expense` (expense, debit).

## 3. State machines

Promotion: `draft` → `active` → `paused` ⇄ `active` → `ended` (or `draft` → `ended`). `active` only between `starts_at` and `ends_at`; past `ends_at` it evaluates as ended. Redemption: `reserved` → `confirmed` (the checkout is paid) or `released` (it lapsed). Invalid moves answer `INVALID_TRANSITION` (409).

## 4. Evaluation (P1, P6)

1. **Eligible lines:** marketplace lines whose product is in the scope; goods with GST only.
2. **Automatic:** of the active automatic and first-order promotions the customer qualifies for, the one giving the largest discount (ties: the earlier `starts_at`, then id).
3. **Coupon:** the code typed, if active, within its limits and owner, and the cart meets its minimum; else a named refusal (`COUPON_UNKNOWN`, `COUPON_ENDED`, `COUPON_USED`, `COUPON_MINIMUM`, `COUPON_NOT_YOURS`).
4. **Amount:** percent × eligible goods, capped; or the fixed amount, at most the eligible goods.
5. **Spread:** each promotion's amount over its eligible lines in proportion to their gross, to the paisa (largest remainder, ties by line order), leaving the customer at least a paisa of every line; then each seller order's contribution is the sum of its lines' shares, capped so the customer pays at least ₹1 for it (P6); what a cap removes is not given elsewhere.
6. **Budget:** the evaluation leaves out a promotion whose budget or uses cannot take this cart. The checkout evaluates again just before it reserves, under each promotion's row lock: `spent + reserved + amount ≤ budget` (also a CHECK on the row), uses within limits; a checkout that loses that race answers `PROMOTION_EXHAUSTED` and nothing is kept. A reservation is released when its checkout lapses, fails before committing or is a duplicate request, and by a sweep 73 hours on, longer than any checkout's payment intent lives (Payments' `INTENT_TTL_MINUTES`, at most a day; a checkout paid by bank transfer, at most 72 hours: material-bank-transfer.md T3), so a payable checkout never loses its reservation; a payment applied later still (consumer lag) counts as spend if the budget and uses take it, else it is audited for Finance. The checkout page sends the amount it showed (`expectedPayPaise`); another price answers `PRICE_CHANGED` with the new one, so the customer never pays a price they were not shown (P1).

## 5. Money (P2–P5)

**Intent.** `POST /payment-intents` takes, per share, `contributionPaise`: the hold is the share's full amount, the aggregator order is for the sum of shares less contributions. Payments refuses a contribution as large as its share; Commerce keeps the customer's part of each seller order at ₹1 or more (P6). The customer's payment summary counts only their own part as held.

**Capture (F1, extended).** Dr `funds_at_pa` (captured) · Dr `promotion_expense` (Σ contributions) · Cr `customer_holds[c]` per hold at its full amount. A capture that differs from the customer's part is the existing `AMOUNT_MISMATCH` break.

**Release (F2/F3).** Unchanged: the breakdown sums to what the hold still holds (P3). The payout for a hold with a contribution is a **transfer from {Brand}'s balance** at the PA (`createDirectTransfer`), since the customer's payment alone may not cover every seller of the checkout; Finance keeps the balance funded (a manual `adjustment` entry: Dr `funds_at_pa` · Cr `platform_bank`). Before creating one, Payments reads every transfer made since the payout was, a page at a time, for the payout's own (R1-52: never paid twice), and sends the attempt key as the idempotency key; when it cannot read them all it creates nothing and the payout waits for its retry or Finance. Reconciliation treats it as any transfer.

**Refund (F6, extended).** `POST /holds/:id/refund` takes `contributionPaise` beside `amount`: the amount goes to source as today; the contribution goes back: Dr `customer_holds[c]` · Cr `promotion_expense`. Payments refuses a refund to source above what the customer paid into the hold, or a contribution return above what is left of it.

**Commerce's refunds.** A cancellation returns what is left of the order's contribution and refunds the rest to source. A return or accepted claim refunds each returned line's gross less its share to source and returns the share: the line's whole `discountPaise` for the whole line, else in proportion to the quantity, rounded down, the customer keeping at least a paisa; freight (refunded when nothing is kept) carries no discount. A claim's refund is made by Finance from the hold's page, entering the claim's `contributionPaise` beside the amount; Commerce marks the claim refunded only when both match what Ops accepted (else it audits the mismatch and waits). When the refund reaches the customer, Payments' `payments.hold.refunded.v1` carries the contribution returned (`contributionPaise`); Commerce adds it to the order's `contribution_returned_paise` (never past its contribution) and gives each promotion back its own part, from the refunded lines' `promotionShares` (in promotion order, as reservations lock them); only lines from before shares were kept fall back to the promotions' amounts in the order. Each redemption's `returned_paise` grows and its promotion's `spent_paise` falls. The consumer's inbox applies each event once.

## 6. API

| Route | Auth | |
|---|---|---|
| `GET /admin/pricing/promotions` | `pricing:read` | Promotions with budget, reserved, spent and uses; `?owned=true` lists reward coupons instead |
| `POST /admin/pricing/promotions` | `promotions:manage` | A draft; audited |
| `PUT /admin/pricing/promotions/{id}` | `promotions:manage` | Draft fields freely; running ones per P7 (`PROMOTION_FROZEN`); `version` (`STALE`) |
| `POST /admin/pricing/promotions/{id}/status` | `promotions:manage` | activate, pause, resume, end |
| `GET /v1/cart` | customer | Gains `promotions` (applied, with amounts), per line `promotionPaise`, `discountPaise`, `payPaise`, and `coupon` with its refusal if any |
| `PUT /v1/cart/coupon` · `DELETE /v1/cart/coupon` | customer | The coupon for the customer's cart |
| `GET /v1/checkouts/{id}` | customer | Totals gain `discountPaise` and `payPaise`, and `promotions`; each order's money `promotionPaise`; returns and claims `contributionPaise` |

New permission `promotions:manage` (admin; marketing staff later). Ops' screen lists promotions with spend and uses, and creates, edits and moves them; the storefront's cart has a coupon box and shows each discount; the checkout and order pages show what was paid and what {Brand} paid.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Two checkouts take the last of a budget | The row lock serialises them; the second answers `PROMOTION_EXHAUSTED` with the price without it |
| A promotion ends or runs out between cart and checkout | The checkout re-evaluates: it is left out; with `expectedPayPaise` the checkout answers `PRICE_CHANGED` with the new price, else the payment is for the price without it |
| A code is reused after its coupon ended | The running coupon of that code applies; the ended one is never chosen over it |
| A checkout fails after reserving (stock, Payments down) | Its reservations are released at once; the sweep releases any left |
| A checkout lapses | Its redemptions are released; budget and uses come back |
| Payments down when the refund with a contribution is asked | The existing refund sweeps retry with the same keys (the contribution is part of the request) |
| {Brand}'s balance at the PA cannot cover a direct transfer | The payout fails as any payout does (retried, then Finance's queue); the seller's money stays owed in `vendor_payable` |

## 8. Tests

Property tests: for random carts and promotions, customer pays + contributions = total; each order's contribution equals the sum of its lines' shares; the customer pays ≥ ₹1 per order; refunds of any subset of lines return exactly their shares; the release breakdown with and without a promotion is identical. Integration: budget under 20 concurrent checkouts; per-customer limit; coupon refusals; lapse releases; a promoted order paid, delivered, one line returned, the other seller released, reconciliation clean, `promotion_expense` equal to the contributions less returns. Payments: capture postings, refund with contribution, direct transfers, chart v2. Playwright: Ops creates and activates a coupon; a customer applies it in the cart and pays the discounted price.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | GST treatment of a {Brand}-funded discount | The seller's invoice at the full price; {Brand} pays part of the consideration on the customer's behalf (a CA confirms, R2-71) |
| Q2 | Who manages promotions | Admins (`promotions:manage`); a marketing role later |
| Q3 | Bank offers | With EMI and pay-later (R2-18): they are the PA's Offers product. **Built in R2-18** (`financing.md`): bank offers are issuer-funded at the aggregator; **no-cost EMI is a promotion of kind `no_cost_emi`** whose benefit is the chosen plan's interest subvention, posted through this contribution leg |
