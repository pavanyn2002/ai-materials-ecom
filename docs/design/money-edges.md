# Money edges between buyer and supplier: part releases, set-offs, UTRs and debit-note leftovers — design (FG-12)

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built on `feat/FG-12-money-edges` (from FG-05's branch) against the defaults in §7 (migrations core-api `0235_money_edges`, payments `0044_money_edges`); light checks only, waits for the lane's batch gate. An engineering reading, not legal or tax advice: the set-off against TDS and TCS already reported is for a CA to confirm |
| **Plan task** | FG-12 (`PRODUCT_PLAN.md` Phase FG) |
| **Inputs** | [goods-receiving.md](goods-receiving.md) R10 and §8 item 2 (a hold released whole keeps a shortage's whole order's money); [payment-visibility.md](payment-visibility.md) §8 (Q-R1: the supplier already paid; TD-10's gap); [material-bank-transfer.md](material-bank-transfer.md) §8 (no UTR kept); [gst-documents.md](gst-documents.md) §9 (a return after an increase refunds at the old price; no Ops action for a note stuck `paid`); [payments-ledger.md](payments-ledger.md) §4, §5; [sponsored-placement.md](sponsored-placement.md) A9 (a receivable recovered from releases, the pattern reused) |
| **Deployable** | `services/payments` (part releases, set-offs, UTR); `services/core-api` (Commerce: part releases at the release time, set-offs for returns paid out, debit-note shares in returns, Ops' clear); `apps/ops`, `apps/seller`, `apps/web` |

---

## 1. Purpose and boundary

Five places where money between a buyer and a supplier could go wrong or wait for no reason:

1. **M1. Part release on part acceptance.** Payments released a hold whole, so a shortage of two
   boxes kept the money for all hundred. Now, at the order's release time, the goods the buyer
   accepted are paid out to the supplier and only the held or short part stays disputed.
2. **M2. Refund after payout: set-off.** A return refunded after the supplier was paid used to
   stop as Ops' case (Q-R1). Now the buyer is refunded from {Brand}'s money at once and the
   supplier's debt is a receivable set off against its next payouts, through the ledger, with a
   line on its statement. Finance sees open set-offs and writes one off with a second person.
3. **M3. The bank's UTR.** Payments keeps the bank's reference of a bank-transfer credit and of a
   payout's credit wherever the aggregator (the mock today) reports one, and shows it on the
   buyer's payment, the supplier's payout and Ops.
4. **M4. A return after a debit-note increase** refunds the line at the price the buyer paid: the
   order's price plus the issued notes' increase, pro rata to the units.
5. **M5. A debit note stuck `paid`.** Ops clear it with a reason: issue it now, or void it (its
   money back to the buyer from the hold). Audited.

It does **not**: split a carrier's shipment (goods-receiving.md §8 item 4); release part of a
milestone, a quick job or an escrow-bank hold (orders paid at the aggregator only); recover ad
invoices from part releases (they wait for the release of the rest, as before); add a real bank
or aggregator (the mock carries the UTR); file anything with the GST portal or the income-tax
department.

## 2. Invariants

| # | Invariant |
|---|---|
| I-M1 | A hold's part releases, refunds and its final release together equal what was captured: `refunded + released_in_parts ≤ amount` (a check constraint) and the final release takes exactly `amount − refunded − released_in_parts`. Property-tested (`money-edges-rules.test.ts`) |
| I-M2 | A part release always leaves something held (`1 ≤ part < what is left`), only under the caller's **own** dispute of the named reference; any other party's open dispute, a refund in flight, an amount mismatch or a failed refund part refuses it, as a release |
| I-M3 | A goods-invoiced hold's releases supply, together, exactly the invoice less its credit notes plus its debit notes (C7 extended): a part at most what is left, the rest exactly what is left (levies by code too) |
| I-M4 | Every money write is idempotent: a part release by the caller's `Idempotency-Key` (UUID, derived by Commerce and recorded before the call so a lost answer is asked again with the same body); a set-off by key (its platform refund by a key derived from it); a set-off recovery once per set-off and release; entries by their own keys (`release:<hold>:part-<n>`, `set-off:<id>`, `set-off-recovery:<id>:<release>`) |
| I-M5 | A set-off never takes a payout below zero: a release's recoveries never exceed what the payee nets from it, oldest set-off first, each at most what it still owes. Property-tested |
| I-M6 | Nothing is recovered before the buyer has the money: a set-off is recovered only once its platform refund is `completed`; a refund that fails cancels the set-off (nothing recovered yet) and Commerce asks again under a new key |
| I-M7 | The ledger balances at every step (I1, I7): each new flow is one balanced entry (§3.3), and the property and route tests end with the trial balance at zero |

## 3. Data

### 3.1 Payments (migration `0044_money_edges`)

- `holds.released_in_parts_paise` (default 0); check `refunded_paise + released_in_parts_paise ≤ amount_paise`.
- `release_breakdowns`: no longer one per hold. `part` (null = the release of the whole or the
  rest, at most one per hold; 1..n = part releases, unique per hold), `request_key` (unique, the
  caller-scoped Idempotency-Key) and `request_hash` (a part's only).
- `payouts.utr`, `bank_transfer_credits.utr`: the bank's reference, kept as reported (letters and
  digits, 6 to 32, upper-cased; anything else is dropped, never guessed).
- `invoices_hold_kind_uq` now keys `(hold_id, kind, coalesce(entry_id, ''))`: each release of a
  hold in parts has its own commission invoice; the goods invoice (no entry) stays one per hold.
- `set_offs` (`sof_`): payee, the hold whose refund it is, the platform refund (unique), the
  caller's source reference (unique per caller), reason, amount, recovered, written off, status
  (`open` · `recovered` · `written_off` · `cancelled`), its opening entry, the write-off's asker,
  note, approver, entry, the request key and hash. A check keeps the amounts and the status
  consistent.
- `set_off_recoveries` (`sor_`): set-off, the release (`release_breakdowns.id`) it came out of,
  hold, payee, amount, entry; unique per set-off and release.
- Chart v9: `payee_set_off_receivable` (asset, vendor/seller party).

### 3.2 core-api (migration `0235_money_edges`)

- `commerce_order_part_releases` (`opr_`): order, seller, seq, the part's lines priced (units,
  taxable, GST, levies, total), what it takes out of the hold and the freight it carries, the
  breakdown as sent, the request key, status (`asked` · `released` · `refused`), Payments' part
  number, the refusal's code. One `asked` per order at a time.
- `commerce_payout_recoveries` gains `set_off_id` (unique), `set_off_refund_id`,
  `set_off_attempt`, `set_off_error`, `set_off_tried_at`.
- `commerce_order_debit_notes` gains `cleared_by`, `cleared_at`, `clear_reason`,
  `void_refund_id`, and the status `voided`.

### 3.3 Journal flows

| Flow | Postings |
|---|---|
| **F2p Part release** | As F2 for the part only: Dr `customer_holds[c]` part · Cr `vendor_payable[v]` net · Cr TDS, TCS, commission and its GST, and the fee when the part carries the freight. Kind `release_part` |
| **F-so Set-off opened** | Dr `payee_set_off_receivable[v]` X · Cr `promotion_expense` X: the platform refund (Dr `promotion_expense` · Cr `refunds_payable`, samples.md S6) becomes the payee's to bear |
| **F-sr Set-off recovered** | Dr `vendor_payable[v]` r · Cr `payee_set_off_receivable[v]` r, inside the release, before its payout is made (the payout is net of it) |
| **F-sw Set-off written off** | Dr `write_offs` left · Cr `payee_set_off_receivable[v]` left; two Finance people |
| **F-sc Set-off cancelled** | Dr `promotion_expense` X · Cr `payee_set_off_receivable[v]` X when the buyer's refund failed (its F6 reversal already took the expense back) |

## 4. Routes

| Route | Auth | |
|---|---|---|
| `POST /v1/holds/:holdId/release-part` (Payments) | `payments:hold:release`, services | `Idempotency-Key`; `{ disputeRef, breakdown }`. 409 `HOLD_DISPUTED`, `PART_RELEASE_UNSUPPORTED` (not an order, not at the aggregator, a promotion's contribution), `REFUND_IN_PROGRESS`, `AMOUNT_MISMATCH`, `IDEMPOTENCY_MISMATCH`; 422 `PART_RELEASE_INVALID`, `BREAKDOWN_*` |
| `GET /v1/holds/:holdId/parts` | `payments:hold:read`, staff or service | The hold's part releases |
| `POST /v1/set-offs` | `payments:hold:refund`, services | `Idempotency-Key`; `{ holdId, payeeRef, amountPaise, reason, sourceRef }`: the platform refund and the set-off. One live set-off per caller's source (a cancelled one may be asked again). 409 `SET_OFF_NOT_PAID_OUT`, `SET_OFF_EXISTS`, `CUSTODY_UNSUPPORTED`, `REFUND_FAILED`; 422 `REFUND_EXCEEDS_PAID`, `SET_OFF_EXCEEDS_RELEASED` (more than the payee's releases of the hold supplied) |
| `GET /v1/set-offs?payeeRef=&holdId=&status=`, `GET /v1/set-offs/:id` | `payments:hold:read`, staff or service | With what one payee still owes |
| `POST /v1/set-offs/:id/write-off` · `/approve` · `/reject` | `finance:set_off:write_off` (new, Finance), staff | Maker-checker, and only once the buyer's refund completed: 409 `MAKER_CHECKER`, `WRITE_OFF_REQUESTED`, `WRITE_OFF_NOT_REQUESTED`, `SET_OFF_CLOSED`, `SET_OFF_REFUND_PENDING` |
| `GET /v1/parties/:partyRef/statement` | as before | Releases carry `part`; payouts `utr`; new `setOffs` lines and `totals.setOff` |
| `GET /v1/payment-intents/:id/credits`, payouts | as before | Each carries `utr` |
| `POST /admin/seller-orders/:id/debit-notes/:noteId/clear` (core-api) | `commerce:claims:resolve`, staff, city-scoped | `{ action: issue \| void, reason }`. 409 `DEBIT_NOTE_INVALID_STATE`, `DEBIT_NOTE_NOT_ISSUED`, `DEBIT_NOTE_VOIDING` |
| The supplier's and Ops' payout view (`…/payout`), the buyer's transfer, the Pro/Seller statement | as before | `partReleases`, each payout's `utr`, a recovery's `setOffId`, each credit's `utr`, the statement's set-offs |

## 5. How it works

### 5.1 M1 in Commerce

At each sweep, a delivered marketplace order past its release time whose hold carries
receiving's own dispute (goods held or a shortage open, R10), with no claim or return live, no
invoice-match finding, no balance owed and no debit note being paid, is looked at:

1. The units to release per line: accepted (receipts and inspection releases, R8) less units
   returned or credited (refunded or on their way) less units released before. None: nothing.
2. They are priced as a return of the same units would be (C6 in parts, counted on everything
   taken from each line before), with their share of issued debit notes (M4), then priced for
   release with the order's own release pricing over those lines alone (commission per line, TCS
   and TDS on the part's taxable value). The **first part carries the order's freight**, the
   platform's fee for a delivery already made; the rest then carries none.
3. The part is recorded `asked` (key, lines, breakdown) under the order's lock, then asked at
   Payments under receiving's dispute; the answer marks it `released` (Payments' part number) or,
   for a definite refusal, `refused` (nothing moved; the next turn prices afresh). An answer lost
   is asked again with the same key and body, which Payments replays.
4. The release of the rest subtracts the parts' lines as it subtracts refunds, takes the
   freight only if no part carried it, and waits while a part is `asked`
   (`PART_RELEASE_PENDING`). Payments checks the rest against the goods invoice less the parts.
5. When a return or credit later takes **everything left** of a hold released in parts, the hold
   ends `refunded` at Payments and the order ends `released` (the supplier was paid for what the
   buyer kept), not `refunded`.

### 5.2 M2 in Commerce

A return whose refund Payments refuses because the hold was paid out is marked `PAID_OUT` and its
recovery (Y8) opened, as before. Then, unless switched off for the supplier, the sweep asks
Payments for a set-off (key per recovery and attempt). Payments refunds the buyer from {Brand}'s
money (a platform refund to the hold's payment) and opens the supplier's debt in the same call.
The return moves to `refunding` with that refund as its own attempt; when Payments reports it
completed (`payments.hold.platform_refunded.v1`), the return is `refunded`, then settled with the
supplier's credit note as usual (Payments counts a set-off on the hold as refunded money for the
credit note's cap). A failed refund cancels the set-off at Payments; Commerce clears the recovery's
set-off and asks again under the next attempt's key. Ops' manual decision of a recovery is refused
while a set-off is open (`SET_OFF_OPEN`): Finance writes the set-off off at Payments instead.

## 6. Screens

- **Ops** (`/finance/set-offs`): open set-offs (and recovered, written off, cancelled by filter),
  what each payee still owes; ask to write one off with a note, approve or reject (a second
  Finance person). Finance › Payouts shows each payout's UTR. The marketplace order's money shows
  part releases and each payout's UTR; its price increases offer **Issue now** and **Void** with a
  reason for a note stuck paid.
- **Seller Hub**: the order's payout shows the parts paid out while the rest waited and each
  payout's UTR; a recovery set off against payouts says so; the monthly statement lists set-off
  lines and their total, and each payout's UTR.
- **Web**: a bank-transfer checkout's credits show the bank's UTR.

## 7. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.receiving.release_accepted_parts` | on | default, `party:<buyer org>` | M1. Off: the whole order's money waits, as before |
| `commerce.returns.set_off_after_payout` | on | default, `party:<seller org>` | M2. Off: Ops decide case by case (Q-R1). **CA to confirm** the set-off against TDS and TCS already reported |

No statutory value is set by this task. Two release times already exist (`commerce.release_days`
and the claim window); a part goes at the same time.

## 8. Tests

- `services/payments/test/money-edges-rules.test.ts` (pure, fast-check): parts + refunds + final
  release conserve the hold; a part always leaves something held; a set-off never takes a payout
  below zero, never more than owed, oldest first.
- `services/payments/test/money-edges.test.ts` (Postgres): a part released under the caller's own
  dispute (payout net of deductions, the hold still held, the trial balance zero), replayed and a
  mismatched replay refused, all that is left refused, another party's dispute refusing it, the
  rest's release refused while disputed, a refund that cannot reach the released part, the rest
  released exactly against the invoice less its credit note less the part, two commission
  invoices, both payouts settled with the UTR kept (a malformed one dropped), the hold released;
  a set-off opened and replayed, a credit note it allows, recovered from the next release once
  the refund completed (payout net of it, statement line); one larger than a payout left owed;
  written off by two people (maker-checker, 403 for others) and cancelled by a failed refund; a
  hold never paid out refused; a bank transfer credit's UTR.
- `services/core-api/test/money-edge-rules.test.ts` (pure, fast-check): debit shares add up to the
  increase exactly in any split; a return's lines with shares; releasable units; a part priced
  and the rest add up to the order.
- `services/core-api/test/money-edges.test.ts` (Postgres): the accepted part released at the
  release time under receiving's dispute and the rest released net of it; nothing before the
  time, nothing while switched off; a lost answer asked again with the same key; a set-off
  opened for a paid-out return; Ops voiding and issuing a stuck note, with reasons and audit.
- Apps: Ops `set-offs.test.tsx`; Seller `money-edges.test.tsx`; web `transfer-utr.test.tsx`.

## 9. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| E-1 | One hold released several times, or split into child holds | **Several releases of one hold** (`released_in_parts`, numbered parts): the payment, its refunds, top-ups, debit notes and disputes stay on one hold; a child hold would split refund routing and promotions |
| E-2 | When the accepted part is paid | **At the order's normal release time** (delivery + release days), by Commerce's sweep: the buyer's window to claim is unchanged |
| E-3 | Who keeps the rest held | **The caller's own dispute** (receiving's `receiving:<order>`) is named; any other party's dispute refuses the part, so Ops', Finance's and a claim's freezes still stop all money |
| E-4 | The freight on a part release | **With the first part**: the delivery happened; the rest then carries none, so a fully credited shortage never leaves a release of nothing but freight |
| E-5 | Invoices for a part | **Each release its own commission invoice** (the unique index keys the release entry): commission is earned per release; the goods invoice stays the one issued at dispatch |
| E-6 | Ad invoices and part releases | **Ad invoices wait for the release of the rest** (their per-hold recovery is unchanged); set-offs are recovered from parts too |
| E-7 | Promoted, escrow and supplier-credit holds | **No part releases**: a promotion's share would have to be split; escrow money is the project's; supplier credit holds nothing |
| E-8 | Who refunds the buyer when the supplier was paid (Q-R1) | **{Brand} at once, from its own money**, recovered from the supplier's next payouts; the owner may switch it off per supplier |
| E-9 | When a set-off is recovered | **Only after the buyer's refund completed**; a failed refund cancels it, so the supplier never pays back a refund that did not happen |
| E-10 | The ledger account | **A new receivable `payee_set_off_receivable`** (chart v9), re-classing the platform refund's expense; the ad receivable pattern (A9) |
| E-11 | Write-off approval | **Two Finance people** (`finance:set_off:write_off`), as a payout retry (SVC-8) |
| E-12 | UTR shape | **Kept only when it looks like one** (6 to 32 letters and digits, upper-cased); a malformed value is dropped, never shown |
| E-13 | Debit note share in a return | **Pro rata to units, counted on the units taken so far** (the floor of the share up to n units), so the parts of a line add up to the whole increase exactly; claims keep the order's price (left, §10) |
| E-14 | Clearing a stuck note | **Ops with the claims permission**, issue or void with a reason; a void records its intent first so the sweep never issues a note whose money is going back |

### 9.1 Security review (money)

A read-only review of the diff found no authorization gap (both Payments writes service-only, the
write-off Finance's with a second person, the clear city-scoped with the claims permission, every
read scoped by payee or staff) and these, fixed before the gate:

- **H1** A set-off asked again after its refund failed hit the source's unique index after sending a
  new refund: the index now excludes cancelled set-offs, and a live set-off for the source is
  refused (`SET_OFF_EXISTS`) **before** any refund is asked.
- **H2** Voiding a debit note could race the sweep issuing it: the note's row now stays locked across
  Payments' issue call (as a payout's across its transfer) and the issue refuses a note being
  voided, so its money is never both returned and invoiced.
