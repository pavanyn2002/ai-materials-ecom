# Buyer payment and supplier payout visibility, and reconciliation exceptions

PRODUCT_PLAN.md, task TD-12 (2026-11-17). Builds on [payments-ledger.md](payments-ledger.md) (holds,
refunds, payouts, Finance's reconciliation against the aggregator), [marketplace-orders.md](marketplace-orders.md)
§6 (a checkout's split intent: one hold per seller order), [supplier-fulfilment.md](supplier-fulfilment.md)
(TD-09: Ops' exception workspace), [goods-receiving.md](goods-receiving.md) (TD-10: receiving's
dispute, R10) and [returns.md](returns.md) (TD-11: refund recovery, R7, and §8). Acceptance
criteria: [procurement-roadmap.md](procurement-roadmap.md), TD-12.

## 1. Purpose and boundary

A buyer who paid for tiles and returned two boxes could not tell whether the refund was asked for,
sent, failed or settled; a supplier could see a month's payouts but not where one order's money
stood (held until delivery, disputed by a claim or a site's shortage, due on a day, sent, paid);
and nobody compared Commerce's view of an order with Payments' books: a release Payments made that
Commerce missed, a payout that failed, a refund stuck at the aggregator, or a return refund that
failed before TD-11's recovery existed all stayed silent.

TD-12 adds, per seller order, a **buyer's payment view** and a **supplier's payout view** worked out
from Commerce's order and Payments' hold, refunds and payouts, with timestamps and the order,
invoice, credit note, payment and payout references; and a **reconciliation check** that compares
the two, keeps what it found with its age, opens Ops' exception (TD-09's workspace, new kind
`payment_mismatch`) with an owner and deadlines, records every recheck in the exception's history,
and puts a stuck return refund back into TD-11's recovery once. A refund Payments refused because
the supplier was already paid becomes a **recovery** owed by the supplier, shown to the supplier
and decided by Ops.

**Already there, reused (not rebuilt):** Payments' hold, refund and payout state machines, its
idempotency keys and its de-duplicated provider events (payments-ledger.md I3, §10); its daily
reconciliation against the aggregator's settlement reports with `reconciliation_breaks` for Finance
(`services/payments/src/reconciliation/reconciliation.ts`: missing or extra lines, amounts,
`PAYOUT_WAITING`, the escrow balance); its reads `GET /v1/holds/:id` (refunds and open disputes),
`/v1/holds/:id/release` (payouts) and `/v1/invoices?holdId=`; the seller's monthly statement of
releases and payouts (`GET /v1/orgs/:orgId/network/statement`, Seller Hub `/payouts`); a customer's
statement of holds and refunds (TF-UI-11, `GET /v1/me/statement`); on the buyer's order page each
part's invoices and refunds by cause (marketplace-orders.md §10); on Seller Hub's order its release
estimate, `releaseState` and payouts; Commerce's consumed events
deduplicated by event id; TD-09's exceptions; TD-10's receiving dispute; TD-11's refund attempts,
`refund_failed` exception and `PAID_OUT` marker.

It does **not**: move money by itself (no release, refund, payout or dispute is asked by the check;
the only automatic step hands a stuck return refund back to TD-11, which asks it again under a new
key); reconcile against the aggregator (Payments' daily run stays Finance's); release the accepted
part of an order early (TD-16, §8); recover a supplier's debt from its next payouts automatically
(§8); collect approved extras (TD-16); match invoices to receipts (TD-15); produce period
statements (TD-18).

| # | Invariant |
|---|---|
| I1 | The views are read-only: reading them twice moves nothing. |
| I2 | A refund asked for (`requested`) is never shown as settled; only Payments' completed refund is `settled`. |
| I3 | The buyer sees only their own order's money and documents; never the supplier's commission invoice, payouts or deductions. The supplier sees only its own order's, never the buyer's personal data or words. |
| I4 | The check opens at most one open `payment_mismatch` exception per order, whatever runs it and how often. |
| I5 | One financial effect per event: a duplicate provider event or a repeated check changes no amount twice; a refund failure or success moves a return only when it is its current attempt's refund (by Payments' refund id), so a stuck refund handed back and its late event never start a second refund; a recovery is recorded once per return. |
| I6 | Money held for disputed quantities is never freed by a receipt of other goods: receiving's dispute stands while anything on the order is held or short. |

## 2. Decisions

| # | Decision |
|---|---|
| Y1 | **The buyer's state** per seller order: `initiated` (checkout waiting for payment), `failed` (the time to pay ran out; an attempt that failed while still payable is the checkout's own payment panel's), `confirmed` (paid, nothing refunded), `refund_pending` (any refund asked and not settled: Payments' `awaiting_approval`, `requested`, `instructed`, or a return or credit refunded by Commerce but not yet at Payments: waiting to be asked again after a failure, or `PAID_OUT` with Ops), `refunded` (refunds settled, none pending; partly or whole, by amount). Amounts: what the order costs the buyer (goods, freight and their GST less {Brand}'s promotion), paid, refund pending, refunded and **outstanding** (the whole while unpaid, else nothing), with approved extras not yet collected beside it (`commerce.payments.buyer_sees_extras`). A second payment Payments returned (its excess-payment refund, filed under the hold) is shown apart as a duplicate payment returned, never as the order's refund nor in its state (review 4). {Brand}'s platform refunds (a sample's fee) count as the order's refunds: they return what the buyer paid for it. |
| Y2 | **The supplier's state** per seller order: `held` (paid, not yet delivered and through its window), `disputed` (any open dispute at Payments, or the order in a claim or return), `payable` (delivered, undisputed, released on its day), `payout_pending` (released, a payout not yet settled; a failed or waiting payout says so), `paid` (every payout settled), `none` (cancelled and refunded: nothing to pay). Amounts: goods, refunded to the buyer, still held, payout pending, paid, and **owed back** (open recoveries, Y8). Disputes are shown by their reason (`claim`, `return`, `receiving`, `platform`) with when they began, and receiving's disputed quantities line by line (held, short, damaged, rejected); a buying business may hide the reason (`commerce.payments.supplier_sees_dispute_reason`). |
| Y3 | **Traceable references.** The buyer: the payment reference (the checkout's intent), each refund's id and the return or cancellation it belongs to, the goods invoice, credit notes and the freight invoice. The supplier: the goods invoice, credit notes and its commission invoice, each payout with its bank reference. Each with its time. A document of another party (the buyer's freight invoice to the supplier, the supplier's commission invoice to the buyer) is never listed. |
| Y4 | **The check** compares, per order, Commerce's order, returns, claim and receiving with Payments' hold, refunds and payouts, and finds: `capture_missing` (paid in Commerce, no money held at Payments), `release_missed` (released at Payments, not in Commerce; not for a return refused because the supplier was paid, whose release is known: review 3), `release_overdue` (due for release, undisputed, still held `release_wait_hours` after its day), `payout_failed`, `payout_waiting` (a payout not settled after `payout_wait_hours`), `refund_failed` (Payments failed the refund Commerce still waits for: a return `refunding` whose current attempt's refund, by its id, failed; or an order `refunding` whose latest refund failed), `refund_overdue` (a refund not settled after `refund_wait_days`), `refund_missed` (the return's current attempt's refund settled at Payments, or the hold refunded, while Commerce still shows `refunding`), `dispute_missing` (a claim or return holds the money in Commerce, the hold is held with no dispute; receiving's own dispute is left to its sweep, which owns its intents) and `dispute_stale` (Commerce's own dispute open at Payments with no claim or return live). A return refused because the supplier was paid is not a finding: TD-11's `refund_failed` exception has it, and Y8 records the recovery. Pure rules (`payment-check-rules.ts`), each with the time it began (shown with its age). |
| Y5 | **Findings wait before they count.** Each finding keeps when it began and when a check first saw it (`firstSeen`, carried from check to check while it lasts, dropped when it goes). Only one seen for longer than `mismatch_grace_minutes` opens Ops' exception, counted from `firstSeen`, never from when it began, so a release or refund in flight (an event not yet consumed) never raises one, nor does a trouble that began days before it was first seen without its grace (review 2). The exception's `since` is the earliest `firstSeen`: one cleared and seen afresh later is a new occurrence; one a person closed while it lasted stays closed until it goes and comes back. The exception is `payment_mismatch` (first step `reconcile_payment`), `reported` so the derived board's sweep never clears it; its note names the findings (codes and ids, no person's data). It closes as `cleared` when a check finds nothing. |
| Y6 | **Run by the sweep and by Ops.** Commerce's sweep checks a batch of marketplace orders each pass, least recently checked first (never-checked before others); settled orders (`released`, `refunded`) only within `check_days` of their last change. Ops recheck one order (`POST …/payments/check`): the result is kept, and when an exception is open its history gains a `retried` action with who, when and what was found before and after (the **retry history**); a person's rechecks are limited per hour. Payments down: nothing is changed, the pass ends and the order is checked at the next. A hold Payments refuses to read (not found) is stamped as looked at and waits behind the others. |
| Y7 | **The only automatic step: a stuck return refund.** A return `refunding` whose current attempt's refund Payments failed (TD-11 recovers failures that arrive after migration 0184; earlier ones, or a lost event, stayed `refunding`) is handed to TD-11's own failure handling once its `refund_failed` finding has been seen for the grace (Y5), exactly as its event would have been: back to `received`, its attempt counted, the order's dispute taken again, and TD-11's sweep asks again under the next key (`refund-<n>`), Ops' `refund_failed` after `refund_attempts`. Each attempt's Payments refund id is kept on the return (`refund_id`, since 0186) and TD-11's failure and success handling act only on the current attempt's refund: the hold is read again under the return's lock and the handover names that refund, so a second check, Ops asking again meanwhile, or the handed-back refund's own event arriving late (before or after the next attempt) moves nothing twice (review 1). A return asked before 0186 has no id and is matched by its amount as before, until its next attempt records one. After a handover the check reads Payments and Commerce again before it records what it found (review 5). The handover is audited (`commerce.payment_check.refund_recovered`) and, when the order's `payment_mismatch` exception is open, a `retried` line of its history. Off with `commerce.payments.recover_stuck_refunds`. Nothing else is fixed by the check: a release, a payout retry (Finance's maker-checker, payments-ledger.md §4.3) or a dispute is a person's decision. |
| Y8 | **Supplier recoveries.** When a return's refund is refused because the hold was already paid out (TD-11 `PAID_OUT`), a recovery is recorded once per return (`commerce_payout_recoveries`): the supplier owes the return's refund back. The supplier sees it on the order (owed back); Ops record `recovered` with a reference (a bank transfer, a deduction agreed) or `waived` with a reason, once (409 `RECOVERY_DECIDED`). The buyer's refund stays Ops' case by case (returns.md Q-R1, the default); the check backfills a recovery for a `PAID_OUT` return that has none. |
| Y9 | **Disputed quantities are not released by an unrelated receipt.** Receiving's dispute is decided over the whole order: while any line holds goods or a shortage is open, a receipt of another part, fully accepted, keeps the hold disputed; only the decision that ends the hold or shortage frees it (goods-receiving.md R10). Tested here. Payments still releases a hold whole, so the undisputed part waits with it (§8). |
| Y10 | **Who sees what.** The buyer: the checkout's customer (`/v1/checkouts/:id/orders/:orderId/payment`). The supplier: its owners (`org:money:read`, as Seller Hub's payouts), its own order only. Ops: `commerce:read` (city-scoped staff their cities), recheck `commerce:manage`, recoveries `commerce:claims:resolve`. Another's order is 404. |

