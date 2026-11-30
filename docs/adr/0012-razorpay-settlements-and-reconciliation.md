# ADR-0012: Razorpay adapter, settlement import and reconciliation

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-06 slice 4) |
| **Plan / design refs** | `docs/design/payments-ledger.md` §7, §9, §10, §13; decisions D5, D11; ADR-0009 to ADR-0011 |

## Context

Slice 4 connects the ledger to a real aggregator and checks the books against it every day. Razorpay is the reference aggregator for R0. The chosen PA is procured in R0-11, so the adapter must stay behind the provider interface. The adapter was written from Razorpay's public API documentation as of October 2026: webhooks, Orders, Refunds, Route transfers, linked accounts and the combined settlement report. It has not yet run against a live test-mode account.

## Decision

**Adapter shape.** `RazorpayProvider` implements `PaymentProvider` with injected `fetch`, a 10-second timeout and HTTP Basic auth.
- **Error mapping:** 429 and 5xx responses, and network errors, become `ProviderUnavailableError`, which callers retry. Other 4xx responses become `PROVIDER_REJECTED` (502), so a refusal is never retried as if it were an outage.
- **Orders:** carry our intent id as the receipt and in the notes. The checkout parameters returned to the client are the key id, order id, amount and currency.
- **Refunds and transfers:** made idempotent on our side. Before creating, the adapter lists the payment's refunds or transfers and reuses the one whose notes carry our refund id or attempt key (`<payout id>` or `<payout id>:retryN`). This does not depend on an aggregator idempotency header.
- **Transfers:** created with `on_hold: false` at release time. The ledger posts F2 at release either way (design §7).
- **Linked accounts:** created with the single composite `POST /v2/accounts` call, which includes the settlement bank account. It sends `Idempotency-Key: onboard-<party>`. Onboarding now takes `businessType` and an optional `phone`.

**Webhooks.**
- **Verification:** HMAC-SHA256 of the raw body under the webhook secret, compared in constant time.
- **No replay window:** Razorpay signs no timestamp and redelivers for hours, so a 5-minute window (design §11) would reject legitimate retries. Replays are instead dropped by the unique `x-razorpay-event-id`, which is required.
- **Event mapping:**

  | Razorpay event | Provider-neutral event |
  |---|---|
  | `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed` | Same names |
  | `transfer.processed` | `transfer.settled` (the money reached the linked account, so F4 posts) |
  | `transfer.failed` | `transfer.failed` |
  | `product.route.activated`, `product.route.needs_clarification` | `submerchant.updated` |
  | Anything else | `ignored` |

**Settlement import.**
- `fetchSettlementReport(day)` returns provider-neutral lines. Razorpay's combined report is paged 1,000 items at a time. One extra `settlement` line is added per settlement id, carrying the net credit, as {Brand}'s own payout.
- Import is once per provider and day. Lines are unique by type and reference, so a transaction reported twice is stored once.
- Each line is matched to a ledger record: a capture by its F1 key, a completed refund, or a settled payout.
- Import posts F8 for the fee and GST on each payment, and F5 for each settlement.

**Reconciliation run** (`POST /reconciliation/run`, or the daily job). Every check opens a break:

| Check | Break kind |
|---|---|
| A reported line with no ledger record | `MISSING_IN_LEDGER` |
| A matched line whose amount differs from the ledger record | `AMOUNT_DIFFERS` |
| A capture, completed refund or settled payout from the last 30 days that no report has shown after a 2-day grace period | `MISSING_IN_REPORT` |
| `funds_at_pa` differs from the escrow balance, when the aggregator offers one (I4; Razorpay does not, design §13) | `ESCROW_BALANCE` |
| A non-zero trial balance, or any entry whose postings do not sum to zero (I1, I7) | `TRIAL_BALANCE` (also logged as an error) |

- A break is raised once per kind and reference, so an explained break does not return the next day.
- Each new break emits `payments.reconciliation.break_found.v1`.

**Resolving breaks.**
- `explain` records a note.
- `write_off` must name an approved journal entry of kind `write_off`. That entry went through maker-checker (ADR-0009), so dual control is already satisfied.
- Explaining an `AMOUNT_MISMATCH` break from capture unblocks release (ADR-0011).

**Scheduling.** Payment jobs run inside the payments service until `services/workers` exists, as in ADR-0010. After 06:30 IST, the job imports yesterday's report and runs reconciliation, once each. The trial-balance check is part of that run; there is no separate nightly job. The design doc lists `trial-balance` as its own job; one daily run covering I1, I4 and I7 is simpler and gives the same result.

**`EscrowBankProvider`** is an interface with no implementation (D11, R2).

## Alternatives considered

| Option | Why not |
|---|---|
| Reconcile ledger records by calendar day against that day's report | The report is keyed by settlement day. A capture late on day D settles on D+1 or later, so day-by-day matching produces false breaks |
| Rely on Razorpay idempotency headers for refunds and transfers | Not documented for those endpoints. Looking up our id in the notes works with any aggregator that keeps notes |
| Enforce a 5-minute replay window for Razorpay | No signed timestamp exists, and legitimate retries span hours. The event id gives exactly-once processing |
| Re-raise resolved breaks daily | Finance would re-explain the same disagreement every morning |

## Verification

20 new tests (82 passing in the service, plus 3 skipped):
- **Reconciliation (7):**
  - the fixture report with one missing and one extra line gives exactly those two breaks, after the grace period, with no repeats;
  - F5 and F8 postings;
  - amount and escrow-balance breaks;
  - refunds and payouts matched;
  - the aggregator down, and access limited to Finance;
  - explaining a mismatch unblocks release;
  - write-off needs an approved F11 entry;
  - the daily job's 06:30 IST gate.
- **Razorpay adapter (9, with a stubbed `fetch`):** webhook mapping for every event, signature, event-id and missing-signature refusals, orders, refund reuse, transfer bodies, error mapping, onboarding, and report paging.
- **Provider contract suite (3):** runs against the mock, and against Razorpay test mode when `RAZORPAY_TEST_KEY_ID` and `RAZORPAY_TEST_KEY_SECRET` are set (skipped otherwise).
- **Config:** Razorpay secrets are required when Razorpay is chosen.

## Consequences

- R0-06's local scope is complete. Its staging verification waits for R0-11 and R0-12. Its Razorpay test-mode run waits for test keys stored as a CI secret.
- Before go-live, the chosen PA must keep customer money on hold until release (D5). Razorpay settles uncaptured-for-transfer money to the merchant's bank on its schedule unless it is held, so the settlement policy is a procurement question in R0-11.
- Clawback (`transfer.reversed`) and partial transfer reversals are not mapped. They need a design note before R1 Commerce returns.
