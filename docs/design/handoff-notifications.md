# Notifications for every handoff — design

| | |
|---|---|
| **Status** | Built 2026-11-27 (FG-10); waits for the batch gate |
| **Plan task** | FG-10 (Phase FG, owner approved 2026-11-27) |
| **Inputs** | `equipment-rental.md` §5, §7 ("messages and events" left); `purchasing.md` §8.6 (no message to approvers or requesters); `invoice-matching.md` §8 (no message to the supplier when its payout waits); `handover.md` §7 item 6; `material-bank-transfer.md` §8; `communications.md` §4.1 (routing), `notification-preferences.md` (categories, quiet hours), `i18n.md` U8, U9, U15 (drafts) |
| **Deployable** | `packages/contracts` (events in `rentals.ts`, additions to `commerce.ts`, `payments.ts`; links); `services/core-api` (publishing in `rentals`, `commerce`; the message seeds `templates/seeds-handoffs.ts` and its Hindi and Kannada drafts; one setting); `services/payments` (`refundExcess`); `services/comms` (`routing-handoffs.ts`); `scripts/event-routes.ts` and Terraform's routes. **No migration**: comms 0014, reserved, was not needed |

---

## 1. Purpose and boundary

Rentals, purchase approvals and invoice matching changed state without telling anyone: a rental
owner did not hear of a request, an approver of a purchase waiting for them, a supplier of a payout
held for a finding. Each such moment is a **handoff**: the
next step is someone else's. FG-10 publishes a versioned event at every handoff, in the
transaction that makes it, and Communications routes it to the party the next step belongs to,
through the existing templates, preferences, quiet hours and consent.

It does **not**: add a channel, a category or a preference table (the existing per-person,
per-category matrix covers every new message, §7); message anyone not a user or an organisation
through Communications; send a staff list anything new (Ops' queues already show what waits for them); add a sweep or
a reminder that needs a stored "reminded" mark (a reminder before a bank transfer's account closes
is left, §10).

| # | Invariant |
|---|---|
| I1 | **Written with the change.** Each event is enqueued in the transaction that makes the move (`@platform/outbox`), so a move is never told without happening, nor happens untold. One event per move: a replayed request that changes nothing publishes nothing |
| I2 | **Ids, states and paise only.** No event carries a person's words (a note, a reason, a brief, a dispute's words, a statement), an address, a phone, a name, a document or a vehicle number. `data` is strict, so a new field needs a new version |
| I3 | **The other side is told.** A move is routed to the party whose turn it now is, never back to who made it (the actor's side is carried where both sides can move, e.g. `by`, `cancelledBy`) |
| I4 | **Templates as every other message.** English published at seeding; Hindi and Kannada as drafts for the translator (`i18n.md` U15); a person gets their language once published, else English |
| I5 | **Links open the screen where the recipient acts**, on the brand's own domains (`appLink`) |

## 2. Decisions

| # | Handoff | Event | Recipient and message |
|---|---|---|---|
| H1 | Equipment rental: every move of a booking (`booking-store.ts` `move`, and the request) | `rentals.booking.moved.v1` | §5 table |
| H4 | Purchase approvals: asked, decided | `commerce.purchase_approval.requested.v1`, `…decided.v1` | The buying business's owners; the member who asked |
| H5 | Invoice matching: the supplier's payout starts or stops waiting for a finding | `commerce.invoice_match.hold_changed.v1` | The supplier |
| H6 | Store pickup booked or moved; a handover disputed (`handover.md` §7 item 6) | `commerce.seller_order.pickup_booked.v1`, `…handover_disputed.v1` | The supplier |
| H8 | A payment returned unapplied (a short, excess, late or second bank transfer; a duplicate payment) | `payments.payment.returned.v1` | The customer, on every channel as refunds are |

H2, H3, H7 and H9 were the other product's handoffs (labour, design engagements, snags, a project
Ops start). Their routing stays in Communications, as every routing case does (editions.md §4.3),
but nothing in this product publishes those events.

## 3. Data

None new. No migration (comms 0014 was reserved and not used).

## 4. Routes

