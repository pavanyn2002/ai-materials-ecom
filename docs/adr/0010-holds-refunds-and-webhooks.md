# ADR-0010: Holds, refunds and aggregator webhooks

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-06 slice 2) |
| **Plan / design refs** | `docs/design/payments-ledger.md` §3–§11; decisions D5, D12; ADR-0009 |

## Context

Slice 2 makes the ledger move with real money flows: a customer pays into an aggregator order, the money is held for an order or milestone, and part or all of it may go back. The design left some details open, and a few needed tightening once written as code. This ADR records those choices so slice 3 (releases and payouts) and slice 4 (Razorpay) build on them.

## Decision

**Provider boundary.** A `PaymentProvider` interface hides the aggregator. Adapters turn webhooks into provider-neutral events (`payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`, or `ignored`) with amounts as paise strings. `MockProvider` signs webhooks with HMAC-SHA256 over timestamp and body, enforces a 5-minute replay window, keeps refunds idempotent per refund id, and can be told to fail. Config refuses the mock in production.

**Webhooks: verify, store, then process.** The public route reads raw bytes in its own scope and checks the signature before parsing. Invalid signatures get 401 and are not stored, so the table cannot be flooded. Verified events are stored with a unique (provider, event id) so redeliveries are dropped. Processing runs in its own transaction right after storing. An event about something not recorded yet is parked and retried by the sweep for about 15 minutes, then logged as an error. Aggregator calls that follow, such as instructing an automatic refund, run after the commit.

**Intents and holds.**
- An intent opens a hold in `requested` and an aggregator order; nothing is posted until capture.
- In R0 only services (Commerce, Projects) create intents; customers have no payments permissions and read their own records through an owner check. Another customer's ids return 404.
- Intent states are `created → captured | expired`. A failed card attempt is recorded on the intent, and the customer may retry on the same order until it expires (30 minutes by default).
- The design's terminal `failed` intent state is not needed.

**Capture always posts F1.** The money is at the aggregator whatever the intent says, so the books follow it.
- **Normal capture:** the hold becomes `held` at the captured amount. If that differs from the intent, an `AMOUNT_MISMATCH` break opens; slice 3 blocks release while it is open.
- **Duplicate or late payment:** a payment against a captured or expired intent gets F1, an immediate full refund (F6) and a `DUPLICATE_PAYMENT` or `LATE_PAYMENT` break. The hold is untouched.
- **Repeat delivery:** F1 is keyed by the aggregator's payment reference, so the same payment arriving under a second event id posts nothing new.

**Refunds.**
- A hold tracks `refunded_paise`, covering refunds requested, awaiting approval, instructed or completed. A database check keeps it between zero and the hold amount (I5).
- Partial refunds leave the hold `held`. The hold moves to `refunding` only once its whole amount is being refunded, and to `refunded` when the last refund completes.
- F6 is posted when a refund is requested, so the customer's money is earmarked even if the aggregator is down. The aggregator call is retried by the sweep.
- A failed refund reverses its F6 entry, using the single-reversal rule from ADR-0009, and the money is held again.

**Disputes and dual control.**
- Only a `held` hold can be disputed. A disputed hold refuses ordinary refunds (`HOLD_DISPUTED`).
- Finance staff with `finance:hold:refund_disputed` may propose a refund, which waits in `awaiting_approval` with nothing posted. A different Finance person approves it (`MAKER_CHECKER` otherwise) or rejects it.
- Refund routes check permissions in the handler, because the rule depends on the dispute state. The route itself admits only staff and services.

**Idempotency.** Creating endpoints (intents, refunds) require an `Idempotency-Key` UUID. Keys are scoped to the caller and stored on the row with a request hash: a replay returns the original, and a different body returns 409 `IDEMPOTENCY_MISMATCH`. Setting and clearing a dispute are naturally idempotent and take no key.

**Events.** `payments.payment.captured.v1`, `payments.hold.held.v1`, `payments.hold.refunded.v1` (per refund, with the hold's status), `payments.refund.failed.v1` and `payments.intent.expired.v1`. The last two are additions to the design, so Commerce and Communications can tell the customer.

**Background sweeps** run inside the payments service until `services/workers` exists. They expire intents, retry refund instructions and retry parked webhooks.

## Verification

25 tests cover these flows:
- **Intents:** idempotent replay and mismatch; validation; aggregator down; expiry, including the background loop.
- **Capture and webhooks:** capture with events and balances; redelivery; amount mismatch; duplicate and late payments; failed attempts; signature, replay-window and provider checks; parking; ignored types.
- **Access:** owner-only and permission-based access.
- **Refunds:** partial then full refunds; limits; aggregator down then sweep; failure reversal; a completion that arrives before the instruction is recorded.
- **Disputes:** dual control, rejection, clearing.
- **Property test:** random refund outcomes keep the hold, `customer_holds`, `funds_at_pa` and the trial balance consistent. Every test also checks that the trial balance is zero afterwards.

## Consequences

- Staff roles gain `payments:intent:read`, `payments:hold:read` and `payments:customer:read` for Finance, and the intent and customer reads for Support.
- Slice 3 must refuse release while a hold is disputed, has an open `AMOUNT_MISMATCH` break or has a refund awaiting approval, and must release only `amount − refunded`.
- The Razorpay adapter (slice 4) must map its payloads to the same provider-neutral events. It must carry our refund id in refund notes, so completions can be matched before the instruction is recorded.