- **M1** A set-off refused because its refund had already failed is asked next under a new attempt.
- **M2** A write-off waits for the buyer's refund to complete (a failing refund cancels instead).
- **M4** A claim that takes all that is left after a part release ends the order released (through
  delivered), as a return does.
- A voided note whose refund fails is paid again (`commerce.debit_note.void_failed`) for Ops.
- **L2** A set-off is capped by what the payee's releases of the hold supplied.

Left: **M3** (a return of part-released units larger than what is left, §10) and **L1** (the
Razorpay adapter maps a bank transfer credit's UTR; a transfer's settlement UTR needs Razorpay's
settlement report, not its transfer webhook, so payouts carry one with the mock only).

## 10. Left, and for the owner

- **For the owner:** both settings' defaults; whether {Brand} should front a paid-out return's
  refund (E-8).
- **For a CA:** the set-off against TDS (194-O) and TCS (s.52) already deducted on the original
  release; the commission invoice per part release; the platform refund's GST position (the
  supplier's credit note is issued as for any return).
- **A claim (not a return) after a debit-note increase** still refunds at the order's price.
- **A return after a part release that is larger than what is left in the hold** is refused by
  Payments (`REFUND_EXCEEDS_HOLD`) and becomes Ops' `refund_failed` exception; the set-off path
  covers holds released whole only.
- **A part payout's UTR** is shown on the supplier's payout; Pro's payout list shows it through the
  statement only.
- **Not built:** messages to the supplier when a part is paid or a set-off recovered; an Ops
  screen to retry a refused part (the sweep re-prices on its next turn); an e2e test.
