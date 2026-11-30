# Supplier statements, distribution and evidence-based performance

PRODUCT_PLAN.md, task TD-18 (2026-11-18). Builds on [payments-ledger.md](payments-ledger.md) (holds,
refunds, releases with their breakdown, payouts), [payment-visibility.md](payment-visibility.md)
(TD-12: one order's payout view, the check against Payments, what a supplier owes back),
[invoice-matching.md](invoice-matching.md) (TD-15: an order's match and its findings),
[goods-receiving.md](goods-receiving.md) (TD-10: receipts and inspections),
[supplier-fulfilment.md](supplier-fulfilment.md) (TD-09: the promise that is never moved, Ops'
exceptions), [returns.md](returns.md) (TD-11), [handover.md](handover.md) (TD-19: proof of
handover) and [seller-analytics.md](seller-analytics.md) (a period's sales by day, product and
area). Acceptance criteria: [procurement-roadmap.md](procurement-roadmap.md), TD-18
(both rows).

## 1. Purpose and boundary

A supplier could see a month's releases and payouts (`GET /v1/orgs/:orgId/network/statement`,
Payments' breakdowns) and one order's money (TD-12), but not an account: what {Brand} kept for it
when the month began, what the month added and took away, and what is kept now, adding up. Nobody
could say how a supplier performed except by a star rating, and a seller with three branches could
not see which branch sold what.

TD-18 adds three things, each read-only for money:

1. **The supplier's account statement.** A dated, append-only account of every seller order's
   money, each entry naming the record it comes from, so that for any period
   `opening + sales − refunds − fees − deductions − payouts = closing` exactly, per supplier and
   per origin (the pickup address an order left from), with the closing balance explained (held,
   waiting for a payout, unexplained) and what the supplier owes back shown beside it.
2. **Performance from evidence.** Eight figures worked out from records the platform holds
   (orders and their original promise, acceptance, receipts and inspections, returns, claims, Ops'
   exceptions, invoice matches), each with its formula, window, numerator, denominator, sample
   count and exclusions, each traceable to the orders behind it, with "not enough history" said
   plainly; a supplier may ask for a record to be left out (a correction), which Ops decide.
3. **Distribution.** A period's sales by origin (branch), repeat buyers, sellers' own discounts
   and slow stock, whose totals agree with seller analytics' own.

**Already there, reused (not rebuilt):** Payments' hold, refund, release and payout records and
their reads (`holdView`, `releasedWith`: the breakdown a hold was released with and its payouts);
TD-12's per-order views, its check and findings (`commerce_payment_checks`), its recoveries
(`commerce_payout_recoveries`) and Commerce's sweep; the month's releases and payouts with TDS,
TCS and commission (Seller Hub `/payouts`, kept as it is: it is the tax view); a customer's
statement (TF-UI-11) for the shape of a statement route; seller analytics' orders of a period and
its on-time figures (`insights.ts`, `insights-rules.ts`); TD-10's `lineTotals`; the settings
register; `org:money:read` and `org:orders:read`.

**Verified against R3-10, not rebuilt** (supply-chain.md): brand claims verified by Ops and a
brand's authorisation of distributors and dealers by GSTIN and region with the dealer tier
(`network/supply.ts`, `supply-rules.ts`), and a dealer's upstream catalogue at its tier, bought
through the marketplace's own cart and checkout (`commerce/upstream.ts`, `routes-supply.ts`). They stand as built;
TD-18 changes nothing in them. An upstream purchase is an ordinary marketplace order, so it is in
the distributor's account, figures and distribution as any sale is, and in the dealer's own
purchases; restock from it is TD-22.

It does **not**: move money, release, refund or pay out anything; deduct what a supplier owes back
from its payouts (§8); replace Payments' books (the account is Commerce's reading of them, checked
against them); publish any score to buyers or the public (S9); rate service vendors (TP-16's
scorecards stay theirs).

| # | Invariant |
|---|---|
| I1 | The account is append-only: an entry is written once (its key: the order, its kind and the record it comes from) and never changed or removed (a trigger refuses). Posting twice, or on two servers, adds nothing. |
| I2 | For every supplier, origin and period: opening + the period's entries = closing, and closing = held + waiting for a payout + unexplained, to the paisa. |
| I3 | Only final facts are posted: money captured, a refund Payments completed, a release's own breakdown, a payout Payments settled. A refund asked for, a payout sent or failed is not an entry; it stays in the balance. |
| I4 | Every figure of performance names its numerator, denominator and sample, and its orders can be listed; a figure without enough history has no rate. There is no composite score. |
| I5 | The original promise is the measure: a delay reported by the supplier (TD-09 F5) never moves it. |
| I6 | A supplier reads only its own account, evidence and corrections; a buying business reads a supplier's figures over its own orders only, and never the account; no buyer's name, words or contact appear anywhere here. |

## 2. Decisions

| # | Decision |
|---|---|
| S1 | **The account and its signs.** One account per supplier: *what {Brand} keeps for the supplier's marketplace orders*. An entry that adds to it is positive, one that takes from it negative. Kinds: `sale` (+, the order's money captured into its hold: goods, freight and their GST, with {Brand}'s promotion share; dated when Commerce heard it was paid; ref the hold), `refund` (−, a refund of the hold Payments completed, with {Brand}'s share returned; dated when completed; ref the refund), then at the release, dated when released, ref the hold: `freight` (−, {Brand}'s freight and its GST carried in the hold: the buyer paid it to {Brand}, never the supplier's), `commission` (−, with its GST), `tds` (−, s.194-O), `tcs` (−, GST s.52), `withholding` (−, any other head or a labour levy the supplier bears; ref the hold and the head), and `payout` (−, a payout Payments settled; dated when settled; ref the payout). Samples' orders are orders like any other. |
| S2 | **Posting.** Commerce's sweep posts each paid marketplace order from Payments' own records (`holdView`, `releasedWith`) until the order is closed: its hold refunded whole or voided, or released with every payout settled. Open orders are posted again after `repost_minutes`, least recently posted first, `post_batch` a pass; Payments down ends the pass and changes nothing. Each order keeps when it was last posted, when released, and whether it is closed; the statement says how fresh it is (the oldest posting among open orders). The entries of an order are derived by a pure rule from the facts, and only those not there yet are inserted. |
| S3 | **The statement** of an IST month, or of any range of whole IST days up to `range_days_max`: the opening balance (every entry before it), the period's totals by kind, the closing balance, and the period's entries in order (at most `lines_max`, the count beyond said plainly; the totals always cover all of them), each with its order and the record it names. For one origin (`locationId`) or all; and a table by origin with each one's opening, movements and closing, which add up to the supplier's. An order without an origin (a seller's own city-wide delivery) is under "no origin". |
| S4 | **The closing balance explained.** Per order, its balance at the period's end is *held* (not released by then), *waiting for a payout* (released by then, its payout not settled by then: sent, pending or failed) or, for an order closed by then with a balance left, *unexplained*. Unexplained is a break (S5). |
| S5 | **Unresolved breaks**, listed with the statement, each naming its order: `unexplained_balance` (S4: Payments paid out more or less than hold − refunds − fees − deductions), `release_mismatch` (a release whose payouts do not add up to what its breakdown leaves, seen at posting), `refund_total` (S6), and TD-12's own findings still standing on the supplier's orders (`payment_check`, with the finding's code and since when). A break is information for the supplier and Ops; nothing is corrected by the statement. |
| S6 | **Totals across refunds** (payment-visibility.md §8, left for here). Per order, what Commerce counts as refunded for a finished return, claim or cancellation is compared with what Payments completed for the hold, on the same basis: the buyer's money plus {Brand}'s promotion share returned (a return's and a claim's refund lines carry both; a cancelled order refunded whole is the hold). Freight refunded with a return is in the return's amount. They are compared only once nothing is in flight on the order (no return `refunding`, no refund asked and unsettled); a difference is the break `refund_total` with both figures. Comparing per order, not per period, is what keeps a refund asked in one month and settled in the next from being a false break. |
| S7 | **What the supplier owes back** (payment-visibility.md Y8, left for here) is shown with the statement and not deducted: recoveries open at the start, raised, recovered and waived in the period, and open at the end, with the **net position** (closing balance less what is owed back) stated beside the closing balance. Deducting needs a receivable in Payments and a CA's view of the set-off against TDS and TCS already reported (§8); Commerce cannot do it safely alone, since payouts are Payments'. |
| S8 | **Performance figures**, over the supplier's marketplace orders paid in the window (`window_days`, whole IST days ending today), samples left out, for all origins and categories or one of each. (a) `on_time`: of orders with a promised date that were delivered, or whose promise has passed undelivered and uncancelled by the buyer, the share delivered on or before the **original** promised date. (b) `in_full`: of units ordered on orders with a receipt, the share accepted (never above ordered). (c) `accept_response`: the median hours from payment to acceptance, with how many were never accepted in time. (d) `cancellations`: of all orders, the share cancelled by the supplier or for want of its acceptance. (e) `shortages`: of units ordered on orders with a receipt or a closure, the share short or not sent. (f) `quality_rejections`: of units ordered on orders with a receipt, the share damaged or rejected at receipt or inspection, or returned as damaged, defective, wrong or not as described. (g) `dispute_resolution`: the median hours from opening to decision of claims and of Ops' exceptions about the goods (`shortage`, `quality_hold`, `damage`, `handover_disputed`), with how many are still open. (h) `invoice_match`: of orders whose match ran, the share with findings standing. Each is published with its formula, window, numerator, denominator, sample (orders counted) and exclusions with their counts (no promise, promise not yet due, cancelled by the buyer, no receipt, corrected), and its orders can be listed with the facts used. Below `min_sample` orders: "not enough history", the counts shown, no rate. |
| S9 | **Who sees performance.** The supplier (`org:orders:read`): all of it, with the evidence. Ops (`commerce:read`): the same. A buying business (`org:purchases:read`), when `buyer_sees_own` is on for it: the same figures over **its own orders** with that supplier only: its own evidence, never another buyer's. The public and other buyers: nothing; no composite score exists to show. |
| S10 | **Corrections.** A supplier's owner or manager (`org:orders:manage`) may ask that one order be left out of one figure, with a reason (the carrier was late on a platform delivery; the site was closed). One standing request per order and figure; at most `corrections_open_max` open per supplier (0: none may be asked). While open the order still counts and is marked disputed; Ops (`commerce:manage`) accept (the order is excluded and counted under "corrected") or reject, once, with a note. Audited. The records themselves (a receipt, a promise) are never edited. |
| S11 | **Distribution** of a period (seller analytics' period, A6): by origin (orders, units, sales, cancelled, refunded, returns: seller analytics' own roll-up, keyed by origin, so the origins add up to its totals); buyers and repeat buyers (distinct buyers of the period's orders, and those of them with an earlier paid order from the supplier at any time: counts only); the supplier's own promotion discounts given (before GST, from the frozen lines), how many lines sold at a trade tier's discount, and {Brand}-funded promotions beside them (not the supplier's cost); and slow stock (offers tracked with stock on hand and no unit sold in `slow_stock_days`: units and their value at the offer's price). Slow stock is as of today, whatever the period. Reporting users: the supplier's owners (`org:money:read`), since every part of it is money or stock value; members keep seller analytics' counts. |

## 3. Data (`core_api`, migration `0194_supplier_statements`)

- `commerce_supplier_account_entries` (`sae_`): `seller_org_id`, `order_id` (FK
  `materials_orders`), `location_id` (the origin; null without one), `kind`, `amount_paise`
  (signed, never 0), `occurred_at`, `ref` (the record: a hold, refund or payout id, or
  `<hold>:<head>`), `posted_at`. Unique `(order_id, kind, ref)`. Indexed by supplier and time. A
  trigger refuses UPDATE and DELETE (I1). No personal data.
- `commerce_supplier_account_orders`: `order_id` (PK, FK), `seller_org_id`, `location_id`,
  `released_at`, `closed_at`, `mismatch_paise` (a release's payouts against its breakdown, S5),
  `commerce_refunded_paise` and `payments_refunded_paise` (S6; null while something is in
  flight), `posted_at`, `version`. Indexed by supplier, and by `posted_at` for open ones. No
  personal data.
- `commerce_performance_corrections` (`pfc_`): `seller_org_id`, `order_id` (FK), `metric`,
  `reason` (the supplier's words about the order), `status` (`open`, `accepted`, `rejected`),
  `requested_by`, `requested_at`, `decided_by`, `decided_at`, `decision_note`, `version`,
  `updated_at`. Unique `(order_id, metric)` while not rejected. `requested_by` and `decided_by`
  are user ids kept with the supplier's record (as TD-12's recoveries); the reason is the
  supplier's own business words, not a buyer's.

Erasure: none of the three holds a buyer's data; a person's erasure changes nothing here (the
orders they point at are handled by Commerce's own erasure).

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/supplier-account/statement` | `org:money:read` | S3 to S7. `?month=YYYY-MM` or `?from=&to=` (IST days), `?locationId=`. 409 `STATEMENTS_OFF` |
| `GET /v1/orgs/:orgId/supplier-performance` | `org:orders:read` | S8. `?locationId=&categoryId=`. 409 `PERFORMANCE_OFF` |
| `GET /v1/orgs/:orgId/supplier-performance/:metric/evidence` | `org:orders:read` | The figure's orders with the facts used, newest first, paged |
| `GET /v1/orgs/:orgId/supplier-performance/corrections` | `org:orders:read` | S10 |
| `POST /v1/orgs/:orgId/supplier-performance/corrections` | `org:orders:manage` | `{orderId, metric, reason}`. 404 another's order; 409 `CORRECTION_EXISTS`, `CORRECTIONS_FULL`; 422 `NOT_IN_WINDOW` |
| `GET /v1/orgs/:orgId/suppliers/:sellerOrgId/performance` | `org:purchases:read` | S9: the business's own orders only. 404 when off or no order |
| `GET /v1/orgs/:orgId/insights/distribution` | `org:money:read` | S11. `?from=&to=` (seller analytics' period). 409 `DISTRIBUTION_OFF` |
| `GET /admin/suppliers/:orgId/account/statement` | `commerce:read` | As the supplier's. All four Ops routes: 403 `SUPPLIER_ACCOUNT_SCOPED` for staff scoped to cities (§8) |
| `GET /admin/suppliers/:orgId/performance` | `commerce:read` | As the supplier's, with corrections |
| `GET /admin/performance-corrections` | `commerce:read` | `?status=open` |
| `POST /admin/performance-corrections/:id/decision` | `commerce:manage` | `{decision: accepted or rejected, note}`. 409 `CORRECTION_DECIDED` |

Audited: `commerce.performance_correction.requested`, `.accepted`, `.rejected` (ids and the
metric, never the reason).

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.statements.enabled` | on | default, `party:<supplier>` | The statement's switch (posting goes on either way: it is history) |
| `commerce.statements.post_batch` | 50 | default | S2 |
| `commerce.statements.repost_minutes` | 30 | default | S2 |
| `commerce.statements.lines_max` | 2000 | default | S3 |
| `commerce.statements.range_days_max` | 92 | default | S3 |
| `commerce.performance.enabled` | on | default, `party:<supplier>` | The figures' switch |
| `commerce.performance.window_days` | 90 | default, `party:<supplier>` | S8 |
| `commerce.performance.min_sample` | 5 | default | S8: fewer orders is "not enough history" |
| `commerce.performance.buyer_sees_own` | on | default, `party:<buyer>` | S9 |
| `commerce.performance.corrections_open_max` | 20 | default, `party:<supplier>` | S10; 0 turns corrections off |
| `commerce.distribution.enabled` | on | default, `party:<supplier>` | S11's switch |
| `commerce.distribution.slow_stock_days` | 60 | default, `party:<supplier>` | S11 |

## 6. Screens

- **Seller Hub** (English): `/statement` (owners): the month, opening, each kind's total,
  closing, how the closing is made up, what is owed back and the net position, breaks, the table
  by pickup address, the entries, and a CSV; `/performance`: each figure with its formula, counts,
  exclusions and "not enough history", one figure's orders with the facts used, and a
  correction's form and list; `/insights/branches` (owners, linked from Insights): by pickup
  address, repeat buyers, discounts and slow stock.
- **Ops**: `/marketplace/suppliers/[orgId]` (linked from a seller's network record): this month's
  account with its breaks, and the figures with their counts; `/marketplace/corrections` (linked
  from the marketplace page): corrections by state with the decision's form.
- **Web** (English, Hindi, Kannada; Hindi and Kannada machine drafts for review): a business's
  purchase order page links "This supplier with you"
  (`/account/purchases/suppliers/[sellerOrgId]`): the figures over its own orders.

## 7. Tests

- `services/core-api/test/supplier-account-rules.test.ts` (pure): the entries of an order at each
  stage; a second posting adds none; opening + movements = closing for any set of entries and any
  cut (property test); the closing made up of held, waiting and unexplained; a release whose
  payouts do not add up; the refund totals compared only when nothing is in flight; the period.
- `services/core-api/test/supplier-performance-rules.test.ts` (pure): each figure's numerator,
  denominator, sample and exclusions; the original promise kept after a delay; not enough history;
  a correction accepted, open and rejected; medians; the origin and category filters.
- `services/core-api/test/supplier-statements.test.ts` (integration): an order posted as it is
  paid, refunded in part, released and paid out, the statement reconciling at each step and month
  to month; posting twice; the entries immutable; by origin; a recovery shown and not deducted; a
  break listed; the figures with their evidence; a correction asked, limited, decided once; the
  buyer's own-orders view and its switch; distribution adding up to seller analytics; another
  supplier, a member without the money permission, and the switches refused.
- `apps/seller/test/statement.test.ts`, `apps/ops/test/supplier-performance.test.ts`,
  `apps/web/test/supplier-performance.test.ts`: the words for each kind, break and figure, the
  CSV, a decision's form, and each language for the web.

## 8. Left, and for the owner

- **With deposits (TD-16), from batch 14's integration review.** Built: a deposit order's sale is
  posted per payment (the first under the hold's key, each captured balance payment under its
  own), since the hold grows and a posted entry never changes; and an order whose
  `before_dispatch` balance is owed, or was paid after the promised date, is left out of on-time
  with the reason `awaiting_balance`. **Left (MEDIUM):** a refund split over two payments of
  which one part failed. Payments shows it as one refund still `instructed`, so the part that
  reached the buyer is not posted, the order stays open and is read again every
  `repost_minutes`, and no `refund_total` break is raised; Payments' own `REFUND_PART_FAILED`
  break is what Finance sees. It needs the hold view to give a split refund's parts.
- **Deducting what a supplier owes back from its payouts** is still not built, and is stated on
  the statement (S7). It needs Payments to carry a receivable against the seller (as sponsored
  placement's `ads_receivable`) and a CA's view of the set-off against TDS and TCS already
  reported. Until then Ops record `recovered` with a reference or `waived` (TD-12 Y8).
- **Orders on a supplier's credit** (TD-17) put no money here (supplier-credit.md SC1) and the
  sweep skips them; their own book, what each buyer owes the supplier, is a separate section of the
  statement with its own opening and closing (supplier-credit.md §12, built 2026-11-27).
- **Payments is still the book.** The account is Commerce's reading of Payments' records per
  order, complete up to each order's last posting (shown). Orders settled before this migration
  are posted by the same sweep as it reaches them (settled orders have no deadline: the first
  passes after deployment work through history, `post_batch` at a time).
- **A payout reversed after it settled**, or a manual ledger entry by Finance, has no record
  Commerce reads; it would show as an `unexplained_balance` break only if it changes a payout.
- **TDS and TCS certificates and the GST view** stay on Seller Hub's payouts page and GST report
  (Payments' breakdowns); the statement shows their amounts only.
- **Platform delivery's lateness** counts against the supplier's `on_time` unless corrected (S10):
  the platform does not yet record whose fault a late delivery was. A cause on TD-09's `late`
  exception would let it be excluded automatically.
- **Ops' routes are for staff who work in every city.** A supplier's account, figures and
  corrections span every city it sells in and carry no city, so the four `/admin/...` routes
  refuse staff scoped to cities (403 `SUPPLIER_ACCOUNT_SCOPED`, as the automations' run log;
  cities.md C7): otherwise they would read, and decide on, orders their order-level routes answer
  404 for. Showing scoped staff a supplier's figures over their own cities' orders only is not
  built; for the owner to say whether they should have it.
- **Not built:** a PDF of the statement (the CSV and the page are); emailing statements on a
  schedule; performance by brand; a buyer-wide or public summary (deliberately none); restock
  suggestions from slow stock (TD-22); e2e tests.
- **For the owner:** every default in §5; whether a buying business should see a supplier's
  figures over its own orders (S9, default yes); whether a correction's acceptance should need a
  second Ops person (S10, default one with `commerce:manage`); whether platform-delivered orders
  should be left out of `on_time` altogether until fault is recorded; whether the statement
  should also be sent monthly by email.
