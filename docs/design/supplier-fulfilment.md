# Supplier fulfilment, site logistics and exception ownership

**Status:** built (plan TD-09, 2026-11-12); waits for the batch gate. Source: the
[direct-procurement roadmap](procurement-roadmap.md) row TD-09 and its exception-workspace
extension (owner, 2026-11-01), the [TD-01 audit](procurement-journey-audit.md) §3,
[marketplace-orders.md](marketplace-orders.md) §3 and §4, [marketplace-operations.md](marketplace-operations.md)
§4.1 (Ops' derived exceptions, M5), [logistics.md](logistics.md) (freight, vehicle classes) and
[rfqs.md](rfqs.md) §10 (unloading left for TD-09).

## 1. Purpose and boundary

A contractor's order goes wrong at the site, not in the cart: nobody to unload, a vehicle that
cannot reach the gate, a supplier a day late, a driver who found the site locked. TD-09 records
what a site says of its own logistics and uses it when freight is quoted; explains each
consignment's freight before payment and keeps what was agreed; gives the supplier one work queue;
lets it report a delay or a failed attempt, each told to the buyer once; lets it ask for a charge
beyond what was agreed, owed only once the buyer approves; and gives every order's trouble one
accountable owner at Ops with a next step, deadlines, escalation and a history kept as written.

It does **not**: move an order (accept, dispatch, deliver and cancel stay
[marketplace-orders.md](marketplace-orders.md)'s routes); re-implement a purchase order's
acknowledgment (TD-06: the queue only shows whether one is owed); split a delivery or record line
receipts (TD-10); decide vehicle suitability or block an order on it (TD-19: here a mismatch is
shown, never refused); collect an approved extra's money (§7); restrict or suspend a supplier
(Network's, by a person).

## 2. Decisions

| # | Decision |
|---|---|
| F1 | **A site's facts are kept with its address.** `commerce_site_facts`, keyed by the address's id in Identity: who unloads (`buyer`: the buyer's own people; `supplier`: whoever delivers), the floor and lift (`none`, `passenger`, `goods`), the largest vehicle that reaches it (Logistics' classes), delivery hours (IST, both or neither) and instructions (500 characters). A person sets their own address's facts; a business's are read by its members (`org:purchases:read`) and set by those who prepare its purchases (`org:purchases:prepare`). Another's address is 404. A change names the version read (409 `SITE_FACTS_CHANGED`). No contact is kept here: the site contact and its phone stay with the checkout (personal data). The instructions are the buyer's words: audited by length only, deleted with the person's own sites on erasure. |
| F2 | **Freight is explained before payment.** Every consignment of a cart priced for a site carries `freight`: the carriage (Logistics' quote), the unloading in it, the GST on both, and how unloading stands: `included` (a platform delivery to a site whose supplier unloads: charged and shown apart), `buyer` (the buyer's people unload), `not_stated` (the site has no facts: left out and said so), `not_offered` (the setting is off), `with_seller` (the seller delivers itself: nothing charged here), `collected` (store pickup). It also says the vehicle the carrier sends and whether it reaches the site (`vehicleFits`; null when the site has not said). Separate origins stay separate consignments, each with its own totals (TD-06's cart). The unloading charge is `base + per 100 kg started`, plus a share per storey carried by hand (none with a goods lift), in whole paise half-up; GST at the freight's rate. A site without facts, or whose buyer unloads, pays exactly the carrier's freight as before. |
| F3 | **What was agreed is frozen.** At placement, in the checkout's transaction, each seller order gets a `commerce_order_fulfilment` row: the explanation as shown and the site's facts it was quoted for. Nothing rewrites them: a later change to the site's facts, the rates or the carrier's price changes no placed order. The carrier is told the frozen facts in its delivery note at booking. The unloading is never in the carrier's own rate, so the acceptance check of "the carrier's rate moved" compares without it. |
| F4 | **One work queue for the supplier.** `GET /v1/orgs/:orgId/seller-orders/queue`: its paid, accepted and dispatched shop orders, each with its steps now (`accept`, `acknowledge` when its purchase order has an unacknowledged revision, `pack`, then `dispatch` / `hand_over` / `ready_for_pickup` by who carries it, then `deliver` / `await_collection` / `in_transit`), when it falls due (the acceptance deadline, else the end of the promised day), whether it is late (inside the acceptance warning, or past the promise), the date wanted, the site's facts and its open exceptions; counts by step. Organisation-scoped: another seller's order never shows. |
| F5 | **The supplier reports, the promise stays.** `packed` (an accepted order; once). `delay`: the date it now expects (after the promise, within the promise limit) and why; the order's promised date is **not** moved, so it stays late against the original promise (TD-18 measures against it). `delivery-attempt`: its own delivery, dispatched, found nobody or failed otherwise (a carrier's attempts are the carrier's). A delay or a failed attempt opens an exception (F7) and tells the buyer; the same report again changes nothing. |
| F6 | **Later extras are approved explicitly.** A supplier may ask for a charge beyond what was agreed (unloading, waiting, redelivery, access, other), before GST, with its reason, on an accepted, dispatched or delivered order, within a limit and a count per order. The buyer is told and approves or declines; the supplier may withdraw a proposal. Decided once; an extra is approved only while its order is still accepted, dispatched or delivered (declining and withdrawing are always allowed). **Approval records consent only**: the order's amounts, hold and invoices do not change, and nothing is collected here (§7). |
| F7 | **Every trouble is one stored exception.** `commerce_order_exceptions`: an order, a kind, an occurrence. The sweep opens one for each kind Ops' derived board finds (`acceptance_due`, `late`, `delivery_failed`, `proof_pending`, `pickup_unconfirmed`, `returned_to_seller`, `damage`, `return_stuck`) and for each order its supplier declined, cancelled or let lapse (`supplier_cancelled`); a supplier's report opens `supplier_delay`, `recipient_unavailable` or `delivery_failed`. One open per order and kind (a partial unique index: a sweep run twice or on two servers opens one). A derived kind no longer found is closed by the system as `cleared` (not when the board was partial or full); a report is cleared when its order is delivered, in a claim or return, or cancelled; `supplier_cancelled` waits for a person. A kind found again opens a new occurrence only if it began after the last one closed, so what a person closed is not reopened by the same trouble. Each has a first next step by kind. The buyer is told once when `supplier_delay`, `delivery_failed` or `recipient_unavailable` opens (and again when a delay's date moves). |
| F8 | **An accountable owner, a next step, deadlines, escalation.** An exception opens unowned with a response deadline and a resolve deadline from its opening (settings). Staff with `commerce:manage` take it or give it to another; changing hands needs the reason. Only its owner answers (the next step, a note, when it falls due) and closes it. The sweep escalates once when the response deadline passes unanswered (`unassigned` when nobody has it, `no_response` when its owner is silent) and once more when it is still open past the resolve deadline (`unresolved`); escalated ones head the board. An exception the sweep cannot open (other than a clash with another server) does not stop the others; the sweep then fails with the order and kind, so a failure that repeats is seen in the job's errors. |
| F9 | **History kept, closure with evidence, failed notices shown.** Every step (opened, assigned, reassigned, responded, escalated, buyer notified, notice failed, resolved) is a row of `commerce_order_exception_actions` with who and when; a trigger refuses any update or delete. Closing needs a resolution a person may give and evidence in words (10 to 1,000 characters). When Communications cannot deliver the buyer's notice on a channel, its `comms.delivery.failed.v1` (now naming the event it was sent for) marks the exception and adds a history line, so Ops see the buyer was not reached; the failure is matched to the notice by the history's own event id, so an earlier notice's failure (a delay whose date moved since) shows too. Communications publishes that event, so its own routes carry it to core-api (`scripts/event-routes.ts`, Terraform). |
| F10 | **A supplier's failings are counted for review, never acted on.** Each exception shows its supplier's own failings in the review window (`late`, `supplier_delay`, `supplier_cancelled`; distinct orders, so one order delayed and then late counts once) and whether they reach the threshold. `acceptance_due` is not a failing: it opens inside the warning, before the deadline; an acceptance that lapses is counted by `supplier_cancelled`. Nothing is restricted, suspended or decided from the count: a person does that in Network. |

## 3. Data model (`core_api`, migration `0179_supplier_fulfilment`)

- `commerce_site_facts`: `address_id` (PK), `owner_kind` `user` | `org`, `owner_id`, `unloading_by`, `floor`, `lift`, `largest_vehicle`, `hours_from`, `hours_to`, `instructions`, `version`, `updated_by`, timestamps.
- `commerce_order_fulfilment`: `order_id` (PK, the seller order), `seller_org_id`, `freight` (the frozen explanation), `site` (the frozen facts), `packed_at`/`packed_by`, `expected_date`, `delay_reason`, `delayed_at`/`delayed_by`. An order placed before this migration gets its row on first use, from its own figures.
- `commerce_order_extras` (`oxc_`): `order_id`, `seller_org_id`, `customer_id`, `kind`, `amount_paise` (before GST), `reason`, `status` `proposed` | `approved` | `declined` | `withdrawn`, who and when.
- `commerce_order_exceptions` (`oex_`): `order_id`, `seller_org_id`, `kind`, `occurrence`, `source` `derived` | `reported`, `status`, `since`, `shipment_id`, `note`, `owner_id`, `assigned_at`, `next_step`, `next_step_note`, `next_step_due`, `responded_at`, `respond_by`, `resolve_by`, `escalation_level` 0 to 2 with its time and reason, `notice_event_id`, `notice_failed_at`, `resolution`, `evidence`, `resolved_by`, `resolved_at`.
- `commerce_order_exception_actions`: (`exception_id`, `seq`) PK, `action`, `actor_type`, `actor_id`, `detail`, `at`. Append-only (trigger).

Ops' derived board and its notes (marketplace-operations.md M5) stay as they are; the board's rows gain each kind's own start time.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET` · `PUT /v1/addresses/:addressId/site-facts` | the signed-in person, their own address | F1 |
| `GET` · `PUT /v1/orgs/:orgId/addresses/:addressId/site-facts` | `org:purchases:read` · `org:purchases:prepare`, active organisation | F1, a business's site |
| `GET /v1/cart` (and every priced cart) | as before | each consignment's `freight` (F2) |
| `GET /v1/orgs/:orgId/seller-orders/queue` | `org:orders:read` | F4 |
| `GET /v1/orgs/:orgId/seller-orders/:id/fulfilment` | `org:orders:read` | The site, how the goods are handled (never the buyer's freight money), packing, the delay, extras, open exceptions (what and what happens next; never Ops' people) |
| `POST …/seller-orders/:id/packed` · `/delay` · `/delivery-attempt` · `/extras` · `/extras/:extraId/withdraw` | `org:orders:manage` | F5, F6. 409 `ORDER_INVALID_STATE`, `PLATFORM_DELIVERY`, `EXTRA_LIMIT`, `EXTRA_DECIDED`; 422 `DATE_INVALID`, `REASON_INVALID`, `EXTRA_INVALID` |
| `GET /v1/checkouts/:id/orders/:orderId/fulfilment` | the checkout's customer | The frozen freight and site, the delay, the troubles the buyer was told of, extras (not withdrawn ones) |
| `POST /v1/checkouts/:id/orders/:orderId/extras/:extraId/approve` · `/decline` | the checkout's customer | F6 |
| `GET /admin/order-exceptions` · `/:id` | `commerce:read` | The workspace: by status, owner (`mine`, `unassigned`), escalated, order, kind; one with its history. Staff scoped to cities see theirs only |
| `POST /admin/order-exceptions/:id/take` · `/assign` · `/respond` · `/resolve` | `commerce:manage` | F8, F9. 403 `NOT_EXCEPTION_OWNER`; 409 `EXCEPTION_CLOSED`; 422 `REASON_REQUIRED`, `EVIDENCE_REQUIRED` |

Writes by one person are limited per hour (`commerce.fulfilment.changes_per_hour`). The sweep runs
in Commerce's sweep. Events: `commerce.seller_order.trouble_raised.v1` and
`commerce.seller_order.extra_proposed.v1` (to the buyer through Communications: templates
`marketplace.order_delayed`, `marketplace.delivery_attempt_failed`, `marketplace.order_extra_proposed`,
en, hi, kn); `comms.delivery.failed.v1` gains `sourceEventId` and is routed to core-api. Audited:
`commerce.site_facts.set`, `commerce.seller_order.packed|delayed|attempt_failed|extra_*`,
`commerce.order_exception.opened|assigned|reassigned|responded|escalated|resolved`.

## 5. Settings (owner to confirm each)

| Key | Default | |
|---|---|---|
| `commerce.site.max_floor` · `max_instructions` | 60 · 500 | What a site may state |
| `commerce.freight.unloading.enabled` | on | Off: unloading is never included |
| `commerce.freight.unloading.base_paise` | ₹150 | Per consignment, before GST |
| `commerce.freight.unloading.per_100kg_paise` | ₹40 | Per started 100 kg |
| `commerce.freight.unloading.floor_bps` | 25% | Added per storey carried by hand |
| `commerce.extras.max_paise` · `per_order_limit` | ₹25,000 · 5 | An extra charge's limit and count |
| `ops.exceptions.respond_hours` · `resolve_hours` | 4 · 48 | Deadlines from an exception's opening |
| `ops.exceptions.review_window_days` · `review_threshold` | 30 · 3 | A supplier's failings for review |
| `commerce.fulfilment.changes_per_hour` | 120 | Per person |

The acceptance warning (`ops.exceptions.acceptance_warning_hours`) and the promise limit
(`commerce.orders.max_promise_days`) are the existing ones.

## 6. Screens

- **Seller Hub** (English): `/queue`, the work queue by group with due dates, site and open exceptions; on an order, "Site and fulfilment": the site's facts and handling, what is open with our team, mark as packed, report a delay, report a failed attempt, extra charges (ask, withdraw).
- **Web** (en, hi, kn): `/account/addresses/[id]/site`, the site details form, linked from each address; checkout shows each consignment's freight note (what unloading comes to, or why it is left out, and a vehicle too large for the site); an order's page shows each part's delay, failed attempts and extra charges to approve or decline.

## 7. Owner to confirm, and left for later (explicit)

1. **The unloading rates and every default in §5** (invented conservative figures), and whether unloading is charged by the platform's carrier at all before a logistics partner is chosen (logistics.md Q1). With the setting off nothing changes from today.
2. **Collecting an approved extra.** Approval is recorded and audited; the money is not taken. It belongs with TD-12 (payment visibility) or TD-16 (partial payments): a second payment against the order, its invoice line and the seller's payout.
3. **Who approves an extra for a business:** the member who placed the checkout only. An approval rule by amount (TD-05's policy) is not applied to extras yet.
4. **Who may own an exception:** any user id is accepted on `assign`; a non-staff or absent assignee cannot answer and the exception escalates (F8). Checking the assignee against Identity's staff directory needs a port.
5. **No message to Ops on escalation**: escalated exceptions head the board; a staff notification (as the CRM's SLA breach) is not sent.
6. **Ops' screen** for the workspace is not built: the API is complete, the existing exceptions board shows the derived kinds. The Ops console page (list, take, respond, resolve, history) comes with the UI screens.
7. **A business's site details screen** (the API is built; the web form is for a person's own addresses) and the freight note on the cart page (it is on checkout).
8. **Vehicle fit is shown, not enforced** (TD-19); site hours are passed to the carrier as words, not as a delivery slot (logistics.md Q9). TD-19 checks it by weight, volume and length, at checkout and before a supplier's vehicle leaves, warning or refusing per setting ([handover.md](handover.md) V6–V8).
9. Partial dispatch and closing unshipped quantities of one order: built by TD-10 ([goods-receiving.md](goods-receiving.md) R1, R2, R5) for the seller's own deliveries; a closed rest opens a `shortage` exception here.
10. Erasure: a person's own sites' facts are deleted; the frozen instructions go from their own orders and from another's order delivered to their site; the note they wrote deciding an extra is cleared. A supplier's delay reason and an extra's reason are the supplier's words about goods and are kept.
11. **Repeated delay notices.** A supplier who keeps moving a delay's date tells the buyer each time, bounded only by the per-person hourly limit (`commerce.fulfilment.changes_per_hour`); a cap per order or a quiet period needs its own setting.
12. **The facts' owner at quote time.** Pricing reads a site's facts by the address alone: it has no owner in hand on every path (a vendor's purchase for a job is priced at the homeowner's address). The facts can only have been written by the address's owner (F1) and Identity never moves an address between owners; should that change, the owner must be passed with the site.

## 8. Tests

- `services/core-api/test/fulfilment-rules.test.ts` (pure): a site's facts and their limits, the vehicle fit, the carrier's note, the unloading charge and each way freight is explained, the supplier's steps by state and carrier, an extra's bounds, deadlines, each escalation, recurrence, closure.
- `services/core-api/test/supplier-fulfilment.test.ts`: site facts set by their owner only (another person, a seller, another business, a business member who only reads), stale and invalid changes; unloading added only when the site's supplier unloads, in the cart's totals, frozen at placement and unchanged by a later edit, told to the carrier, never seen as money by the seller, no false freight difference; the queue's steps, lateness and purchase-order state, another seller refused; a delay keeping the promise and telling the buyer once per date; a failed own-delivery attempt, once, cleared on delivery; extras approved once by the buyer only, bounded and counted; exceptions opened once per kind, cleared when they end, owned, answered and closed with evidence by the owner only, reassigned with a reason, the history immutable; a missed response with nobody assigned, a silent owner, and a missed resolution; a failed buyer notice shown; a supplier's failings counted; sellers, buyers and another city's staff refused.
- `services/comms/test/units.test.ts`: the three messages routed to the buyer.
- `apps/seller/test/fulfilment.test.ts`, `apps/web/test/fulfilment.test.ts`: the queue's groups and words, the forms' readers, the freight note in each language.
