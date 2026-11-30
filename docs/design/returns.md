# Returns, pickup, replacements, credit notes and refund recovery

PRODUCT_PLAN.md, task TD-11 (2026-11-13). Builds on [marketplace-orders.md](marketplace-orders.md)
§3 (returns and replacements, M7, M8, Q8, Q9), [goods-receiving.md](goods-receiving.md) (TD-10:
receipts, shortages, R10's money), [supplier-fulfilment.md](supplier-fulfilment.md) (TD-09: Ops'
exception workspace), [purchasing.md](purchasing.md) §10 (TD-14: budgets) and
[rate-agreements.md](rate-agreements.md) (TD-27: call-offs). Acceptance criteria:
[procurement-roadmap.md](procurement-roadmap.md), TD-11.

## 1. Purpose and boundary

Before TD-11 a seller order had one return or one claim (`commerce_returns_order_uq`), so a second
partial return was refused; goods that never arrived (a supplier's closed rest, a shortfall at
receipt) had no way back to the buyer's money; nobody at the supplier authorised a pickup or looked
at what came back; and a refund the aggregator failed stayed `refunding` for ever, its key replaying
the failure, while the hold, no longer disputed, could be released to the supplier.

TD-11 makes returns per line and quantity, several per order; credits shortfalls without a pickup;
lets each supplier authorise and inspect, with Ops' exceptions and deadlines; recovers failed
refunds; and gives back budgets' commitments and agreements' units for what was refunded, once.

It does **not**: show payment and payout states or reconcile them (TD-12); refund by bank transfer
(TD-13); match invoices (TD-15); keep site stock (TD-26); fund a refund from {Brand}'s money when
the supplier was already paid (§8).

## 2. Decisions

