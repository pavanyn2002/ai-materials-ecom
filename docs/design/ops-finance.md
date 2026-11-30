# Ops finance — design

| | |
|---|---|
| **Status** | v0.2, 2026-10-16: built against the defaults in §9, with the screens (§10) |
| **Plan task** | R1-42 |
| **Inputs** | PRD §7 (Finance: payment verification queue, payouts, refunds, holds and releases, reconciliation, tax reports, the accounting export); `payments-ledger.md` (holds, refunds with a second approver, payouts, manual entries, reconciliation breaks, §11 dual control); `invoices-and-tax.md` §4 (GSTR-8 and 26Q inputs, the export); `milestones.md`, `quick-jobs.md`, `materials-orders.md` (Finance refunds disputed holds); compliance note §2 (escrow at the payment aggregator only) |
| **Deployable** | `apps/ops` screens over `services/payments`, with a few reads added to Payments |

---

## 1. Purpose and boundary

Finance's screens in Ops over what Payments already does: holds and their refunds, the second approver for disputed refunds and manual entries, payouts and retries, reconciliation (run, import, explain or write off a break), the tax return inputs and the accounting export.

It does **not**:
- move money in new ways: every action is an existing Payments route with its own permission, idempotency and audit;
- release holds by hand: core-api releases with Pricing's breakdown; Finance sees releases and retries payouts;
- verify offline payments (§9 Q1): the compliance note keeps customers' money at the payment aggregator's escrow and the platform never collects into its own account, so a bank transfer or cheque marked "paid" by staff has no place in Wave 1.

| # | Invariant |
|---|---|
| F1 | A refund of a disputed hold, a manual journal entry (including a write-off) and, since R1-52 (SVC-8), a payout retry need two different Finance people: Payments refuses the requester as approver (`MAKER_CHECKER`), and the screens never offer it |
| F2 | Clearing a break is explained in words, or written off against an approved write-off entry for exactly the break's amount that clears no other break (unique index); the break and its resolution are audited |
| F3 | The accounting export matches the ledger: over any period, each account's net in the file equals the change in its balance (tested) |

## 2. Data model

None new. Payments' reconciliation runs now write an audit row (`reconciliation.run`).

## 3. Screens (`apps/ops`, Finance)

| Screen | Reads | Actions |
|---|---|---|
| **Reconciliation** `/queues/reconciliation` (exists, read-only) | breaks by status; runs | Run for a date; import a settlement report; explain a break; write it off against an approved write-off entry |
| **Approvals** `/finance/approvals` | refunds `awaiting_approval`; manual entries `pending` | Approve or reject (the requester sees theirs as "waiting for someone else") |
| **Holds** `/finance/holds`, `/finance/holds/:id` | holds by status, disputed, customer or purpose; a hold's refunds, payouts and invoices | Refund (needs a second approver when disputed); dispute or clear |
| **Payouts** `/finance/payouts` | payouts by status or payee; retries asked for | Ask to retry a failed payout; another Finance person approves or declines it, the asker can withdraw (R1-52) |
| **Manual entries** `/finance/entries` | pending and decided entries | Propose an adjustment, tax remittance, reversal or write-off (balanced lines) |
| **Tax** `/finance/tax` | GSTR-8 for a month; TDS 194-O for a quarter | Download each as CSV |
| **Export** `/finance/export` | — | Download the ledger CSV for a period (at most a year) |
| **Audit** `/audit` | Payments as a third source | — |

## 4. API additions (Payments)

| Route | Permission | Does |
|---|---|---|
| `GET /v1/holds?disputed=` | `payments:hold:read` | The list gains a disputed filter |
| `GET /v1/refunds?status=` | `payments:hold:read` (staff) | Refunds by status, newest first (e.g. awaiting approval) |
| `GET /v1/payouts?status=&payeeRef=` | `payments:hold:read` (staff) | Payouts across holds |
| `GET /v1/reconciliation/runs` | `finance:reconciliation:read` | The 50 latest runs |
| `GET /admin/audit` | `audit:read` | Payments' audit log, as Identity's and core-api's |

Roles: Finance gains `audit:read` and `payments:hold:refund` (to refund holds no one disputes, such as a payment that landed after its job was cancelled; disputed ones still need the second approver).

## 5. Events

None.

## 6. Calls

Ops calls Payments with the staff session (`payments()` in `apps/ops/src/lib/server.ts`); downloads go through Ops route handlers that stream Payments' CSV, so the session token never reaches the browser.

## 7. Failure modes

- Approving a refund twice, or after rejection: Payments answers `NOT_PENDING`; the screen reloads.
- A write-off without an approved entry: `WRITE_OFF_ENTRY_REQUIRED`; the form links to Manual entries.
- The aggregator down during a run or import: Payments' error shows; nothing is half-recorded (each is one transaction).

## 8. Tests

Payments: the new reads and filters, the run's audit row, the audit route's permission, Finance refunding an undisputed hold in one step, and F3 (the export against the balances). Ops: unit tests for the CSV conversions of the tax reports, form parsing (paise, balanced entry lines) and the approval view (requester cannot approve); Playwright with axe including the plan's verify (Finance clears a reconciliation break from the screen).

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Offline payments (bank transfer, cheque) for any customer | Not built: the escrow-only rule leaves no place for staff-marked payments; needs a product and compliance decision |
| Q2 | Should Finance release a hold by hand? | No: releases come from core-api with Pricing's breakdown |
| Q3 | Finance refunding undisputed holds alone | Yes (`payments:hold:refund`); disputed refunds keep the second approver |

## 10. Built

**2026-10-16.** Payments: the reads in §4, reconciliation runs audited, and write-offs held to F2 (`WRITE_OFF_AMOUNT_MISMATCH`, `WRITE_OFF_ENTRY_USED`; before this, one approved entry could clear any number of breaks). Tests: `services/payments/test/ops-finance.test.ts`, F3 in `tax-reports.test.ts`, F2 in `reconciliation.test.ts`. Ops: every screen in §3 under a Finance section of the navigation (Reconciliation moved there); refund forms send a fresh Idempotency-Key per render; downloads go through Ops route handlers; the approval rule (the requester never sees an approve button) and balanced entry lines are pure, tested helpers. Playwright with axe: `apps/ops/e2e/finance.spec.ts` (the plan's verify: Finance explains a break from the screen and it shows in Payments' audit log), not yet run on the stack.

**2026-10-17 (R1-52).** Payout retries take two people (SVC-8): the payouts screen asks, shows the asker "waiting for another person", and offers the others approve or decline (`retryFor` in `lib/finance.ts`, unit-tested); a payout waiting for its payee's new account shows why (`last_error`). A payout pending 24 hours untouched (`PAYOUT_WAITING`) reaches Finance as a reconciliation break, emailed and listed as "Payout waiting" on the reconciliation screen, since such payouts now wait instead of failing with an alarm. The retry action had accepted only `po_` ids, while payouts are `pay_`: every retry from the screen was refused as a bad form until this fix. The reconciliation screen's day refusals (`DAY_NOT_OVER`, `DAY_INVALID`) and the payee ones (`SUBMERCHANT_OUTDATED`) have Ops' words.

**Gaps found:** holds, payouts, refunds and manual entries list the newest 200 without paging (Ops reads disputed holds, failed payouts and each entry state separately so the urgent ones show); proposing a manual entry takes no Idempotency-Key (a double submit makes two proposals, each still needing approval); no read of journal entries by source, so a hold's page cannot list its postings; records carry user and party ids, not names.