## 3. Data (`core_api`, migration `0186_payment_visibility`)

- `commerce_order_exceptions`: kind `payment_mismatch` (with every kind of 0185).
- `commerce_order_exception_actions`: action `retried`.
- `commerce_returns`: `refund_id`, Payments' refund of the return's current attempt (Y7). Null for
  returns asked before 0186.
- `commerce_payment_checks`: `order_id` (PK, FK `materials_orders`), `findings` (JSON array of
  `{code, since, ref}`: a code, when first seen, a Payments or Commerce id), `checked_at`,
  `clean_at` (when it last found nothing; each finding is `{code, since, firstSeen, ref}`), `recovered` (stuck refunds handed back), `version`,
  `updated_at`. Indexed by `checked_at`. No personal data.
- `commerce_payout_recoveries` (`prc_`): `order_id` (FK), `seller_org_id`, `return_id` (unique),
  `amount_paise`, `status` (`open`, `recovered`, `waived`), `reference`, `note` (Ops' words),
  `decided_by`, `decided_at`, `opened_at`, `version`, `updated_at`. Indexed by seller and status.
  No buyer data; Ops' note and reference are kept with the supplier's record.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/checkouts/:id/orders/:orderId/payment` | the checkout's customer | Y1, Y3. 503 `PAYMENTS_UNAVAILABLE` once paid and Payments is down |
| `GET /v1/orgs/:orgId/seller-orders/:id/payout` | `org:money:read` | Y2, Y3, Y8 |
| `GET /admin/seller-orders/:id/payments` | `commerce:read` | Both views, the latest check and its exception, the recoveries |
| `POST /admin/seller-orders/:id/payments/check` | `commerce:manage` | Y6: checks now; the history's `retried`. Rate-limited (`rechecks_per_hour`) |
| `POST /admin/seller-orders/:id/recoveries/:recoveryId/decision` | `commerce:claims:resolve` | Y8: `recovered` with `reference`, or `waived`; `note`. 409 `RECOVERY_DECIDED`; 422 `REFERENCE_REQUIRED` |

Audited: `commerce.payment_check.mismatch` (codes), `commerce.payment_check.refund_recovered`,
`commerce.payment_check.rechecked`, `commerce.payout_recovery.opened`, `.recovered`, `.waived`,
and TD-11's `commerce.return.refund_failed_stale` (a failure of an earlier attempt, ignored), with
ids and amounts, never notes.

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.payments.mismatch_grace_minutes` | 60 | default | Y5 |
| `commerce.payments.release_wait_hours` | 24 | default | Y4 `release_overdue` |
| `commerce.payments.payout_wait_hours` | 48 | default | Y4 `payout_waiting` (Payments raises Finance's `PAYOUT_WAITING` at 24) |
| `commerce.payments.refund_wait_days` | 7 | default | Y4 `refund_overdue` (the aggregator's 5 to 7 working days) |
| `commerce.payments.check_days` | 90 | default | Y6 |
| `commerce.payments.recover_stuck_refunds` | on | default | Y7 |
| `commerce.payments.supplier_sees_dispute_reason` | on | default, `party:<buyer org>` | Y2 |
| `commerce.payments.buyer_sees_extras` | on | default, `party:<buyer org>` | Y1 |
| `commerce.payments.rechecks_per_hour` | 60 | default | Y6, per person |

## 6. Screens

- **Web** (English, Hindi, Kannada; Hindi and Kannada machine drafts for review): on the order page,
  each seller's part has "Payment": its state, what it cost, paid, refund asked, refunded and
  outstanding, each refund with its state (asked, settled, failed and being sent again), the
  payment reference, and the invoice and credit notes.
- **Seller Hub** (English): on an order, owners see "Payment and payout": the state, why the money
  waits (the reason and the disputed quantities), the day it is due, each payout with its bank
  reference, what is owed back, and the documents.
- **Ops**: on a marketplace order, "Money": both views, what the latest check found and since when,
  "Check again", and a recovery's decision form. The exception kind is named in Seller Hub's and
  Ops' lists.

## 7. Tests

- `services/core-api/test/payment-status-rules.test.ts` (pure, both rule files):
  every buyer and supplier state; requested never settled; a partial refund; amounts never
  negative (property test); documents filtered per party; each finding, its grace and its age; a
  finding in flight not counted.
- `services/core-api/test/payment-visibility.test.ts` (integration): a paid checkout's buyer and
  supplier views; a return's refund requested then settled; a supplier's disputed order with its
  reason, hidden by the business's setting; payouts pending, failed, paid; another buyer, seller,
  member without the money permission and city refused; the check opening one exception after the
  grace, run twice, cleared when Payments agrees, rechecked by Ops with its history; a stuck
  refund handed back once and asked again under a new key; a duplicate refund-failed event
  changing nothing; a paid-out return's recovery recorded once, shown to the supplier and decided
  once; a receipt of another part not freeing held goods' money.
- `apps/web/test/payment.test.ts`, `apps/seller/test/payout.test.ts`, `apps/ops/test/order-payments.test.ts`:
  the words for each state and finding, in each language for the web.

## 8. Left, and for the owner

- **A stale dispute after a return refused under the lock (batch 12 review, LOW).** TD-11 disputes
  the hold before a return request's transaction; a refusal under the lock (TD-11's own
  `RETURN_CHANGED`, or TD-26's `SITE_STOCK_IN_USE` when a custodian issues the units in between)
  rolls the request back but leaves that dispute, which `work.release` clears at the release time.
  Meanwhile `dispute_stale` matures and Ops see a `payment_mismatch` that ends itself at the release.
  No money moves. Clearing the dispute on the error path is unsafe (concurrent requests share its
  reference); a later change may count `dispute_stale` on a `delivered` order with no live return
  only after `releaseAt`.
- **Supplier already paid (returns.md Q-R1, open).** Default kept: Ops decide case by case; TD-12
  records what the supplier owes (Y8) and shows it. Deducting it from the supplier's next payouts
  automatically needs Payments to carry a receivable against the seller (as sponsored placement's
  `ads_receivable`, recovered from releases: payments-ledger.md chart v4) and a CA's view of the set-
  off against TDS and TCS already reported: not built (proposed for TD-18 or a follow-up). {Brand}
  refunding the buyer first from its own money is the other option of Q-R1.
- **Releasing the undisputed part early (TD-10's gap).** Payments releases a hold whole; a partial
  release needs the partial-payment model (TD-16) and a breakdown per part. Until then the supplier
  sees which quantities hold the whole order's money (Y2, Y9).
- **Refunds stuck from before 0184 (TD-11's gap).** Addressed by Y7 when Payments reports the
  refund failed. A return `refunding` whose refund Payments still shows as asked is a
  `refund_overdue` finding for Ops, not recovered automatically.
- **Approved extras** are shown as outstanding (Y1) but not collected (TD-16).
- **Totals across refunds** (Commerce's refunded returns, claims and cancellations against
  Payments' completed refunds of the hold) are not compared: promotions' contributions and
  freight make a false break likely; the period statement (TD-18) reconciles totals.
- **Not built:** messages to the buyer or supplier when a state changes; an Ops list of payment
  exceptions beyond TD-09's workspace; Finance's payout retry from the Ops screen (it stays in
  Finance's queue); an e2e test.
- **For the owner:** every default in §5; whether the supplier should see the reason its money
  waits (Y2, default yes); whether approved extras should show as outstanding before they can be
  paid (Y1, default yes); whether recoveries should be Finance's rather than Ops' and a waiver need
  a second person (Y8, default one Ops person with the claims permission).
