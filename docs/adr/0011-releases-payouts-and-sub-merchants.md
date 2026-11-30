# ADR-0011: Releases, payouts and sub-merchants

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-06 slice 3) |
| **Plan / design refs** | `docs/design/payments-ledger.md` §3–§10; decisions D4, D5, D10, D13; ADR-0009, ADR-0010 |

## Context

Slice 3 moves held money to the payee. Pricing (R1) sends a breakdown, and the ledger posts F2 or F3, owes the vendor through `vendor_payable`, and asks the aggregator for a transfer. F4 settles that debt when the transfer settles. The design left some details open: what blocks a release, how payouts retry, how idempotency works without a client key, and how the auto-release job fails. This ADR records how they were built.

## Decision

**Release is one transaction.** It does all of this in one transaction:
- locks the hold;
- checks the breakdown (`releases/breakdown.ts`, arithmetic only, never rates);
- posts F2 for a registered payee or F3 for an unregistered one (kind `release_9_5`);
- stores the breakdown and adds to the payee's `party_fy_totals`;
- creates one payout for the vendor's net amount, moves the hold to `releasing` and emits `payments.hold.released.v1`.

The aggregator transfer is requested after the commit. If the aggregator is down, the payout stays `pending` and the sweep retries it (design §10). A release whose deductions consume the whole supply creates no payout, and the hold is `released` at once.

**What blocks a release.** All of these return 409:
- `HOLD_DISPUTED`: the hold is disputed.
- `HOLD_INVALID_TRANSITION`: the hold is not `held`.
- `AMOUNT_MISMATCH`: an `AMOUNT_MISMATCH` break is open for the hold.
- `REFUND_IN_PROGRESS`: a refund on the hold is `awaiting_approval`, `requested` or `instructed`. This goes beyond ADR-0010, which named only `awaiting_approval`. A refund that failed after release would reverse F6 and put money back into `customer_holds` for a hold that is already releasing, with no path out. A completed partial refund does not block; the release covers `amount − refunded`.
- `SUBMERCHANT_NOT_ACTIVE`: the payee has no activated linked account.

**The 194-O ceiling uses locked totals.** The payee's row for the financial year is created if missing and locked `FOR UPDATE` before the exemption check. Two concurrent exempt releases therefore cannot both pass under ₹5 lakh. The financial year runs from 1 April IST and is labelled `2026-27`.

**Idempotency on the natural key.** Release, onboarding, scheduling and payout retry take no `Idempotency-Key`. Each acts on a single thing that can change only once: the hold, the party, the hold's schedule, a failed payout.
- **Release:** the same breakdown again returns the original result. A different breakdown returns 409 `ALREADY_RELEASED`. F2/F3 is keyed `release:<hold id>` in the journal.
- **Onboarding:** the same details return the existing account. Different details return 409 `SUBMERCHANT_EXISTS`.

**Payouts.**
- States are `pending → instructed → settled`, `pending | instructed → failed`, and `failed → pending` (manual retry).
- `failed → settled` is also allowed, because the aggregator is the truth about where money went.
- A refused instruction counts an attempt. The third one fails the payout (`instruct_failed`).
- A `transfer.failed` webhook fails the payout at once, because a bank-side failure does not fix itself.
- Either way, `payments.payout.failed.v1` is emitted, an error is logged as the alarm, and `vendor_payable` stays intact.
- Finance retries with `finance:payout:retry`. A retry resets attempts and asks for a new transfer under `<payout id>:retryN`. A late failure for the replaced transfer is ignored.
- F4 posts on `transfer.settled`. The hold becomes `released` once all its payouts have settled.

**Auto-release.**
- Projects calls `PATCH /holds/:id/auto-release` with a time and a breakdown. The breakdown is checked when scheduled, so a bad one is refused straight away rather than in seven days.
- The sweep releases due, undisputed holds. Its transaction re-checks the dispute flag under the row lock, so a dispute wins.
- Refusals that clear by themselves (`HOLD_DISPUTED`, `REFUND_IN_PROGRESS`) are retried on the next run.
- Any other refusal is written to `holds.auto_release_error`, and the sweep skips the hold until Projects reschedules it.

**Sub-merchants.**
- Vendor Network onboards a payee with KYC, bank details and its GST classification. The ledger keeps a copy of the classification (D13).
- KYC and bank details go to the aggregator. Only the last four digits of the account are stored.
- A registered payee must have a GSTIN, and only a registered payee may have one.
- `submerchant.updated` webhooks set the status. The first activation emits `payments.submerchant.activated.v1`.

**Tax summary.** `GET /parties/:ref/tax-summary?fy=` reads `party_fy_totals`: gross supply, TDS and TCS for the year. Finance gains `payments:tax:read`.

## Alternatives considered

| Option | Why not |
|---|---|
| Block release only on refunds awaiting approval (ADR-0010) | A requested or instructed refund that later fails strands money in `customer_holds` on a releasing hold |
| Require `Idempotency-Key` on release | The hold already makes release single-shot; a second key adds a way to disagree with no benefit |
| Retry `transfer.failed` automatically | Bank-side failures (closed account, wrong IFSC) need a person; automatic retries would only repeat them |
| Validate the scheduled breakdown only when due | Projects would learn of a bad breakdown days later, after telling the customer the release is scheduled |

## Verification

15 new tests (62 in the service):
- **F2:** the worked example end to end, including F4, the released hold, the tax summary and events.
- **F3:** the unregistered-vendor case.
- **Replay:** the same breakdown replays; a different one is refused.
- **Blocks:** every release block.
- **Partial refund:** a release after a completed partial refund.
- **194-O:** the ceiling across two releases.
- **Payouts:** failure after three refused instructions, then a Finance retry; a late failure for a replaced transfer is ignored; settlements for unknown transfers park.
- **Auto-release:** release when due; a dispute winning; an upfront refusal; a parked error cleared by rescheduling.
- **Onboarding:** replay, conflict, validation, aggregator down, and no account number in responses.
- **Units:** the financial-year boundary at midnight IST on 1 April, and the breakdown's stored form.

## Consequences

- R1 Projects owns when to schedule. Clearing a schedule without releasing is not supported yet; Projects can reschedule.
- R1 Finance needs a work queue for failed payouts and for holds with an `auto_release_error`. In R0 both are visible in the database, the events and the error log.
- Slice 4 (Razorpay) must carry our payout id in transfer notes, so settlements can be matched before the instruction is recorded. It must also map Route linked-account webhooks to `submerchant.updated`.
- Reversing a settled transfer (clawback) is not modelled. It needs a design note before R1 Commerce returns.