None new or changed; every event is published by an existing, already authorised route (each
route's permission is as its design note says: `org:rentals:manage`,
`org:money:manage`, `org:purchases:*`, `org:orders:manage`, `commerce:claims:resolve`, the
customer's own session). The new messages' links open existing pages.

## 5. Events, recipients and channels

Every message below is push and email unless named;
SMS and WhatsApp follow once the template is registered with the provider (`messaging.md` M1).
Category `transactional` unless marked *lifecycle* (§7).

| Event (when) | Template | Recipient | Link |
|---|---|---|---|
| `rentals.booking.moved.v1` `null → requested` | `rental.booking_requested` | Owner organisation | Seller Hub booking |
| `… → awaiting_deposit` | `rental.deposit_due` | Renter | Web booking |
| `… → confirmed` | `rental.booking_confirmed` | Renter | Web booking |
| `… → declined` | `rental.booking_declined` | Renter | Web booking |
| `… → cancelled`, by the renter | `rental.booking_cancelled_owner` | Owner | Seller Hub booking |
| `… → cancelled`, by the owner | `rental.booking_cancelled` | Renter | Web booking |
| `… → expired` | `rental.booking_expired` | Renter | Web booking |
| `on_hire → returned` with a claim | `rental.claim_raised` (the claim's amount) | Renter | Web booking |
| `returned → disputed` | `rental.claim_disputed` | Owner | Seller Hub booking |
| `… → settled` | `rental.deposit_settled` (the refund) | Renter | Web booking |
| `disputed → settled` | `rental.dispute_decided` (the amount kept) | Owner | Seller Hub booking |
| `confirmed → on_hire`; `returned` without a claim (it settles at once) | none | | |
| `commerce.purchase_approval.requested.v1` | `purchase.approval_requested` (amount, expiry) | The buying business | Web approval `?for=` |
| `commerce.purchase_approval.decided.v1` | `purchase.approval_approved` / `_rejected` | The member who asked | Web approval |
| `commerce.invoice_match.hold_changed.v1` held / cleared | `marketplace.payout_held_finding` / `marketplace.payout_hold_cleared` (*lifecycle*) | Supplier | Seller Hub seller order |
| `commerce.seller_order.pickup_booked.v1` | `marketplace.pickup_booked` (day, window, moved or new) | Supplier | Seller Hub seller order |
| `commerce.seller_order.handover_disputed.v1` | `marketplace.handover_disputed` | Supplier | Seller Hub seller order |
| `payments.payment.returned.v1` | `payment.returned` (amount, what for, "send the whole amount" when short); SMS, WhatsApp, push, email | Customer | none |

Event routes: `rentals.` goes to the comms queue (local and Terraform, kept equal by
`routes-match.test.ts`); `commerce.` and `payments.` already did.

## 6. Screens

None new: every message links to an existing page (Seller Hub `/rentals/bookings/:id` and
`/seller-orders/:id`; web `/account/rentals/:id`, `/account/purchases/approvals/:id?for=`). The
existing notification centre and preference pages show and govern them.

## 7. Settings and preferences

No new setting in this product.

**Preferences.** Each recipient's existing matrix (`notification-preferences.md`, category ×
channel, per person; an organisation's message follows each owner's own) applies to every new
message unchanged: a `transactional` message keeps at least one channel (N2); a *lifecycle* one
may be switched off and waits for the end of quiet hours (N4). No new category or preference was
needed.

## 8. Tests

- `packages/contracts/test/handoff-events.test.ts`: each event registered, parsing, refusing a note,
  a reason or a name, an unknown state, a negative amount; the new links.
- `services/comms/test/handoff-routing.test.ts`: every row of §5, recipient, template and link.
- `services/core-api/test/templates-languages.test.ts` (existing) covers the new seeds' Hindi and
  Kannada drafts (channels, expressions, tags, script, rendering with the English example).

## 9. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| U1 | One `…moved.v1` event per machine (rental bookings) with `from` and `to`, routed by state in Comms | One publishing point (`move`) covers every transition, including ones added later; Comms decides who hears what, as `network.party.status_changed.v1` does |
| U2 | Organisations are told through their owners (Comms' existing resolution) | No per-permission recipient list exists; owners hold every org permission. Approvers named by a policy who are not owners see the request in the list, as before |
| U4 | The collector of a store pickup is not sent the code (handover.md §7 item 6 stays) | The collector is a third party whose number the buyer typed; messaging them needs their consent (DPDP). The buyer forwards the code |
| U5 | A bank transfer's arrival needs no new message | The credit pays the checkout, and `commerce.checkout.paid.v2` already sends `marketplace.order_placed` |
| U6 | A returned payment is told from Payments' `refundExcess`, for every reason it has | It is the one place every unapplied payment is returned; card duplicates benefit equally. Only `bank_transfer_short` adds the "send the whole amount" line |
| U7 | Informational endings are *lifecycle*; anything that waits on the recipient is *transactional* | Quiet hours and a full switch-off suit "it is done"; a step someone must take keeps one channel on |
| U8 | Supplier hears that a handover is disputed, without the buyer's words | handover.md §7 item 9 leaves the words for the owner; "Ops look into it" is enough to act |
| U9 | Purchase approvals tell the business when asked and the member when decided; not on withdraw, expiry or staleness | Those changes are the member's own or the clock's; the list shows them |
| U10 | The invoice-match event fires on a change of `holdsPayout` only | Findings change often within a hold; the supplier needs to know when money waits and when it no longer does |

## 10. Left

- A reminder before a bank transfer's account closes (needs a stored mark per checkout: a
  core-api migration this row did not reserve).
- A purchase order revision to acknowledge, and its acknowledgment (purchasing.md §9.7).
- Rental owners' Ops-side message when a dispute is opened (Ops' rental disputes list shows it).
- The supplier's view of a disputed handover's words (handover.md §7 item 9, owner).
