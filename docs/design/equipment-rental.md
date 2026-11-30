# Equipment rental: machines, rates, calendars, bookings with a deposit, handover and return

| | |
|---|---|
| **Status** | Draft v0.1, 2026-11-23. P0 slice built in core-api; waits for its checks gate |
| **Plan task** | TX-06 (Phase FX, post-v1; approved by the owner 2026-11-17) |
| **Inputs** | The plan's TX-06 row; [seller-hub.md](seller-hub.md), the scheduling module, [handover.md](handover.md) (TD-19), [returns.md](returns.md) (TD-11's inspection), [logistics.md](logistics.md) (TD-09 freight); [partial-payments.md](partial-payments.md) for how a hold is opened and refunded |
| **Deployable** | `services/core-api`, module `rentals` (no new service) |

---

## 1. Purpose and boundary

Contractors and builders need machines for days or weeks, not for ever: a JCB, a concrete mixer, a
crane, scaffolding, shuttering. Many owners and rental firms have idle machines. This module lets an
owner list a machine with rates by the hour, day or month, keep an availability calendar, take
bookings, hold a deposit through Payments, record the machine going out (handover) and coming back
(return) with photos, the hours it ran and any damage, and send a disputed damage claim to Ops.

It does **not**: take the rent itself through the platform (P0: rent is agreed and settled between
the parties; the deposit is the only money the platform holds, §9 Q1); price or book freight
(delivery is a mode on the booking, TD-09's carriers are not called); run a vehicle fit check
(the vehicle class a machine needs is a recorded fact, TD-19's check is not called); inspect
(TD-11's inspection form is not reused, a return record is its own); issue tax invoices; insure.
The Payments release of a retained deposit to the owner is not built: Finance releases it (§7).

Invariants the code enforces and tests:

| # | Invariant |
|---|---|
| I1 | Nothing is listed or booked unless `rentals.hire.enabled` is on for the machine's owner (default off). A booking already made can always be finished when it is switched off. |
| I2 | A booking never takes more units than the machine has free for every instant of its period: bookings that hold the machine (awaiting a deposit, confirmed, on hire) and the owner's blocks are counted under a lock on the machine, at the owner's confirmation. |
| I3 | The price is worked out by the server from the machine's rates and the business's settings and frozen on the booking; whole paise, whole units, rounded up; a unit the machine has no rate for is refused. |
| I4 | A deposit is held before a machine goes out (confirmed needs it held, when one is due) and every paise of it ends as a refund to the renter or as an amount retained for the owner, never more than was held. |
| I5 | Every money call to Payments carries a key derived from the booking, so a retry never moves money twice. |
| I6 | The state machine of §3 is the only way a booking moves; an invalid move is 409 `INVALID_TRANSITION`. |
| I7 | A photo proves one handover or return only; a file the person did not upload is refused. |
| I8 | A renter never books a machine of an organisation they belong to; an owner and a renter see only their own bookings; the renter's contact and site address are seen by the owner of that booking and by Ops only. |
| I9 | A damage claim is at most the deposit; the renter may accept or dispute it within a window; only Ops decide a dispute, and they decide an amount between nothing and the deposit. |

## 2. Data model (`core_api`, migration `0202_equipment_rental`)

Money is bigint paise (`Money`); ids are prefixed. PII: `rental_bookings.site_address` and `note`.

| Table | Holds |
|---|---|
| `rental_equipment` (`rqe_`) | One listing: owner organisation, kind (a code from the business's list), title, make and model, city, units owned, rates per hour, day, month (any, at least one to be listed), deposit per unit (optional), operator available and his day rate, self pickup and delivers (at least one), the vehicle class it needs, status `draft`, `listed`, `paused`, `retired`, a version. |
| `rental_blocks` (`rqk_`) | A period the owner takes units out of hire (maintenance, own use): units, reason. |
| `rental_bookings` (`rqb_`) | A request and everything after it: renter, units, period, billing unit, operator, handover mode and site address, the frozen quote, the deposit (amount, Payments intent and hold, due time, refunded, retained), status, who cancelled or declined and why, a version. |
| `rental_records` (`rqr_`) | A handover or a return, one of each per booking: who recorded it, when, the machine's condition, hours run (a return), vehicle class and last four of its number, a note, photos, and a return's damage claim (amount, words). |
| `rental_proof_media` | A photo's id, once, with the record it proves (I7). |
| `rental_disputes` (`rqd_`) | A renter's dispute of a damage claim, one per booking: their words, and Ops' decision (who, outcome, amount retained, note). |

## 3. State machine (booking)

| From | To | Trigger and who | Side effects |
|---|---|---|---|
| (new) | `requested` | The renter asks | Quote frozen. With `rentals.bookings.auto_confirm` the confirmation follows at once |
| `requested` | `awaiting_deposit` | The owner confirms (or auto) | Availability checked under the lock (I2); a deposit hold opened at Payments, due in `rentals.deposits.due_hours` |
| `requested` | `confirmed` | The owner confirms, no deposit is due | Availability checked |
| `requested` | `declined` | The owner, with a reason | |
| `awaiting_deposit` | `confirmed` | The deposit is paid (seen when either party reads) | Paid after its due time, the machine's calendar is read again under its lock: if the units were booked meanwhile the booking expires and the deposit is refunded in full (I2, I4) |
| `awaiting_deposit` | `expired` | The due time passed unpaid | The intent is given up; if it was paid meanwhile, the late payment rule above applies |
| `requested`, `awaiting_deposit`, `confirmed` | `cancelled` | The renter, or the owner with a reason | A held deposit is refunded in full |
| `confirmed` | `on_hire` | The owner records the handover | Photos at least `rentals.handover.proof_photos_min`; the renter's start is not enforced (the machine may go early or late) |
| `on_hire` | `returned` | The owner records the return | Hours run, condition, photos, and an optional damage claim up to the deposit |
| `returned` | `settled` | No claim: at once. A claim: the renter accepts it, or the owner settles it after `rentals.disputes.window_hours` | Refund of deposit less the claim; the retained amount is left for Finance |
| `returned` | `disputed` | The renter disputes the claim within the window | A dispute opens with Ops |
| `disputed` | `settled` | Ops decide | The same settlement, with Ops' amount |

Terminal: `settled`, `declined`, `cancelled`, `expired`. Idempotency keys: `rental-deposit:<booking>`
(opening the hold), `rental-refund:cancel:<booking>` (the refund when a booking ends before the
hire, or its deposit arrives too late) and `rental-refund:settle:<booking>` (the refund at
settlement). A booking ends once, so one of the two is ever sent, its amount fixed by the step. In
both the step is validated and applied first and the refund asked after it, in the same
transaction: a step that is refused moves no money, and a refund that fails undoes its step.

## 4. API (all in `/v1/rentals`, `/v1/orgs/:orgId/rentals`, `/admin/rentals`)

Owner (permission `org:rentals:manage`, organisation-scoped): list, create, edit (under a version),
change the status of a machine; list, add and remove blocks; list bookings and read one (a read
reconciles the deposit with Payments); confirm, decline, cancel, record handover, record return,
settle.
Renter (signed-in user): browse listed machines; read one; read its availability (free units by
period, no names); a quote; request a booking; list and read mine (a read reconciles the deposit with
Payments and shows how to pay); cancel; accept a claim; dispute it.
Ops: `commerce:read` lists bookings and disputes; `commerce:claims:resolve` decides a dispute.
Writes are limited per person per hour (`rentals.hire.writes_per_hour`). Booking requests and deposit
opens carry an `Idempotency-Key`.

## 5. Events

Audit rows `rentals.<aggregate>.<verb>`, in the change's transaction, no site address or note in
them. Since FG-10 every move of a booking also publishes `rentals.booking.moved.v1` (ids, states,
the claim and the deposit's split in paise; never the site, a note or a reason), and Communications
tells the owner of a request and a dispute and the renter of every decision ([handoff-notifications.md](handoff-notifications.md) H1).

## 6. Calls to other modules and providers

Through `ports.ts`, wired in `src/rentals-wiring.ts`: Payments (open a hold for the deposit, read an
intent, give it up, refund) through the same gateway the other modules use, with the hold
purpose `order` and the booking's `rqb_` id as its reference (every consumer of the purpose skips a
reference that is not its own; §9 Q2); Media (the person's own uploads for proof photos).

## 7. Failure modes and what is left

A deposit's time to pay is the shorter of `rentals.deposits.due_hours` and Payments' own life of an
intent (about 30 minutes today): Payments takes no expiry from its callers, so a longer time to pay
needs an input there (left). An intent Payments has given up frees the units when next read. A
machine still out past its planned end holds its units for any later window until it is back. The
photos of a record are claimed in the record's transaction.

Payments down: opening a deposit, a refund and a settlement fail with 503 and change nothing (the
call is made with the booking locked and the same key on retry); a read still answers, saying the
deposit could not be checked. A deposit paid after its time is found by the next read: confirmed when the
units are still free, refunded in full when they are not. An unpaid intent is given up at expiry
and at cancellation, so it cannot be paid afterwards. Two owners' confirmations of the same machine serialise on the
machine's row. Nothing runs in the background: lapsed deposits are found when someone reads or the
owner checks.

**Left (not built in P0)**: ~~screens in the web, Seller Hub and Ops apps~~ (built, §11); public browsing without
signing in; machine photos; renting as a business; rent through the platform (invoice, tax,
commission); the release of a retained deposit to the owner through Pricing's breakdown (GST on the
hire, commission, TDS) instead of by Finance; a dedicated hold purpose; late-cancellation fees; part
returns and extensions; delivery through TD-09 and the vehicle check of TD-19; the owner's outlet and
city registry; a damage claim's photos; ~~messages and events~~ (built, FG-10, [handoff-notifications.md](handoff-notifications.md)); a background sweep; Ops' two-person rule on a decided amount; a rating after
a hire; ~~an Ops screen~~ (built, §11).

**Data rights** (added on `batch/15` after the integration review; `rentals/personal-data.ts`,
registered before Media's part): a renter's export carries their bookings (site address, note,
amounts, deposit, states and dates), the handover and return records of them and the disputes they
raised. Erasure detaches: the site address becomes "[erased]" (a delivery keeps one), the note is
cleared, their own cancel reason and dispute reason become "[erased]", the records' vehicle last
four are cleared; machines, dates, states, every amount, the owner's words and the photos stay. A
deposit taken is held 8 years from the hire's end (the owner's books). The photos are the
recorder's uploads and go with Media's part when the recorder is erased. A booking requested,
awaiting its deposit, confirmed, on hire, returned or disputed blocks erasure.

## 8. Tests

`test/rental-rules.test.ts` (pure): the quote by hour, day and month, rounded up, operator and
deposit rules, every refusal; peak use and free segments (examples and a property test: a booking
that fits never exceeds the units at any instant); the state machine; settlement arithmetic.
`test/rentals.test.ts` (API, with the fake Payments): off by default; list and edit a machine; rates
and calendar; request, confirm, decline, deposit paid, overlap refused when the units are taken
(and fits when units remain), cancel refunds, expiry, handover and return with proof photos (a photo
reused is refused, another person's file is refused), no-claim settlement refunds in full, a claim
accepted, a claim disputed and decided by Ops, a retry that never refunds twice, each party sees only
its own; authorisation (member without the permission, another organisation, own machine).
The route snapshot (`test/route-snapshot.json`) and the settings' defaults (`test/settings-rules.test.ts`) carry the 29 routes and 13 settings. Coverage target 80% of the
module.

## 9. Owner's decisions, with the defaults built

Every one is a setting (§10) or a documented default the owner may change before the row is switched on.

| # | Question | Default built |
|---|---|---|
| Q1 | Does the platform take the rent too? | No. P0 holds only the deposit; rent is settled between the parties (so no commission or tax on hire yet). The owner decides whether and when the platform invoices the hire. |
| Q2 | A hold purpose of its own? | Not yet: `order` with the booking's reference is used, because a new purpose changes Payments, the generated contracts and the customer's statement (three languages). The statement shows the deposit as "an order" until then. |
| Q3 | Who confirms a booking? | The owner, unless `rentals.bookings.auto_confirm` is on for that owner (default off). |
| Q4 | The deposit | The machine's own deposit per unit when it sets one, else `rentals.deposits.percent_bps` (20%) of the rent, never less than `rentals.deposits.min_paise` (Rs 1,000). Due 24 hours after confirmation. |
| Q5 | Who may hire | Any signed-in person not belonging to the owning organisation. |
| Q6 | Damage | The owner claims up to the deposit; the renter has 72 hours to accept or dispute; after that the owner may settle. Ops decide a dispute; Ops may decide any amount up to the deposit. |
| Q7 | Cancellation | Free until the machine goes out; the deposit is refunded in full (a fee is left). |
| Q8 | Limits | At least 2 hours' notice, at most 90 days a hire, at most 365 days ahead, a month is 30 days. |
| Q9 | Proof photos | One at least at handover and at return. |
| Q10 | Kinds of machine | A list of 12 kinds in English (excavator or backhoe, mixer, crane, scaffolding, shuttering, compactor, generator, loader, dumper, pump, breaker, other); the business adds or renames. |

## 10. Settings (all `commerce:manage`, in force when saved; none public)

| Key | Default | Scope |
|---|---|---|
| `rentals.hire.enabled` | off | default, `party:<owner org>` |
| `rentals.equipment.kinds` | the list of Q10 | default |
| `rentals.pricing.month_days` | 30 | default |
| `rentals.bookings.min_notice_hours` | 2 | default, party |
| `rentals.bookings.max_hire_days` | 90 | default, party |
| `rentals.bookings.horizon_days` | 365 | default |
| `rentals.deposits.percent_bps` | 2000 | default, party |
| `rentals.deposits.min_paise` | 100000 | default, party |
| `rentals.deposits.due_hours` | 24 | default, party |
| `rentals.bookings.auto_confirm` | off | default, party |
| `rentals.disputes.window_hours` | 72 | default, party |
| `rentals.handover.proof_photos_min` | 1 | default, party |
| `rentals.hire.writes_per_hour` | 120 | default |

The party scope is the owner's organisation id: the machine's owner decides how it is run, within
what Ops allow by default.

## 11. Screens (TX-06 screens, 2026-11-26)

Every route of §4 now has a screen. No migration and no new route; core-api decides everything
again.

| App | Where | What a person does there |
|---|---|---|
| Seller Hub | `/rentals` ("Machines for hire" in the nav) | The owner's machines with state and rates, and their bookings, the owner's turn first. |
| Seller Hub | `/rentals/new`, `/rentals/machines/:id` | Add a machine (a draft), edit it under its version, list, pause or retire it; keep units back for a period and remove the block. Owners change; members read. |
| Seller Hub | `/rentals/bookings/:id` | Confirm or decline a request, cancel before it goes out, record the handover and the return with proof photos (the person's own `attachment` uploads through Seller Hub's upload route, I7) and an optional claim held to the deposit read again from core-api, settle an unanswered claim; see a dispute and Ops' decision. |
| Web | `/account/rentals` ("Machine hire" in the account strip) | The person's hires, theirs to act on first. |
| Web | `/account/rentals/machines`, `/account/rentals/machines/:id` | Browse listed machines by kind and city; one machine's offer, what is taken in the next 30 days (numbers only, I8) and the ask form. The form comes back to the page by GET, core-api prices it (I3), and "Ask the owner" sends exactly those values with an Idempotency-Key made for that page view. |
| Web | `/account/rentals/:id` | The hire, the deposit to pay through the checkout while it is due, the handover and return, accepting or disputing the owner's claim, cancelling before it goes out. |
| Ops | `/marketplace/rentals`, `/marketplace/rentals/:id` (linked from Marketplace) | Open disputes first, every booking by state (`commerce:read`); one booking with its records; decide a dispute (`commerce:claims:resolve`): all back to the renter, the claim kept, or a split under the deposit, with a reason both sides read. |

Tests: `apps/seller/test/rentals.test.tsx` (20), `apps/web/test/rentals.test.tsx` (13),
`apps/ops/test/rentals.test.tsx` (9); e2e spec `apps/seller/e2e/rentals.spec.ts` (an owner lists,
confirms, hands over, takes back; settled). In this product a renter hires on the customer site
only; the platform's other product, Projects, adds the same flow to its contractor app.

### Decisions taken unattended (screens)

| # | Decision | Why |
|---|---|---|
| S1 | The renter hires as a person, through the `/v1/rentals` routes. | Renting as a business is left (§7); the routes key bookings to the user. |
| S3 | The price is shown before asking, from a GET of the ask form to the machine's page; the ask posts the same values. | One server-rendered page, no client script; core-api prices again when asked (I3), so a stale page cannot under-price. |
| S4 | Proof photos are the recorder's own `attachment` uploads (JPEG or PNG, 10 MB), through Seller Hub's same-origin upload route without the organisation. | core-api accepts only the recorder's own attachments as proof (I7); Seller Hub's CSP keeps the browser on its origin. |
| S5 | A return's claim is checked against the deposit read again from core-api in the action, never a form field. | A crafted form cannot raise the ceiling; core-api checks it again. |
| S6 | Ops see machine and owner by id only. | No admin read of machines exists; adding one is not needed to decide a dispute (the booking, records and photos count are). |
| S8 | Photos are counted, not shown, on the renter's and Ops' pages. | Media serves a person's own attachments to them only; showing the owner's photos to others needs a media read that is not built (a damage claim's photos stay left, §7). |
