# Large payments by bank transfer — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-19 |
| **Plan task** | R2-22 |
| **Inputs** | Plan D35 (a milestone of ₹1 lakh or more may be paid by NEFT, RTGS or IMPS into a virtual account, and its UPI QR, opened for that milestone at the PA; the credit funds the hold automatically; never manual UTR uploads); `payments-ledger.md` §4.2 (intents), §5 F1, F6, F7, §7 (the provider), §10 (late and duplicate payments are refunded automatically); `milestones.md` §4 (funding a milestone) |
| **Deployable** | `services/payments` (bank-transfer intents, virtual accounts at the provider, credits), `services/core-api` (Projects: funding a milestone by bank transfer), `apps/web` (the funding page) |

---

## 1. Purpose and boundary

A customer funding a milestone of ₹1 lakh or more may pay by bank transfer instead of the card/UPI checkout. Payments opens a **virtual account** at the payment aggregator for that payment alone (account number, IFSC and a UPI ID with its QR); the customer transfers from their bank; each credit lands at the aggregator and is matched to the payment by the account it was sent to, with no staff step and no UTR typed by anyone.

It does not add a payment method for orders, quick jobs or payment links, or take payments into {Brand}'s own bank. (R2-20, `trade-credit.md` TC4: a transfer a **lender** pays, `payer: 'lender'`, may carry a checkout's shares, one hold per share funded from its one credit, and keeps the checkout's window. Plan TD-13, `material-bank-transfer.md` T1: a marketplace checkout's **buyer** may pay its shares the same way, in the checkout's own transfer window; a milestone's transfer still pays one hold.)

| # | Invariant |
|---|---|
| B1 | A virtual account belongs to one intent; a credit is matched by the account it reached, never by a reference the customer typed |
| B2 | One transfer funds the hold, with exactly the intent's amount; what is above it is refunded to the account it came from, and a transfer below it is refunded at once (the customer sends the whole amount again). So every hold rests on one payment, which its payouts and refunds draw on |
| B3 | Every credit posts F1 when it arrives (the money is at the aggregator); a credit that funds nothing (short, or late: after the intent was paid, expired or given up) is refunded in full through the excess-refund path, and a late or duplicate one opens a break, as card payments do (§10) |
| B4 | A refund of a credit goes back to the account that sent it (the aggregator refunds the payment the credit made) |

## 2. Data model

**Payments.** `payment_intents` gains `method_requested` (`checkout` | `bank_transfer`, default `checkout`), `paid_paise` (the credits so far) and `va_closed_at`; for a bank-transfer intent, `provider_order_ref` is the virtual account's reference and `checkout` holds what the customer is shown (`kind: 'bank_transfer'`, account number, IFSC, beneficiary name, UPI ID, the UPI QR's payload, when it closes). `bank_transfer_credits`: `id` (`btc_`), `intent_id`, `provider_payment_ref` (unique), `amount_paise`, `applied_paise` (what funded the hold), `entry_id` (its F1), `received_at`.

## 3. Flows

1. **Open.** core-api funds a milestone of ₹1 lakh or more by bank transfer: `POST /v1/intents` with `method: 'bank_transfer'`. Payments creates the hold (`requested`) and the virtual account at the aggregator (it closes itself when the window ends), and answers the transfer details as the intent's `checkout`. The window is `BANK_TRANSFER_WINDOW_HOURS` (72).
2. **Credit.** The aggregator's `virtual_account.credited` webhook: the credit is recorded once (by its payment reference) and posts F1 for its amount. While the intent is `created`, a credit of at least the amount funds the hold with the amount (as a capture, `payments.hold.held.v1` and `payments.payment.captured.v1`; `paid_paise` becomes the amount) and its excess is refunded; a smaller one is refunded at once (`last_failure_code` `bank_transfer_short`). The virtual account is then closed by the sweep. A credit to an intent no longer `created` is refunded in full with a `LATE_PAYMENT` or `DUPLICATE_PAYMENT` break (B3).
3. **Closing.** When the window ends unpaid the intent expires as any unpaid intent (core-api's milestone goes back to `pending`). `POST /v1/payment-intents/{id}/cancel` (the caller, before its window) expires it now: a customer switching to the checkout; a paid intent answers `INTENT_PAID`.
4. **Reading it.** `GET /v1/intents/{id}` answers `paidPaise` and the `checkout`; core-api shows the customer what is still due.

**core-api.** `POST /v1/projects/{id}/milestones/{milestoneId}/fund` takes `method: 'checkout' | 'bank_transfer'` (default `checkout`); `bank_transfer` needs the milestone's amount (with its fee) to be at least ₹1 lakh (`BANK_TRANSFER_MIN`, 422 otherwise). Asking the same way again returns the open payment; asking the other way gives the open intent up at Payments first, then opens the other (a new attempt); a credit to the given-up account is late and refunded (B3). The milestone view gains the transfer details and `paidPaise` while funding.

## 4. Provider

`PaymentProvider` gains `createVirtualAccount({ intentId, amountPaise, customerRef, closeBy })` → `{ providerVaRef, accountNumber, ifsc, beneficiaryName, upiId, upiQr }` (keyed by the intent; no amount is fixed at the aggregator or in the QR, so what arrives is judged here and UPI apps' per-payment caps do not refuse the QR), `closeVirtualAccount(providerVaRef)` (closing twice is fine), and the webhook event `virtual_account.credited` (`providerVaRef`, `providerPaymentRef`, `amountPaise`). The mock is deterministic; the Razorpay adapter uses Smart Collect (virtual accounts with bank-account and VPA receivers, `close_by`, the `virtual_account.credited` webhook whose payment is refunded like any payment).

## 5. Failure modes

| Case | Behaviour |
|---|---|
| The aggregator cannot open the account | 503; nothing is created; the customer may pay by checkout |
| A credit arrives before the intent row commits | Parked and retried, as captures (`ParkedEventError`) |
| The same credit's webhook twice | Recorded once (unique payment reference) |
| Closing the account fails after funding | Logged; a later credit is late and refunded (B3) |
| A transfer short of the amount | Refunded at once; the account stays open for a whole one |
| Closing the account keeps failing | Tried again on later passes, the least recently tried first; a refusal that does not say it is closed stays a failure |

## 6. Tests

Payments: open a bank-transfer intent (the mock's account and QR); one exact credit funds the hold (F1, held, events); two credits fund it; an over-payment refunds the excess on the crossing credit; a late credit refunds in full with a break; the window closing short refunds every credit and expires the intent; a repeated webhook changes nothing; the ledger balances throughout. core-api: the ₹1 lakh threshold, the bank-transfer funding attempt and its details, switching methods. Web: the funding page's transfer details (unit).

## 7. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | The window | 72 hours (NEFT and RTGS clear within a working day; a weekend in between) |
| Q2 | Partial payments | **Not taken** (review, 2026-10-19): a hold paid by two payments could not be paid out or refunded from one, so one transfer of the whole amount funds it and a short one is refunded at once. NEFT and RTGS carry ₹1 lakh and more; a bank's daily limit is the customer's to raise |
| Q3 | The aggregator | The owner's PA (Razorpay Smart Collect in the adapter); the mock until procurement |
