# Goods receiving: partial dispatch, measured line receipts, quality holds, shortages and specification approval

**Status:** built (plan TD-10, 2026-11-13); waits for the batch gate with TD-27 and TD-14.
Source: the [direct-procurement roadmap](procurement-roadmap.md) row TD-10 and its three
acceptance extensions (sample/specification approval; receiving profiles and weighbridge tickets;
pending inspection and quarantine), the [TD-01 audit](procurement-journey-audit.md) §4.3
(receipts are the buying organisation's per-line records in Commerce, by a receiver role; site
stock is TD-26's separate ledger), [supplier-fulfilment.md](supplier-fulfilment.md) (TD-09: its
exceptions are reused for shortages and holds) and [purchasing.md](purchasing.md) §9 (TD-06).

## 1. Purpose and boundary

A contractor orders 100 bags; the supplier sends 60 today and 40 on Friday; the site counts 58 of
the first 60, three of them torn, and puts five aside because the shade looks wrong. Until now an
order was dispatched and delivered whole, the seller's proof of delivery stood for receipt, and the
buyer could only acknowledge the whole order or claim damage. TD-10 lets the seller send its own
delivery in parts, lets the buying side record what actually arrived of each part line by line,
keeps goods put aside out of the accepted quantity until someone who approves decides them, sends
every shortfall to Ops' exception workspace with an owner, holds the supplier's money while goods
are held or a shortfall is open, and lets a business hold back the bulk of a product until its
sample or specification is approved.

It does **not**: refund, replace, pick up or credit anything (TD-11: a shortfall is resolved by Ops
through the existing claim and return paths); show payment status (TD-12); keep budgets (TD-14,
which reads §6); match invoices (TD-15); judge vehicles or record pickup handover (TD-19); keep
site stock (TD-26: it is fed from accepted quantities later). A seller's proof of delivery and the
carrier's OTP stay logistics evidence: they accept nothing.

## 2. Decisions