| # | Decision |
|---|---|
| R1 | **Several returns per order, one open at a time.** A customer's return names lines and whole quantities. Each line may come back up to what is **at the site**: with a TD-10 receipt for the line, what was counted less what is still held for inspection; without one, everything not closed unsent. Less what earlier returns (not withdrawn; a replacement that arrived gives nothing back), credits and the order's claim took. One open return or credit per order (`commerce_returns_open_uq`): a return or credit beside an open one is refused (409 `RETURN_OPEN`); at most `count_limit` per order (per supplier; 1 is the old behaviour). A return waits until the claim is decided, and a claim is still refused once a return exists (M7). Every check runs again under the order's lock, and the pricing must not have changed meanwhile (409 `RETURN_CHANGED`). |
| R2 | **Shortfall credits.** `kind = 'shortfall'`, reason `not_delivered`: goods that never arrived, with no pickup and no photos, up to what is **missing** (closed unsent, plus short at receipt) less earlier credits. The buyer asks (`/shortfall`), Ops ask, or the sweep opens one by itself once an order whose supplier closed the rest is delivered (`credit_closed_rest`, per buying business; marker `authorised_by = 'system:closed_rest'`), so the supplier is never paid for what it did not send. The system's and Ops' credits are authorised at once (the supplier's own closure, or Ops, is the evidence); a buyer's credit rests on the buyer's own receipt, so by default the supplier answers it first as in R3 (`credit_supplier_authorises`, per supplier, alone: `supplier_authorises` governs pickups only; silence authorises at the deadline). Once authorised it is received at once and refunded and credited as a return. A credit beside an open return or credit is refused (409 `RETURN_OPEN`). When credits cover every unit that never arrived and nothing at the site came damaged, was rejected or is still held (TD-10 opens the same `shortage` for those), the order's `shortage` exception closes by itself (`credit_clears_shortage`), so receiving's dispute (goods-receiving.md R10) frees the rest; otherwise Ops close it. Which credited units were closed unsent: the closed rest's credit is of closed units; a buyer's or Ops' credit is of units short at receipt first, then of closed ones (`closedCredited`), so the sweep credits the closed units a buyer's credit of short ones left. The sweep looks at each closure in turn: one looked at waits 15 minutes behind those not looked at yet (`credit_checked_at`), so orders needing no credit never hold back older ones. |
| R3 | **Authorised for pickup.** By default the platform's policy authorises at once (as before: the pickup is booked with the request). With `supplier_authorises` (per supplier) the pickup waits for the supplier's answer by `respond_by` (`response_hours`): **accept** books it; **refuse** needs a reason and opens Ops' exception `return_response` (first step `decide_return`), and the return waits. Unanswered at the deadline, it is authorised by **silence** (`silence_authorises`, default) or goes to Ops' exception. Ops **authorise** (the pickup is booked) or **reject** (withdrawn, the order delivered again and its dispute cleared) with a reason; who decided and why are kept on the return. Ops' exceptions on returns (`return_response`, `refund_failed`) are opened as `reported`, the system's too, so the derived board's sweep never clears them; `return_response` closes when the return is authorised (by Ops, the supplier late, or anyone), withdrawn (by Ops or the buyer) or its objection decided. A withdrawal checks again under the return's lock: a pickup booked since it was read is refused (409 `RETURN_CHANGED`, a second try cancels it), and Ops reject only a return still waiting (409 `RETURN_DECIDED`). The money stays disputed throughout. A return waiting for authorisation cannot be marked received (`RETURN_NOT_AUTHORISED`). |
| R4 | **Priced in parts, exactly.** A part is priced as the value of everything refunded so far with it less the value of what was refunded before it, each from the order's own line pricing (`refundLines`): taxable value, GST, levies and {Brand}'s promotion shares. Parts of a line therefore add up to exactly what was paid for it, never a paisa more, in any number of parts (property test); the first part is priced exactly as before. The freight with its GST comes back once, with the part after which nothing of the order is kept. The release reads every refunded return, credit and the claim merged by line (`mergeRefundLines`). |
| R5 | **Credit notes.** Each refunded return or credit gets the seller's own credit note against the original goods invoice (Payments' `creditNote`, key `credit` per return), for its lines and quantities with their taxable value, GST and levies, reason "Goods returned" or "Goods not delivered". Payments refuses a credit beyond what a line was invoiced or beyond what was refunded, so a credit note never exceeds either. |
| R6 | **Inspected at return.** With `inspection_hours` above 0 (per supplier) a return back with the seller waits for the supplier's inspection, or those hours, before its refund. The inspection states each returned line once, resaleable and damaged units adding up to what came back (`INSPECTION_INVALID`), once (`RETURN_INSPECTED`). Resaleable units go back on sale only when the supplier says `restock` (a stock adjustment on the line's offer, in the inspection's transaction; an untracked offer skips it); damaged units never. An **objection** (with a reason, before the refund is asked) opens Ops' exception and holds the refund until Ops decide the objection itself (`objection_decided_at`), even when Ops had authorised the pickup under R3; Ops' latest decision is the one in `ops_decision` and its note, every one audited. A replacement keeps its own stock sale and its own shipment (Q9); out of stock, a customer's return falls back to a refund (unchanged). |
| R7 | **Refund recovery.** The aggregator's `payments.refund.failed.v1` for a return being refunded moves it back to `received` with the failure counted and its code; the order's dispute is taken again at once (and by every sweep while it waits), so no release pays the supplier meanwhile. The sweep asks again under a **new key** (`refund-<n>`) after `refund_retry_minutes`, at most `refund_attempts` times; then Ops' exception `refund_failed` (first step `fix_refund`) opens and Ops ask again (`/refund/retry`); it closes by itself once the refund is made. A refund Payments refuses because the hold was already released (the supplier paid) is marked `PAID_OUT`, never asked again from the hold, and opens the same exception for Ops to recover from the supplier (§8). |
| R8 | **Budgets and agreements, once.** Budgets read, per order line, units refunded by returns and claims (no longer committed, no longer received) and units credited beyond those closed unsent (by R2's attribution: what was short at receipt), from the returns' state (`withReturnedUnits` over TD-10's receipts), so a unit counts once however often it is read. On a delivered budget basis those units take back their goods and goods' GST only: their share of the freight and extras stays counted until nothing of the order is kept, when R4 refunds the freight (purchasing.md B7). A settled refund gives a call-off's units back to its agreement by **absolute** count (closed unsent plus returned plus credited beyond the closed units), through TD-27's `restClosed`, so a repeat gives nothing (`release_agreement_units`, per buying business). A replacement gives nothing back. |

## 3. Data (`core_api`, migration `0184_returns_and_credits`)

`commerce_returns`: the one-per-order index replaced by `commerce_returns_open_uq` (one open
`return` or `shortfall` per order) and `commerce_returns_order_idx`; kind `shortfall`, reason
`not_delivered`; `authorised_at`, `authorised_as` (`policy`, `supplier`, `ops`, `silence`),
`authorised_by`; `respond_by`, `supplier_response` (`accept`, `refuse`), `supplier_responded_by`,
`supplier_responded_at`, `supplier_note`; `ops_decision` (`authorise`, `reject`), `decided_by`,
`decided_at`, `decision_note`; `inspect_by`, `inspection` (lines), `inspected_by`,
`inspected_at`, `inspection_note`, `objection`, `objection_decided_at`, `restocked`;
`refund_attempt`, `refund_failed_at`, `refund_failure_code`. The check rewritten (a shortfall has
no shipment and refunds; notes up to 500). `commerce_order_exceptions`: kinds `return_response`
and `refund_failed`. `commerce_order_dispatches`: `credit_checked_at` (a closure the sweep looked
at for its credit). Returns before the migration keep `authorised_at` null and `respond_by` null
and behave as before.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/checkouts/:id/orders/:orderId/returns` | the checkout's customer | Per line what may be returned or credited; every return and credit |
| `POST /v1/checkouts/:id/orders/:orderId/return` (existing) | the checkout's customer | R1. 422 `RETURN_QUANTITY_INVALID`, `RETURN_REASON_INVALID`; 409 `RETURN_LIMIT`, `RETURN_CHANGED`, `RETURN_OPEN` |
| `POST /v1/checkouts/:id/orders/:orderId/return/withdraw` (existing) | the checkout's customer | R3. 409 `RETURN_PICKED_UP`, `RETURN_CHANGED` |
| `POST /v1/checkouts/:id/orders/:orderId/shortfall` | the checkout's customer | R2: `lines`, `description`. 409 `RETURN_OPEN` |
| `GET /v1/orgs/:orgId/seller-orders/:id/returns` | `org:orders:read` | The seller's own order |
| `POST …/seller-orders/:id/returns/:returnId/response` | `org:orders:manage` | R3: `accept` or `refuse` with `note`. 409 `RETURN_ANSWERED`; 422 `NOTE_REQUIRED` |
| `POST …/seller-orders/:id/returns/:returnId/inspection` | `org:orders:manage` | R6: `lines`, `restock`, `objection`, `note`. 409 `RETURN_INSPECTED`, `RETURN_NOT_BACK`, `REFUND_UNDER_WAY`, `NOTHING_TO_INSPECT` |
| `GET /admin/seller-orders/:id/returns` | `commerce:read` | |
| `POST /admin/seller-orders/:id/returns/:returnId/decision` | `commerce:claims:resolve` | R3, R6: `authorise` or `reject` with `note`. 409 `RETURN_DECIDED` |
| `POST /admin/seller-orders/:id/returns/:returnId/refund/retry` | `commerce:claims:resolve` | R7. 409 `REFUND_NOT_FAILED`, `ORDER_RELEASED` |
| `POST /admin/seller-orders/:id/shortfall` | `commerce:claims:resolve` | R2: `lines`, `note` |

Another buyer's, seller's or business's order is absent (404). The buyer's and the seller's writes
are limited per person and hour (`writes_per_hour`). Audited: `commerce.return.requested`,
`.authorised`, `.supplier_accepted`, `.supplier_refused`, `.ops_authorised`, `.withdrawn`,
`.received`, `.inspected`, `.refunding`, `.refund_failed`, `.refund_retried`, `.paid_out`,
`.refunded`, `.settled`, with ids and counts, never notes. The seller-order and checkout views'
`return` is the open one, else the latest, with its `kind`. Staff and seller members' ids are left
out of a customer's data export.

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.returns.count_limit` | 10 | default, `party:<seller>` | R1 |
| `commerce.returns.supplier_authorises` | off | default, `party:<seller>` | R3 |
| `commerce.returns.response_hours` | 48 | default, `party:<seller>` | R3 |
| `commerce.returns.credit_supplier_authorises` | on | default, `party:<seller>` | R2 |
| `commerce.returns.silence_authorises` | on | default, `party:<seller>` | R3 |
| `commerce.returns.inspection_hours` | 0 | default, `party:<seller>` | R6 |
| `commerce.returns.credit_closed_rest` | on | default, `party:<buyer org>` | R2 |
| `commerce.returns.credit_clears_shortage` | on | default | R2 |
| `commerce.returns.refund_attempts` | 3 | default | R7 |
| `commerce.returns.refund_retry_minutes` | 60 | default | R7 |
| `commerce.returns.release_agreement_units` | on | default, `party:<buyer org>` | R8 |
| `commerce.returns.writes_per_hour` | 60 | default | Per person |

## 6. Screens

Buyer web (English, Hindi, Kannada; Hindi and Kannada machine drafts for review): the order page's
returns panel lists every return and credit with its state, who authorised it, the supplier's
answer and inspection, and the refund's attempts; asks a return of some lines and quantities
within what is left, and a credit of what never arrived. Seller Hub (English): on an order, the
returns with the buttons to accept or refuse a return waiting for it, and the inspection form.

## 7. Tests

`test/return-rules.test.ts` (rules; property tests: parts of a line add up to it exactly with
tier and seller discounts and {Brand}'s shares, never a negative part; budgets never below nothing)
and `test/commerce-returns-parts.test.ts` (a line in two parts, each credited, the freight once,
no more than is left; a supplier accepting, refusing to Ops who reject, and silent; inspection,
restock and an objection held for Ops; a failed refund held again and asked again under new keys,
then Ops'; a closed rest credited once by itself, closing the shortage; review fixes: Ops'
exceptions surviving the exceptions' sweep and closing with the return, an objection held after Ops
authorised the pickup, a withdrawal raced by the deadline, a closure looked at again, credits of
short units before the closed rest's; other buyers and sellers
refused). The existing returns tests run unchanged.

## 8. Left, and for the owner

- **Supplier already paid (Q-R1).** A refund the hold cannot make because the supplier was paid is
  Ops' exception; the money is not refunded automatically. Options: {Brand} refunds the buyer from
  its own money at once (Payments' platform refund, as samples' fees) and recovers from the
  supplier's next payouts, or the buyer waits for the supplier. Recovering from payouts is TD-12's
  payout reconciliation. Default today: Ops decide case by case.
- **Return window (Q-R2).** Returns and credits are asked until the release, as before. A longer
  window for a business's wrong goods would need Q-R1 first, since the supplier would be paid.
- **Ops' rejection (Q-R3).** One Ops member with the claims permission rejects a refused return,
  with a reason. Should it take two, as a claim's rejection does (SVC-8)?
- **Defaults (Q-R4).** Every default in §5; in particular whether suppliers should authorise
  returns by default for business buyers, and whether silence should authorise.
- **Refunds stuck from before TD-11 (known gap).** A return refund that failed before migration 0184
  stays `refunding`: R7 recovers only failures that arrive after it, and no exception opens for
  it. No backfill is built; such returns are found by query and settled with Payments by hand.
- **Not built:** a business's own receivers asking returns on its orders under the business (the
  placer asks on the checkout); the seller's own pickup booked by the seller; messages to the
  supplier when a return waits for its answer; an Ops screen for returns (the API is complete; the
  exception workspace shows them); an e2e test.
- **For the CA (Q-CA1, Q-CA2):** (1) a credit note is issued for a shortfall of goods never
  delivered against the invoice issued whole at the first part (GST rule 55(5)); confirm a credit
  note under s.34 is the right document rather than a revised invoice. (2) A credit note issued in
  parts for one line, each part's taxable value and GST worked out as the line's value up to the
  quantity less what earlier notes credited; confirm the rounding is acceptable for GSTR-1.
