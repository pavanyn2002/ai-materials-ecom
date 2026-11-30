# A deposit now and the balance later

PRODUCT_PLAN.md, task TD-16 (2026-11-18). Builds on [payments-ledger.md](payments-ledger.md) (holds,
intents, refunds), [marketplace-orders.md](marketplace-orders.md) §6 (a checkout's split intent: one
hold per seller order), [payment-visibility.md](payment-visibility.md) (TD-12: the buyer's and the
supplier's views, the check), [material-bank-transfer.md](material-bank-transfer.md) (TD-13) and
[invoice-matching.md](invoice-matching.md) (TD-15). Acceptance criteria:
[procurement-roadmap.md](procurement-roadmap.md), TD-16. The model is the owner's
(2026-11-11, `PRODUCT_PLAN.md` "Conditional rows decided"): **(c) a deposit now and the
balance later, allocated per supplier order**; not (b), several payment methods for one payment.

## 1. Purpose and boundary

A contractor ordering ₹1.8 lakh of steel from one supplier and ₹40,000 of fittings from another
wants to commit the order with part of the money and pay the rest when the goods are ready to
leave. Before TD-16 a checkout was paid whole or not at all, and a transfer short of the amount was
returned.

TD-16 lets a buyer **pay a deposit at checkout** on each supplier order large enough for it, and
**the balance of each supplier order later, on its own** (so each supplier's order is paid
separately: model (a) comes with it). The deposit and the balance are two payments into **one hold
per supplier order** at Payments: the balance *tops up* the hold the deposit opened. Everything
that reads or moves an order's money afterwards (the goods invoice, receiving's and a return's
dispute, the release with its breakdown, the payout, TD-12's views and check) keeps working on
that one hold.

**Already there, reused (not rebuilt):** the split intent and its hold per seller order; {Brand}'s
promotion contribution into a hold; the aggregator's checkout order, its capture webhook, the
late and duplicate payment refunds with their Finance breaks (payments-ledger.md §10); intent
expiry and cancel (`PAYMENT_PROCESSING`, `INTENT_PAID`); refunds to source with their keys, events
and failure handling; the order's lock; TD-09's exceptions workspace; TD-12's buyer and supplier
views; the settings register with `party:<org>` scopes.

It does **not**: add up several transfers or tenders for one payment (model (b): a short bank
transfer is still returned, §8); take the balance by bank transfer (§8); charge interest, a fee or
a penalty on a late balance, or keep any of a deposit when an order is cancelled (§8); give credit
(TD-17: a balance is owed before the goods leave or within days of delivery, by the buyer, to the
hold, never to the supplier); collect approved extras or release part of a hold early (§8, with
why); send reminders.

| # | Invariant |
|---|---|
| P-I1 | One hold per supplier order, before and after the balance: its amount is what has been captured for the order (plus {Brand}'s contribution), never what is still owed |
| P-I2 | A balance is paid at most once: one open balance payment per order at a time, and a payment that arrives for a balance already paid, given up or expired is returned in full by Payments |
| P-I3 | Nothing is released to a supplier, and nothing leaves its hands under "before dispatch", while the order's balance is owed |
| P-I4 | A refund never returns more to a payment than that payment brought, and never more in all than the hold holds; one cause's refund has one effect in Commerce however many payments it goes back to |
| P-I5 | The buyer sees paid, allocated, unapplied, refundable and outstanding as separate figures, each worked out from Payments' hold and Commerce's order, never typed |

## 2. Decisions

| # | Decision |
|---|---|
| D1 | **Who and when** (`commerce.checkout.deposit.*`, §5). The switch is off as shipped. `buyers`: `businesses` (default: a checkout bought for a verified business) or `everyone`. A checkout asks with `deposit: {}` (or `deposit: { percentBps }` between the floor and ceiling); the default percentage otherwise. Refused before anything is priced or held: `DEPOSIT_UNAVAILABLE` (422: switched off, or not for this buyer), `DEPOSIT_PERCENT` (422, with the floor and ceiling), `DEPOSIT_EMI` (not with a no-cost EMI plan: its subvention is for the whole price), `DEPOSIT_TRADE_CREDIT` (one way to pay), `DEPOSIT_BANK_TRANSFER` (§8) and `DEPOSIT_NOTHING` (422: no supplier order reaches the minimum). `GET /v1/cart/deposit` says whether to offer it and on what terms |
| D2 | **Allocation per supplier order.** Each seller order whose price to the buyer (goods, freight and their GST less {Brand}'s promotion) is at least `min_order_paise` takes a deposit of the percentage of that price, rounded up to a whole rupee, and owes the rest as its balance; an order below the minimum, a sample order and every installation is paid whole at checkout, and so, under `before_dispatch`, is an order a carrier collects (its pickup is booked when the supplier accepts, so its dispatch cannot wait for a payment: the supplier's own delivery and a buyer's pickup can). The checkout's one payment is the sum; its intent's share for an order is the deposit plus {Brand}'s whole contribution to that order (so the promotion is in the hold from the start and a cancelled order returns it to {Brand} as before). The terms are frozen on the order (`commerce_order_balances`): the percentage, the deposit, the balance, when it falls due and how long the buyer has |
| D3 | **When the balance falls due** (`balance_due`, per buying business). `before_dispatch` (default): owed from the moment the deposit is paid, by `balance_days` (7) after it; the supplier may accept and prepare the order but nothing is dispatched, handed over or booked with a carrier until it is paid (409 `BALANCE_DUE`, P-I3), and the order is not shown to Ops as `late` meanwhile. `on_delivery`: owed from delivery, by `delivery_balance_days` (3) after it; the goods travel on the deposit, and the supplier's money (the deposit too) is not released until the balance is paid |
| D4 | **Paying the balance: a top-up of the order's hold.** `POST /v1/checkouts/:id/orders/:orderId/balance/pay` (the checkout's customer) asks Payments for a **top-up intent** on the order's hold for exactly the balance owed (`POST /v1/holds/:holdId/top-ups`, key `balance-<attempt>` scoped to the order), and answers the aggregator's checkout as a first payment does. Payments adds a captured top-up to the hold's amount and tells Commerce (`payments.hold.topped_up.v1`); Commerce then marks the balance paid, under the order's lock, once (P-I2). The order goes on as a fully paid one |
| D5 | **No overfunding by concurrent payments** (P-I2). Payments opens at most one top-up per hold at a time, under the hold's lock (`TOP_UP_OPEN` 409 for another key while one is open: unpaid and not yet expired or given up **at Payments**, whatever its time, so its time passing alone never leaves two live payments of one balance), and keeps the hold's amount at the time (`top_up_base_paise`): a top-up captured when the hold is no longer `held`, when its intent has expired or was given up, or when the hold's amount has moved since (another top-up landed) funds nothing and is returned in full with a `LATE_PAYMENT` or `DUPLICATE_PAYMENT` break, as a second card payment is today. Commerce asks again only after the earlier attempt expired at Payments, or, once its time has passed, after giving it up there itself (`cancelIntent`; `PAYMENT_PROCESSING` and `INTENT_PAID` refuse and the buyer waits, 409 `BALANCE_PROCESSING`), under a new key. An attempt opened at Payments whose answer Commerce lost is replayed by its key while it can still be paid, and given up the same way once it cannot. A captured amount other than the intent's is applied as captured with an `AMOUNT_MISMATCH` break, as for a first payment, and Commerce marks the balance paid only when the hold then holds the order's whole price; after a capture that left it short, the next balance payment is for what is still missing |
| D6 | **An interrupted second payment.** A balance payment begun and never finished simply expires at Payments (the time to pay is `balance_pay_minutes`, 30); the order stays as it was, part-paid, and the buyer pays again. A capture whose event Commerce never hears is found by the sweep: for a balance still owed with an intent, it reads the hold and marks the balance paid when the hold holds the whole price (audited `commerce.balance.recovered`). TD-12's check gains `balance_unapplied`: Payments holds more or less than Commerce's order and balance say, seen past the grace |
| D7 | **Overdue.** A balance still owed after its day opens Ops' exception `balance_overdue` (TD-09's workspace, first step `call_buyer`, one open per order), closed when the balance is paid or the order ends. Nothing is cancelled or kept automatically: Ops cancel the order through its existing cancellation when the buyer does not pay (§8, for the owner) |
| D8 | **Cancellation.** An order cancelled, declined, lapsed or refunded whole while its balance is owed returns what its hold holds (the deposit to its source, {Brand}'s contribution to {Brand}) by the paths that exist; an open balance payment is given up at Payments before the hold is read for that refund (one just paid goes back with it; one being processed makes the refund wait for its sweep), so none lands in between and stays in the hold; the balance is then `cancelled` (by the sweep, which gives the payment up again, best effort) and never asked for. After the balance is paid a cancellation returns the whole hold, routed as D9 |
| D9 | **Refund routing** (P-I4), in Payments, for a hold with a captured top-up: a refund goes back to **the latest payment that still has room, the balance before the deposit**; one that fits no single payment is split in two refund rows, each to its own payment under its own ledger entries and aggregator refund (so Finance's settlement reconciliation matches line by line), joined as one request (`request_id`). Commerce hears of the request once: `payments.hold.refunded.v1` is published when every row of the request has completed, with the request's id (the refund Commerce was answered with) and its whole amount. A row of a split request that fails does **not** publish `payments.refund.failed.v1` (Commerce would ask the whole amount again and the part already returned would go twice): its part goes back into the hold, a `REFUND_PART_FAILED` break is opened for Finance, the request stays unsettled, which TD-12's check shows Ops as `refund_overdue`, and the hold is not released while that break is open (409 `REFUND_IN_PROGRESS`: the part is owed to the customer, not the supplier). A request whose every part failed returned nothing, so then the one `payments.refund.failed.v1` is published, an earlier part's break is closed as explained, and Commerce asks again as for any failed refund. Wherever a caller reads a hold's refunds, a split request reads as one refund (its first row's id, the total, `completed` only when every part is, `failed` only when every part is, else `instructed`), so TD-12's check never takes a part's failure for the request's. {Brand}'s own refund of a payment (a sample's fee) is never split: it goes to the payment with the most room. A hold never topped up refunds exactly as before |
| D9a | **The payout of a topped-up hold comes from {Brand}'s balance at the aggregator**, as a promoted hold's already does: a transfer out of the first payment cannot carry what the second brought. The ledger is unchanged; Finance keeps that balance funded (§8) |
| D10 | **Part refunds while a balance is owed.** Only possible under `on_delivery` (nothing has left the supplier otherwise). A claim is opened, and a return's or a shortfall's refund asked, only once the balance is paid (409 `BALANCE_DUE`; a return may be requested and its goods taken back meanwhile: the supplier's or the carrier's "received" is recorded and answers as usual, the refund waits in `received`, and the returns sweep asks it again): the balance is owed for the order as placed, sits in the hold where the buyer is protected, and what is short or returned is refunded from it (D9). Receiving's dispute and a return's are taken as before |
| D11 | **What each party sees** (P-I5). The buyer's payment view (TD-12 Y1) gains `allocatedPaise` (held for this order now: paid and applied, less refunds), `unappliedPaise` (received and not applied: payments Payments is returning or returned as short, excess, late or duplicate; pending ones), `refundablePaise` (what could still go back to the buyer's sources: the hold's remainder less {Brand}'s contribution; nothing once released) and `balance` (deposit, balance, due rule, due day, state, whether it may be paid now); `outstandingPaise` is the balance owed. Its state stays `confirmed` once the deposit is paid; the balance has its own state (`due`, `overdue`, `paid`, `cancelled`). The supplier's payout view gains `balance` (owed, by when, paid) with no payment detail, and says the money waits for it. Ops' "Money" shows both and Payments' payments of the hold |
| D12 | **Invoice.** The supplier's goods invoice is issued as before (when the order is first dispatched or its e-way bill is made), for the whole order: under `before_dispatch` that is after the balance; under `on_delivery` before it. No receipt voucher is issued for the deposit: an advance for **goods** is not taxed on receipt (Notification 66/2017-Central Tax), **for a CA to confirm** (§8). TD-15's match is unchanged: it compares the invoice with the order and receipts, not with what is paid |

## 3. Data

**core-api, migration `0192_partial_payments`** (chained on `0191`; the lane rechains at the batch):

- `commerce_order_balances`: `order_id` (PK, FK `materials_orders`), `checkout_id`, `percent_bps`,
  `deposit_paise`, `balance_paise` (both what the buyer pays, > 0), `due_rule` (`before_dispatch`,
  `on_delivery`), `pay_days` (the rule's days as frozen), `status` (`due`, `paid`, `cancelled`),
  `intent_id` and `intent_expires_at` (the open or last balance payment), `attempt`, `paid_at`,
  `cancelled_at`, `overdue_at` (when Ops' exception was opened), `swept_at`, `version`,
  `created_at`, `updated_at`. Indexed by `status, swept_at`. No personal data: ids, amounts, times.
- `commerce_order_exceptions`: kind `balance_overdue` (with every kind of 0191).

**Payments, migration `0037_hold_top_ups`** (chained on `0036`): needed, because the second
payment must land in the hold the first one opened and a refund must know which payment to go
back to.

- `payment_intents`: `top_up_hold_id` (null for every intent that opens holds), `top_up_base_paise`
  (the hold's amount when the top-up was opened). Index on `top_up_hold_id`.
- `refunds`: `request_id` (null, or the first row's id on every row of a split request, itself
  included). Index on `request_id`.
- Reconciliation break kind `REFUND_PART_FAILED`.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/checkouts` | the customer | `deposit: { percentBps? }` (D1, D2). The answer's `payPaise` is what is paid now; `orders[].balance` what each order still owes |
| `GET /v1/cart/deposit` | the customer | `status` (`off`, `ready`), `percentBps`, `minPercentBps`, `maxPercentBps`, `minOrderPaise`, `balanceDue`, `balanceDays` (for the cart's business, else the default) |
| `POST /v1/checkouts/:id/orders/:orderId/balance/pay` | the checkout's customer | D4, D5. Answers `{ payment, balancePaise, expiresAt }`. 409 `BALANCE_NOT_DUE` (none, paid or cancelled; `on_delivery` before delivery may pay early), `BALANCE_PROCESSING` (a payment is being confirmed), 503 `PAYMENTS_UNAVAILABLE` |
| `GET /v1/checkouts/:id/orders/:orderId/payment` | the checkout's customer | TD-12's view with D11's figures and `balance` |
| `GET /v1/orgs/:orgId/seller-orders/:id/payout` | `org:money:read` | gains `balance` (D11) |
| `GET /admin/seller-orders/:id/payments` | `commerce:read` | both, and the hold's payments |
| Payments `POST /v1/holds/:holdId/top-ups` | `payments:intent:create` (core-api's service token) | `{ amountPaise, expiresAt? }`, `Idempotency-Key`. `{ intent, hold }`. 409 `HOLD_INVALID_TRANSITION` (not `held`), `TOP_UP_OPEN`; 422 `TOP_UP_PURPOSE` (an order's hold in the aggregator's custody only) |
| Payments `GET /v1/holds/:id` | as before | gains `payments`: the first payment and each captured top-up with its amount, time and what was refunded to it |

Events: `payments.hold.topped_up.v1` `{ holdId, purpose, purposeRef, intentId, amountPaise, heldPaise }`;
`payments.hold.refunded.v1` unchanged in shape (for a split request: the request's id and total).

Audited: `commerce.checkout.placed` with `deposit` (the percentage and each order's deposit),
`commerce.balance.payment_opened`, `.paid`, `.recovered`, `.short`, `.cancelled`, `.overdue` (ids
and amounts); Payments `payment_intent.created` with `topUpHoldId`, `hold.topped_up`,
`refund.requested` with its `parts` when split, `refund.part_failed`.

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.checkout.deposit.enabled` | off | default, `party:<buyer org>` | D1; the feature's switch |
| `commerce.checkout.deposit.buyers` | `businesses` | default | D1 (`businesses`, `everyone`) |
| `commerce.checkout.deposit.percent_bps` | 2000 (20%) | default, `party:<buyer org>` | D2 |
| `commerce.checkout.deposit.min_percent_bps` | 1000 | default, `party:<buyer org>` | the floor (D1) |
| `commerce.checkout.deposit.max_percent_bps` | 5000 | default, `party:<buyer org>` | the ceiling (D1) |
| `commerce.checkout.deposit.min_order_paise` | ₹25,000 | default, `party:<buyer org>` | D2, per supplier order |
| `commerce.checkout.deposit.balance_due` | `before_dispatch` | default, `party:<buyer org>` | D3 |
| `commerce.checkout.deposit.balance_days` | 7 | default, `party:<buyer org>` | D3, 1 to 90 |
| `commerce.checkout.deposit.delivery_balance_days` | 3 | default, `party:<buyer org>` | D3, 1 to 30 |
| `commerce.checkout.deposit.balance_pay_minutes` | 30 | default | D6, 5 to 1,440 |

TD-12's `mismatch_grace_minutes` applies to `balance_unapplied`; its `release_overdue` is not
found while a balance is owed (the release waits by design, and Ops have `balance_overdue`).

## 6. Screens

- **Web checkout** (en, hi, kn; Hindi and Kannada machine drafts for review): "Pay a deposit now,
  the rest later" when offered, with the percentage, what is paid now and what each supplier's
  order will owe and by when.
- **Web order page**: TD-12's payment panel shows paid, held for the order, being returned,
  refundable and still to pay, the balance's day and "Pay the balance" (the aggregator's checkout,
  as for a first payment), or that it is overdue.
- **Seller Hub** (English): on an order, "Deposit paid; the balance of … is due by …" and why
  dispatch waits (or, on delivery, why the payout waits). A refused dispatch says the same.
- **Ops** "Money": the balance (owed, due, paid, attempt), the hold's payments, and
  `balance_unapplied` among the check's findings; `balance_overdue` named in the exception lists.

## 7. Tests

- Payments `test/hold-top-ups.test.ts`: a top-up opened on a held hold and replayed by key; a
  second key refused while one is open, past its time too, until it expires; its capture adds to the hold, publishes the event and
  balances the ledger; a capture after expiry, after a cancel, on a hold refunded meanwhile, and a
  second capture are each returned in full with their break and add nothing; a refund that fits
  the balance payment goes to it; one that fits only the deposit goes there; one larger than
  either is split, published once when both complete, with the request's id and total; a failed
  part publishes nothing, returns its part to the hold and opens `REFUND_PART_FAILED`; a hold never
  topped up refunds as before; the release of a topped-up hold pays out the whole.
- core-api `test/deposit-rules.test.ts` (pure): eligibility, the percentage and its bounds, the
  deposit per order with its rounding, orders below the minimum paid whole, due days for each
  rule, what may be paid now, the buyer's five figures.
- core-api `test/partial-payments.test.ts` (integration, the harness's Payments fake): each
  refusal with nothing held; a two-supplier checkout with one order on deposit and one paid whole;
  the supplier cannot dispatch before the balance; the balance paid once, a replay and a second
  event changing nothing; an interrupted payment given up at Payments and paid again under a new attempt, none
  opened beside one being processed; an attempt whose answer was lost replayed, or passed over
  once lapsed; the sweep
  recovering a lost event; overdue opening one exception and closing on payment; cancellation
  before the balance returning the deposit and cancelling the balance; `on_delivery`: no release
  and no return refund until the balance is paid, then both; a return after part-payment refunded
  through the split; another customer's 404; the views' figures; `balance_unapplied`.
- Web `test/deposit.test.ts`, Seller `test/payout.test.ts`, Ops `test/order-payments.test.ts`: the
  words for each state in each language (web), the offer shown only when ready.

## 8. Left, and for the owner

- **Collecting approved extras (payment-visibility.md Y1, supplier-fulfilment.md §10.2): not
  built.** A top-up can now bring more money into an order's hold, which is what collecting an
  extra will use. What is missing is not the payment: an extra (unloading by crane, a second
  attempt) is a further supply with its own SAC and GST, so it needs a line on a supplementary
  invoice or a debit note and a place in the release breakdown (C6 releases exactly what the
  order's lines come to, so an extra's money in the hold would stop the release). That is a CA's
  call on the document and a change to the order's priced lines; extras stay shown as outstanding.
- **Releasing the undisputed part of a hold early (payment-visibility.md §8, goods-receiving.md):
  not built.** The model keeps one hold per order, and Payments releases a hold whole with one
  statutory breakdown (commission, TDS under 194-O, TCS). Paying a supplier for the accepted part
  needs a release in parts at Payments, each with its own breakdown, invoice and payout, and a
  CA's view of TDS and TCS on part releases. The deposit is not such a part: it is a share of the
  whole order's price, not the price of accepted goods.
- **A short or part-paid bank transfer (material-bank-transfer.md §8): still returned.** Credits
  are not added up: a hold rests on payments Payments can name and refund one by one (T-I3), and
  two transfers that together reach an amount were model (b), not chosen. A buyer who wants to pay
  in two parts takes the deposit. **A deposit checkout by bank transfer, and a balance by bank
  transfer, are not built** (`DEPOSIT_BANK_TRANSFER`): TD-13's verified instructions check the
  account against the checkout's whole price, and a balance needs its own verified account page;
  both are small once wanted, the top-up itself does not care how it is paid.
- **Payouts of orders paid in two parts leave {Brand}'s balance at the aggregator (D9a).** For
  Finance and the owner: that balance must cover them, as it does promoted orders' payouts today;
  the alternative (a transfer out of each payment) needs the aggregator's route per payment.
- **A deposit on an order a carrier collects, before dispatch** (D2): not offered, because the
  pickup is booked at acceptance. Booking the carrier only once the balance is paid is the change
  it needs.
- **Under `on_delivery` a claim is opened only once the balance is paid** (D10), within the
  claim window as it stands; the owner may want the window to count from the balance instead.
- **For TD-17 (supplier-funded credit):** a balance is the piece it can sit on: an amount an order
  owes, with a due rule and a day, paid by a top-up into the order's hold. Credit terms (a due day
  after delivery set by the supplier, limits, reminders) are not here.
- **Not built:** keeping part of a deposit when the buyer walks away, or cancelling an overdue
  order automatically (D7: Ops decide); reminders before a balance's day; a business's own policy
  for who may pay a balance (the checkout's placer pays it); a seller's say in the due rule
  (`on_delivery` is the buying business's setting though it is the supplier's goods that travel);
  refunding a split request's failed part again from Ops (Finance's break); an e2e test.
- **For the owner:** every default in §5 (20% between 10% and 50%; ₹25,000 per supplier order;
  businesses only; before dispatch; 7 days, or 3 after delivery); whether an overdue balance
  should cancel the order by itself and whether any of the deposit is then the supplier's; whether
  `on_delivery` should be offered at all before TD-17's credit rules exist.
- **For a CA:** no receipt voucher or GST on a deposit for goods (D12); a refund split across the
  two payments is one credit note, as today.