| # | Decision |
|---|---|
| R1 | **Parts of the seller's own delivery.** `commerce_order_dispatches` (`odp_`): a part carries lines and whole quantities, each no more than is left to send, and the batch, lot or shade the seller says it sent. Only orders the seller delivers itself (`deliveryMode = 'seller'`) are sent in parts; the carrier's orders stay one shipment (Logistics books one per order). The first part moves the order to `dispatched` in the same transaction (its tax invoice issued whole, as GST rule 55(5) allows for supply in lots; the e-way bill as for the whole order); a later part above the threshold must carry its own e-way bill's number. Each part needs an `Idempotency-Key`: a replay returns it, the same key with another body is refused. A switch per supplier (`commerce.receiving.parts_enabled`, scope `party:<seller org>`) and a limit (`max_parts`). An order sent whole keeps the existing steps; one sent in parts refuses the whole-order `deliver` step (`DISPATCHED_IN_PARTS`). |
| R2 | **Delivered with its last part.** Each part's delivery is proved by the seller's own photos (never used for another part) and who took it. The order moves to `delivered` (and its release is scheduled) only when every unit was sent or closed and every part delivered. The seller may **close the rest** once some was sent: one closure per order records what will not be sent and why, and opens a `shortage` (R5). |
| R3 | **Receipts are the buying side's, per delivery and line.** `commerce_goods_receipts` (`grn_`): for a part (or for an order sent whole), every line it carried is stated: counted, accepted, damaged, rejected and held (adding up to counted), with short and excess worked out against what was sent; batch, shade, calibre and a certificate's issuer and number (kept unverified). The receiver is recorded by id, with when the goods arrived (after they left, not in the future) and their own photos. A person receives their own order (`/v1/checkouts/…`); a business's order is received under the business by `org:purchases:receive` (owners and the new `receiver` role); its members read. One first receipt per part (`RECEIPT_EXISTS`); an `Idempotency-Key` replays. A line never accepts more than it ordered across receipts (`OVER_ORDERED`). Every write locks the order and validates again under the lock. |
| R4 | **A correction is a version.** A new row naming the version it replaces, with its reason; the replaced one stays as written (a trigger refuses any update or delete). Only current versions count. A version is replaced once (`RECEIPT_SUPERSEDED` for a stale one); a receipt has at most `versions_limit` versions; held goods already decided cannot be taken back (`HELD_DECIDED`), and goods an inspector released from this receipt still count against what the corrected version may accept (`OVER_ORDERED`). |
| R5 | **Shortfalls go to Ops.** Anything short, damaged or rejected at receipt, rejected at inspection, or closed unsent opens TD-09's exception of the new kind `shortage` (first step `agree_shortfall`): an owner at Ops, deadlines, escalation, a history and closure with evidence, all as TD-09. The supplier sees it on its order. What the supplier still owes is each line's `open` quantity (§6). Ops close it once the supplier sent the rest, a claim or return was raised (its own dispute then holds the money), or the buyer accepted the shortfall. |
| R6 | **Measured receipts, never a guessed conversion.** How a category is received is a setting (`commerce.receiving.profile`, scope `category:<id>`): `count`, `weight` (weighbridge or scale), `length` (tape) or `volume`. A measured line needs its measurement in that profile's methods and units; a weighing has gross, tare and net (net = gross − tare, three decimals), and a weighbridge its ticket's number and time (after the goods left, before it was recorded) and source. Steel's grade, diameter and length and an aggregate's agreed basis are recorded as stated. Where the measurement and the selling unit are the same quantity (kg/t for `KGS`, m for `MTR`, l/m³ for `LTR`, a count for counted units), no more may be counted than was measured plus the category's tolerance (`tolerance_bps`, default 0); otherwise the measurement is evidence only. A ticket already quoted by another receipt of the same supplier cannot prove accepted goods (`TICKET_REUSED`): they are held instead. |
| R7 | **Held goods wait for an inspector.** Held quantity is neither accepted nor rejected; the order's `quality_hold` exception (first step `await_inspection`) stays open while any is held. Someone who approves (`org:purchases:approve`; the customer on their own order) accepts or rejects a quantity of a line with what was checked (and whether the certificate was checked), never more than is held, once per call; each decision is kept as written. Nothing held counts as accepted (and so it never reaches TD-26's available stock). |
| R8 | **What each line received.** Per order line: ordered, dispatched (or the whole order once it left whole), not shipped, counted, accepted (at receipt plus released by inspection), damaged, rejected, held, short, excess and `open` = ordered − not shipped − accepted − held. A 60-bag receipt of a 100-bag order shows 60 accepted and 40 open; a correction replaces, never adds. |
| R9 | **Sample and specification approval before the bulk.** `commerce_spec_approvals` (`spe_`): a business asks (`org:purchases:prepare`) that a variant, for a BOQ row and a site or every site, be approved from its sample (a sample order bought by the business or the requester) or its specification (revision, text, the requester's photos), optionally in one batch. One who approves (`org:purchases:approve`) decides: approved, rejected (with a reason) or revision required (with a reason); not their own request unless `commerce.specs.self_decide`. The latest request for a line's variant at its site decides: while it is not approved, the seller's goods do not leave (a part or whole dispatch, a pickup; a carrier's order is not accepted, since accepting books its pickup) (`SPEC_NOT_APPROVED`); a part must carry the approved batch. A line buying another variant than the one approved for its BOQ row is a substitute and waits for its own approval (`commerce.specs.substitution_voids`). At receipt, goods of another batch, or of a line not approved, cannot be accepted (`SPEC_MISMATCH`): they are held or rejected. No request, no gate. An approval is the business's judgement of a sample: it does not certify structural suitability. |
| R10 | **The supplier's money waits.** While an order has held goods or an open `shortage`, its hold carries receiving's own dispute (`receiving:<order id>`) at Payments, beside a claim's; Payments releases nothing while any dispute is open. The dispute is taken **before** the write that needs it commits and recorded at once (`commerce_order_receiving`); Payments down refuses the write (503 `PAYMENTS_UNAVAILABLE`) rather than leave goods unaccepted while the supplier could be paid. It is cleared after the decision that ends it commits, and the sweep brings every order's dispute in line (a shortage Ops closed frees it; a dispute that failed is taken again). A hold already paid out or refunded in full is noted (`released_before`): nothing is left to stop, and the shortage's note says so; a hold Payments cannot dispute for another reason (a refund under way, which may fail back to held) is tried again by the sweep. **One at a time and never lost** (review H1, H3, M1): every change to an order's dispute takes the order's money lock (an advisory lock) and re-reads the order there; a writer records its intent before asking Payments, and nobody clears the dispute while another writer's intent is fresh (10 minutes); an intent left behind counts as a dispute that may be open, so the sweep clears or keeps it. The sweep stamps every row it reads and takes those never or least recently read first; Ops closing a shortage or hold frees the money at once. **A claim or return takes over** (M3): while the order is in a claim or a customer's return holds it, that dispute holds the money and receiving's gives way (cleared before the return's refund, which Payments would otherwise refuse); it comes back if a shortage or hold is still open afterwards. Payments releases a hold whole, so a hold on part of an order keeps the whole order's money; releasing the accepted part early is TD-12/TD-16's. A business can switch this off (`commerce.receiving.holds_money`, scope `party:<org>`). |

## 3. Data model (`core_api`, migration `0180_goods_receiving`)

- `commerce_order_dispatches`: `id` (`odp_`), `order_id`, `seller_org_id`, `seq`, `kind` `shipment` | `closure`, `lines` (lineNo, quantity, batch), `vehicle_number`, `eway_bill_number`, `reason` (a closure's), `request_key`/`request_hash`, `created_by`/`created_at`, `delivered_at`/`delivered_by`, `proof_photo_ids`, `received_by` (personal data: erased with the customer), `version`. One closure per order.
- `commerce_goods_receipts` (append-only): `id` (`grn_`), `order_id`, `dispatch_id`, `root_id`, `version`, `supersedes_id` (unique), `buyer_org_id`, `seller_org_id`, `recorded_by`, `received_at`, `recorded_at`, `lines` (R3), `photo_ids`, `correction_reason`, `request_key`/`request_hash`. One version 1 per part (or per whole order).
- `commerce_receipt_inspections` (append-only): `id` (`gri_`), `receipt_root_id`, `order_id`, `line_no`, `decision` `accept` | `reject`, `quantity`, `note`, `certificate_checked`, `photo_ids`, `decided_by`, `decided_at`, `request_key`/`request_hash` (an `Idempotency-Key` is required; a decision sent twice is made once).
- `commerce_order_receiving`: `order_id`, `dispute_open`, `disputed_at`, `cleared_at`, `released_before`, `tried_at`, `pending_token`/`pending_at` (a writer's intent), `checked_at` (the sweep's last read).
- `commerce_spec_approvals`: `id` (`spe_`), `buyer_org_id`, `procurement_context_id`, `variant_id`, `boq_import_id`/`boq_row_no`, `spec_revision`, `specification`, `batch`, `sample_order_id`, `attachment_ids`, `status`, who and when requested and decided, `decision_note`, `version`.
- `commerce_order_exceptions`: kinds `shortage` and `quality_hold` added to its check.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/seller-orders/:id/receiving` | `org:orders:read` | Lines (R8), parts, receipts (quantities and decisions; never who received or their photos), money held |
| `POST …/seller-orders/:id/parts` · `/parts/close` · `/parts/:dispatchId/delivered` | `org:orders:manage` | R1, R2. 409 `PLATFORM_DELIVERY`, `PARTS_OFF`, `PARTS_LIMIT`, `ORDER_CLOSED`, `DISPATCHED_WHOLE`, `NOTHING_LEFT`, `SPEC_NOT_APPROVED`; 422 `PART_INVALID`, `EWAY_BILL_REQUIRED`, `IDEMPOTENCY_KEY_REQUIRED`, `PROOF_PHOTOS_INVALID` |
| `GET /v1/checkouts/:id/orders/:orderId/receiving`; `POST …/receipts` · `…/receipts/:receiptId/corrections` · `…/inspections` | the checkout's customer, a personal order only (`BUSINESS_ORDER` otherwise) | R3, R4, R7 |
| `GET /v1/orgs/:orgId/receiving/:orderId` | `org:purchases:read` | The business's order; another business's is 404 |
| `POST /v1/orgs/:orgId/receiving/:orderId/receipts` · `…/receipts/:receiptId/corrections` | `org:purchases:receive` | R3, R4. 409 `RECEIPT_EXISTS`, `RECEIPT_SUPERSEDED`, `RECEIPT_VERSIONS`; 422 `RECEIPT_INVALID`, `DISPATCH_REQUIRED`, `RECEIVED_AT_INVALID`, `MEASURE_*`, `TICKET_*`, `OVER_ORDERED`, `SPEC_MISMATCH`, `HELD_DECIDED`; 503 `PAYMENTS_UNAVAILABLE` |
| `POST /v1/orgs/:orgId/receiving/:orderId/receipts/:receiptId/inspections` | `org:purchases:approve` | R7. 409 `NOT_HELD` |
| `GET /v1/orgs/:orgId/receipts?batch=` | `org:purchases:read` | The business's current receipts naming a batch: to trace a suspect batch |
| `GET` · `POST /v1/orgs/:orgId/spec-approvals`, `GET …/:approvalId`, `POST …/:approvalId/decision` · `/withdraw` | read · prepare, read, approve · prepare | R9. 403 `SELF_DECISION`; 409 `SPEC_DECIDED`, `SPEC_LIMIT`; 422 `SPEC_INVALID` |

Writes are limited per person and hour (`commerce.receiving.writes_per_hour`). Audited:
`commerce.seller_order.part_dispatched|part_delivered|rest_closed`,
`commerce.goods_receipt.recorded|corrected|inspected|money_freed`,
`commerce.spec_approval.requested|approved|rejected|revision_required|withdrawn`, and TD-09's
exception actions. The sweep runs in Commerce's sweep.

## 5. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.receiving.parts_enabled` | on | default, `party:<seller>` | Sending in parts |
| `commerce.receiving.max_parts` | 20 | default | Parts per order |
| `commerce.receiving.profile` | `count` | default, `category:<id>` | R6 |
| `commerce.receiving.tolerance_bps` | 0 | default, `category:<id>` | R6 |
| `commerce.receiving.holds_money` | on | default, `party:<buyer org>` | R10 |
| `commerce.receiving.versions_limit` | 10 | default | R4 |
| `commerce.receiving.writes_per_hour` | 120 | default | Per person |
| `commerce.specs.enabled` | on | default, `party:<buyer org>` | R9 |
| `commerce.specs.substitution_voids` | on | default, `party:<buyer org>` | R9 |
| `commerce.specs.self_decide` | off | default, `party:<buyer org>` | R9 |
| `commerce.specs.pending_limit` | 100 | default | Undecided requests per business |

## 6. The read for budgets and matching (TD-14, TD-15)

`commerce.receiving.lineTotals(orderIds: string[]): Promise<Map<orderId, LineReceived[]>>`
(core-api, Commerce's composition; type `receivingRules.LineReceived`). Per seller order and line:
`lineNo`, `variantId`, `unit`, `ordered`, `dispatched`, `notShipped`, `counted`, `accepted`,
`damaged`, `rejected`, `held`, `short`, `excess`, `open`. **Quantity received and accepted per
order line is `accepted`**: current receipt versions only, plus inspection releases, minus nothing
else; held goods are not in it. Prices are the order line's own (`materials_orders.lines`:
`taxablePaise`, `quantity`): delivered value is the caller's `accepted × line price`, worked out
with the caller's own rounding. It reads each order with four queries: callers pass a page of
orders, not a whole history. Unknown ids are left out. Batch 10: it takes the caller's connection
(`lineTotals(orderIds, exec)`), so budgets read it under their site's lock without a second one;
budgets count a line's `accepted` as received and its `notShipped` as no longer committed
(purchasing.md B3, B4). Closing the rest tells Commerce in its transaction (`onRestClosed`): a
call-off gives the closed units back to its agreement once (rate-agreements.md §7). Once a part
has left, Ops and the system cannot cancel the order whole (409 `ORDER_SENT_IN_PARTS`): the rest
is closed, and what arrived is settled by a claim or a return.

## 7. Screens

- **Web** (en, hi, kn): on a person's order page, "What arrived" for each seller's part once
  something left: the lines, each delivery, a form per delivery not yet received (counted,
  damaged, rejected, held, batch, a weighbridge ticket) and held goods to decide. A business's
  `/account/purchases/receiving/[orderId]?for=` (linked from its purchase order) for its
  receivers and owners; `/account/purchases/specs?for=` lists its specification requests for an
  owner to decide.
- **Seller Hub** (English): on an order it delivers itself, "Parts and what the buyer received":
  send a part (quantities, batch, vehicle, e-way bill), prove a part's delivery, close the rest.

## 8. Owner to confirm, and left for later (explicit)

1. **Every default in §5**, and the receiver role (TD-01 audit §4.3: "owner to confirm only the
   receiver role"). Inspection is by those who approve purchases (owners); a separate inspector
   role was not added.
2. **Releasing the accepted part early.** Payments releases a hold whole, so a hold or shortage on
   part of an order keeps the whole order's money (R10). Paying the accepted part first needs a
   partial release (TD-12/TD-16).
3. **Shortfall money.** Closing a shortage frees the money; refunding or crediting the short part
   is the existing claim or return path (TD-11 deepens it). Ops must not close a shortage before
   one of those, or the buyer's acceptance of it.
4. **The carrier's orders are not split** (one Logistics shipment per order); parts are for the
   seller's own deliveries. A carrier's split consignment is TD-19/TD-24's.
5. **The invoice is issued whole at the first part** (GST rule 55(5), supply in lots). The first
   part's e-way bill, when one is generated, is generated for the **whole order** with the first
   part's vehicle (`work.ts`'s dispatch); later parts carry no delivery challan and no e-way bill
   of their own unless the seller types one in (required only above the threshold). Generating
   e-way bills per part is not built; ~~issuing delivery challans~~ is (FG-14, [own-delivery.md](own-delivery.md) C1–C4). **The CA must confirm this
   before the pilot.**
6. **A platform order waiting for specification approval is not accepted**: if it waits past the
   acceptance deadline it lapses as any unaccepted order. Owner to choose whether to extend the
   deadline instead.
7. **Not built:** a web form for corrections (the API is complete); a web form to ask for a
   specification approval (the API is complete; the page lists and decides); PDF certificates
   (attachments are the requester's photos; a certificate is typed and stays unverified until an
   inspector checks it); offline receipt drafts (TD-26); messages to the buyer or supplier about
   parts and receipts; an Ops view of receipts beyond the exception workspace; no e2e test.
8. **Erasure:** who took a part (the seller's words) is erased with the customer. Receipts and
   inspections keep the receiver and inspector by id and their words about the goods (a correction's
   reason, an inspection's note), as a supplier's delay reason is kept (supplier-fulfilment.md §7
   item 10).

## 9. Tests

- `services/core-api/test/receiving-rules.test.ts` (pure): parts against what is left, closing
  the rest, a part's value; measurements (arithmetic, tickets, methods, conversions without
  guesses); receipt lines (adding up, every line stated, over-ordered, spec mismatch, held already
  decided, measured within tolerance); line totals across parts, versions and decisions; the
  specification verdict (own variant, site, substitution, batch).
- `services/core-api/test/goods-receiving.test.ts`: 100 sent as 60 then 40, received by part and
  never counted whole, a replayed and a mismatched part, another seller and another buyer refused,
  delivered with the last part, a correction as a version and a stale one refused, the shortage
  closed by Ops freeing the money; the rest closed into a shortage; an order sent whole; held goods
  decided by an approver only, no more than held, the money held until the shortage closes and
  released after; Payments down; a weighed category's ticket that must add up and is never reused;
  a specification approval holding back part and whole dispatch, decided by an approver, the batch
  enforced at dispatch and receipt, traced by batch; self-decision refused unless allowed; the
  shortage on Ops' board.
- `services/identity/test/roles.test.ts`: the receive permission and the receiver role.
- `apps/web/test/receiving.test.ts`, `apps/seller/test/receiving.test.ts`: the forms' readers, what
  each page offers, the notices.
