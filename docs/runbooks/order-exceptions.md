# Order exceptions

What to do with a marketplace order in trouble: an order late, a delivery failed, a shortage, a refused return, a refund that failed, a payment or invoice that does not match. Severity, contacts and escalation are in [README.md](README.md); the [money rules](incident-response.md#money-rules) apply to every refund and credit.

**How it works.** Every trouble on an order is one stored **exception** with a kind, an owner at Ops, a next step and two deadlines: an answer within `ops.exceptions.respond_hours` (4) and closure within `ops.exceptions.resolve_hours` (48) of its opening ([supplier-fulfilment.md](../design/supplier-fulfilment.md) F7 to F10). Commerce's sweep opens one for each kind it finds, clears those whose trouble ended, and escalates once when the answer is late (`unassigned` or `no_response`) and once more when it is still open at its resolve deadline (`unresolved`). Ops work them in the exception workspace (FS-01, [ops-order-operations.md](../design/ops-order-operations.md)). Its history is kept as written.

| Kinds | Usually means |
|---|---|
| `acceptance_due`, `late`, `supplier_delay`, `supplier_cancelled` | The supplier is slow, late or let the order go |
| `delivery_failed`, `recipient_unavailable`, `proof_pending`, `pickup_unconfirmed`, `returned_to_seller`, `handover_disputed` | The delivery or its proof |
| `damage`, `shortage`, `quality_hold` | What arrived (TD-10's receiving) |
| `return_response`, `return_stuck`, `refund_failed` | A return or its refund (TD-11) |
| `payment_mismatch`, `invoice_mismatch`, `balance_overdue` | Money: Commerce and Payments disagree (TD-12), an invoice against its PO and receipts (TD-15), a balance unpaid (TD-16) |

## Who acts

| Who | Does | Where |
|---|---|---|
| Ops with `commerce:manage` | Take an exception or give it to someone; the owner answers it and resolves it with evidence | Ops `/marketplace/exceptions`, `/marketplace/exceptions/<id>` |
| Ops with `commerce:claims:resolve` | Decide a return the supplier refused, ask a failed refund again, credit a shortfall | The order's "Returns and credits" card, Ops `/marketplace/orders/<id>` |
| Support (`commerce:read`) | Reads the queue; talks to the buyer and the supplier | Same pages |
| Finance | Money exceptions that need a ledger correction or a write-off, with a second person | Ops `/finance/entries`, `/finance/approvals` |
| On-call engineer | The sweep failing; a money mismatch with no known cause | `errors core-api` |

Staff scoped to cities see only their cities' exceptions; another city's looks absent (404).

## The daily round

**Symptoms.** None needed: work the queue every morning ([on-call.md](on-call.md#daily-checks-by-1000-ist)).

**Checks.** `/marketplace/exceptions`, open ones, filtered by:
- **escalated**: these head the queue; each needs an owner and a next step today;
- **nobody owns**: take or give each;
- **mine**: answer each before its deadline ("at risk" means within an hour).

**Steps.**
1. **Take it** (with a reason when someone else owns it) or **Give it to someone** (a user id, or a name for those with `staff:manage`). A person who is not staff can be given one but cannot answer it, so it escalates.
2. **Answer it**: the next step (call the seller, call the buyer, arrange redelivery, decide the return, fix the refund, reconcile the payment, match the invoice, and so on), a note and when it falls due (IST).
3. Do the step, on the screen that owns it (below).
4. **Resolve it**: how it ended (delivered, redelivery arranged, date agreed, cancelled and refunded, buyer reordered, claim decided, return received, no action needed, other) and evidence in words, 10 to 1,000 characters. Only the owner resolves.

The AI summary on the exception's page is a help, never the record; read the history before acting on it (O6).

## Returns, refunds and shortfalls

**Symptoms.** `return_response`, `return_stuck`, `refund_failed`, `shortage` exceptions; a buyer asking for money back.

**Steps** (on the order's "Returns and credits" card, `commerce:claims:resolve`):
- **Decide the return** the supplier refused: authorise or reject it, with why. A return decided meanwhile is refused (`RETURN_DECIDED`): read the page again.
- **Decide the objection**, then the refund goes ahead.
- **Retry the refund** after a failure. Not once the supplier has been paid: then the page says the money must be recovered from the supplier instead.
- **Credit a shortfall** on a delivered order, each line up to what may be credited, with why. Refused beside an open credit (`RETURN_OPEN`).

Never refund outside Payments, from another order, or by bank transfer.

## Money mismatches

**Symptoms.** `payment_mismatch` (Commerce's order and Payments' hold disagree), `invoice_mismatch` (an invoice beyond the PO or what was received; the supplier's payout is held), `balance_overdue`.

**Steps.**
- `payment_mismatch` with no known cause: a SEV2, with the engineer and Finance. Run reconciliation (Ops `/queues/reconciliation`); a correction is a reversal or adjustment approved by a second Finance person, never a database edit.
- `invoice_mismatch`: Ops match the invoices with the order and its receipts and correct, override or refund ([invoice-matching.md](../design/invoice-matching.md)); the supplier's payout stays held until then.
- `balance_overdue`: Support reminds the buyer; nothing is taken without the buyer paying.

## The buyer was not told

**Symptoms.** The exception's page marks a failed notice: Comms could not deliver the buyer's message about a delay or a failed delivery (F9).

**Steps.** Support contacts the buyer by phone or email from the account, and adds what was said to the exception as an answer's note.

## The sweep stops

**Symptoms.**
- `errors core-api 1h`, line `materials order sweep failed`, repeating with the same order and kind.
- Exceptions not opening for orders that are visibly late, or not escalating.

**Checks.** The error's order id and kind; one order's failure does not stop the others (F8), so a repeat points at that order's data or a bug.

**Steps.** SEV3 for the engineer; SEV2 if no exception has opened for an hour across the marketplace. Roll back a deploy that started it ([on-call.md](on-call.md#p95-latency-brand-env-service-p95-latency)).

## Rollback

An exception's history cannot be edited (a trigger refuses it), and a resolved exception is not reopened: the same trouble does not open it again (F7). If one was resolved wrongly, keep working the order on its own screens and say so on the support ticket. A wrong owner is changed with **Give it to someone** and a reason. Deadlines are fixed when an exception opens; changing `ops.exceptions.*` affects new ones only.
