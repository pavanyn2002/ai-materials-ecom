# Vehicle suitability, store pickup and proof of handover

**Status:** built (plan TD-19, 2026-11-13); waits for the batch gate. Source: the
[direct-procurement roadmap](procurement-roadmap.md) row TD-19 ("long pipes and heavy tiles
require length, weight, volume and unloading constraints, not weight alone; show vehicle
class/quote feasibility; missing facts produce an explicit review requirement; pickup records
collector identity and evidence; unavailable recipient, failed OTP and pickup cancellation have
controlled alternatives; requote changed loads and retain each shipment's proof"), what TD-09 left
([supplier-fulfilment.md](supplier-fulfilment.md) §7 item 8: vehicle fit shown, not enforced) and
TD-10 ([goods-receiving.md](goods-receiving.md): parts with their own proof), the vehicle classes
and pickup codes of [pickup-otp.md](pickup-otp.md) and store pickup of
[trade-extras.md](trade-extras.md) E4.

## 1. Purpose and boundary

Six-metre pipes do not go in a mini truck however light they are; a basement site behind a narrow
lane takes nothing larger than a three-wheeler; a contractor sends a driver to collect, and the
counter must know it is the right one; and when goods change hands somebody must be able to show
who took them, when and where. TD-19 checks every consignment's load (weight, volume and its
longest piece) against the vehicles that can carry it and the site's access, before payment and
again before a supplier's own vehicle leaves; lets the buyer book a store pickup's slot and name who
collects; checks the collector at the counter; and keeps a record of every handover, delivered or
collected, with its proof, visible to the buyer, the supplier and Ops, a dispute of it and a failed
pickup going to TD-09's exception workspace.

It does **not**: accept goods (a receipt stays the buyer's acceptance, goods-receiving.md R3; a
handover is logistics evidence); consolidate loads of several suppliers (TD-24); collect returns
(TD-11); keep site stock (TD-26); price freight by vehicle (the carrier's rate stands, pickup-otp.md
Q6; a larger vehicle a supplier needs is a TD-09 extra the buyer approves).

## 2. Decisions

| # | Decision |
|---|---|
| V1 | **Five vehicle classes**, smallest first: two-wheeler, three-wheeler, mini truck, pickup truck, truck. The weight bands of pickup-otp.md P7 stay as they are (they stop at the mini truck); the two larger classes come from a load's size. |
| V2 | **What each vehicle carries is a setting.** `logistics.vehicles.capacities`: per class the heaviest load (kg), the most volume (litres), the longest piece (mm) and whether it can be sent at all. The default is the carrier's; a supplier's own fleet is the same setting with the scope `party:<seller org>`. A class left out, or a value that does not hold, is never chosen (fail closed). A larger class carries no less than a smaller one. |
| V3 | **A load** is worked out from Logistics' parcels (the variant's packed size and weight, else its category's default): total weight, volume (litres, rounded up), the longest side of any piece and the heaviest piece. Goods with no packed size give no load (`load_unknown`), never a guess. |
| V4 | **The vehicle a load needs** is the smallest available class within every limit; none (a 12 m bar) is `no_vehicle_carries`: it goes in parts or someone decides. |
| V5 | **The carrier's vehicle** is the weight band's (pickup-otp.md P7), or a larger one the load needs (V4; the largest available when none does), so a booking asks for a vehicle that carries it: by its volume and longest piece always, and by its weight only in the bands' top one. Within the bands Ops' bands decide by weight; past the three-wheeler's they stop at the mini truck, so a load over its weight (1.5 t of cement) asks for the pickup truck or the truck. Bands that disagree with the capacities (V2) show in the check as `vehicle_too_small`. `logistics.vehicles.size_check` off: by weight alone, as before. |
| V6 | **The check.** Against the site's facts (TD-09's largest vehicle, floor, lift) and the vehicle going (the carrier's, the one the supplier names, the buyer's own): `fits`; `review` when facts are missing or the load needs care (`load_unknown`, `site_not_stated`, `heavy_piece`: a piece over the hand-unloading limit, `long_piece_stairs`: a piece over the stairs limit going to a floor without a goods lift); `unsuitable` when known not to fit (`no_vehicle_carries`, `site_too_small`, `vehicle_too_small`, `vehicle_too_large_for_site`). Missing facts are never taken as a fit. Collected at the counter, the site plays no part. |
| V7 | **At checkout** each consignment's freight explanation carries its check, shown with the freight and frozen with it at placement (TD-09 F3). `commerce.vehicles.checkout_policy`, per buying business: `off`, `warn` (shown; the default) or `refuse` (a checkout with a consignment known not to fit is refused, 422 `VEHICLE_UNSUITABLE`, naming them). |
| V8 | **Before a supplier's own vehicle leaves** with the whole order or one part, the load that leaves is checked against the vehicle the supplier names and the frozen site. `commerce.vehicles.dispatch_policy`, per supplier: `off`, `warn` (checked and recorded; the default) or `refuse` (the vehicle must be named, 422 `VEHICLE_INVALID`, since a check without one cannot find it too small or too large; a known misfit refused, 409 `VEHICLE_UNSUITABLE`; a check asking for a review needs the supplier to confirm it looked, 409 `VEHICLE_REVIEW_REQUIRED`). Every check that lets the goods go is audited (`commerce.seller_order.vehicle_checked`) with what was named and confirmed, in the transaction they leave in: a dispatch or part that fails records nothing, and an order already dispatched or a part's replay (the same `Idempotency-Key`) is not checked again but returns what was sent. **A changed load is checked again**: each part is checked with what it carries (at most what each line has, 422 `PART_INVALID`), and the supplier may ask for the check of any lines and vehicle before sending (`vehicle-check`, no record). |
| P1 | **A store pickup's slot.** The buyer books a day (today to `commerce.pickup.slot_days` ahead, IST) and a window within the counter's hours (`commerce.pickup.counter_opens_hour` / `counter_closes_hour`, per supplier). It may be moved or changed `commerce.pickup.rebookings` times, or cancelled (the goods wait). Each change of a booking, a cancelled one too, names the version read (left out or stale: 409 `BOOKING_CHANGED`; the same booking sent again is a replay) and runs under the order's lock. |
| P2 | **Who collects.** The buyer, or someone named: their name, a mobile number, the kind of identity document they will bring and **its last four letters or digits only**. A longer number is refused before it is read (422/400), so a whole number never reaches a record, a log or an error message. With the business's identity check on (`commerce.pickup.id_check`, per buying business) a named collector needs a document. |
| P3 | **The authorisation** is the buyer's pickup code (trade-extras.md E4) and, when they named someone, that person. A supplier may ask for a booking before any handover (`commerce.pickup.booking_required`, per supplier; 409 `PICKUP_NOT_BOOKED`). |
| P4 | **The counter's check.** After the code, a named collector's document kind and last four are compared (in constant time) with what the buyer gave; a mismatch counts as a wrong code (the same five attempts lock it), 422 `COLLECTOR_NOT_AUTHORIZED` with the attempts left. Without a named collector, whoever brings the code collects, and what the counter saw is kept as evidence. |
| P5 | **A pickup that did not happen**: the counter reports nobody came (`recipient_unavailable`) or the goods could not be handed over (`delivery_failed`): TD-09's exception with Ops, the buyer told once, cleared when collected. |
| P6 | **The controlled alternatives**: a new code (≤ 5, E4), moving the slot or the collector, cancelling the booking (the goods wait), and, failing all, the order cancelled and refunded as any undelivered order (E4 §7). |
| H1 | **Every handover is kept**: `commerce_handovers`, one per order sent whole and one per part: the kind (delivery or pickup), who handed over (the supplier's or staff's user, or the carrier), who took the goods and as what (buyer, collector, site staff, other), the collector's document kind and last four, when, where (the site's address or the counter's location, and the device's position when given) and the proof: photos, a signature (an image the supplier uploaded) or a code checked (the carrier's OTP, the buyer's pickup code). Its method is the strongest it has. Recorded in the delivering transaction: a seller's whole delivery, each part, and the carrier's delivery event; at the counter, with the code's acceptance (the goods change hands then), so a delivery that fails and is retried with the code alone keeps who collected and the document shown. Kept as written: a trigger refuses any delete, and any update but erasure's (§7 item 7). |
| H2 | **A photo or signature proves one handover only**, of any order or part (`commerce_handover_media`, keyed by the media id). The supplier's own proof reused is refused and the delivery with it (422 `PROOF_PHOTOS_INVALID`); a carrier's is recorded as it comes. A signature is an image of its own, never one of the delivery's photos (422 `SIGNATURE_INVALID`). |
| H3 | **A signature when the buyer asks**: `commerce.handover.signature_required`, per buying business, makes a supplier's own delivery and each part need the receiver's signature (422 `SIGNATURE_REQUIRED`); a signature not uploaded by the supplier is refused (`SIGNATURE_INVALID`). |
| H4 | The seller's own deliveries' proof is photos and, when asked, a signature; since FG-14 the buyer's delivery code too ([own-delivery.md](own-delivery.md) D1–D5): when entered and right, the handover's method is `code`. |
| H5 | **Visible to the right parties**: the buyer of the checkout, the supplier (organisation-scoped) and Ops (`commerce:read`, city-scoped staff to theirs). Another buyer or supplier gets 404. |
| H6 | **A dispute**: the buyer says a handover is not theirs or not right, in words, within `commerce.handover.dispute_hours` of it: a `handover_disputed` exception opens with Ops (TD-09 F7, F8), once per handover; the words stay with the handover, never in the exception's note. |

## 3. Data model (`core_api`, migration `0185_handovers`)

- `logistics_shipments`, `commerce_site_facts`: the vehicle checks admit `pickup_truck` and `truck`.
- `commerce_order_exceptions`: the kind `handover_disputed`.
- `commerce_pickup_bookings`: `order_id` (PK), `customer_id`, `seller_org_id`, `slot_date`, `slot_from`, `slot_to`, `collector` `self` | `other`, `collector_name`, `collector_phone`, `collector_id_kind`, `collector_id_last4` (1 to 8 characters, four as written), `vehicle_class`, `vehicle_number`, `changes`, `cancelled_at`, `version`, who and when.
- `commerce_handovers` (`hov_`): as H1. Unique per order when whole, per part otherwise; indexed by order (its handovers in time order) and by customer (erasure), as are the bookings and disputes.
- `commerce_handover_media`: `media_id` (PK), `handover_id`. Kept as written.
- `commerce_handover_disputes`: `handover_id` (PK), `order_id`, `customer_id`, `reason`, `exception_id`, who and when.
- A consignment's frozen freight (TD-09's `commerce_order_fulfilment.freight`) gains `vehicle`, its check.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/cart` and every priced cart; `GET /v1/checkouts/:id/orders/:orderId/fulfilment` | as before | each consignment's `freight.vehicle` (V7); the seller's handling too |
| `POST /v1/checkouts` | as before | 422 `VEHICLE_UNSUITABLE` under a refusing policy (V7) |
| `POST /v1/orgs/:orgId/seller-orders/:id/dispatch` · `/parts` | `org:orders:manage` | gain `vehicleClass`, `vehicleConfirmed` (V8). 409 `VEHICLE_UNSUITABLE`, `VEHICLE_REVIEW_REQUIRED`; 422 `VEHICLE_INVALID` |
| `POST …/seller-orders/:id/deliver` · `/parts/:dispatchId/delivered` | `org:orders:manage` | gain `signatureMediaId`, `receiverRole`, `where` (H1, H3) |
| `POST …/seller-orders/:id/picked-up` | `org:pickups:confirm` | gains `collector` (`name`, `idKind`, `idLast4`) (P4). 409 `PICKUP_NOT_BOOKED`; 422 `COLLECTOR_NOT_AUTHORIZED` |
| `POST …/seller-orders/:id/vehicle-check` | `org:orders:read` | V8: a part's lines (or the whole order) against a vehicle; no record. 422 `PART_INVALID` |
| `POST …/seller-orders/:id/pickup-failed` | `org:pickups:confirm` | P5 |
| `GET …/seller-orders/:id/pickup-booking` · `/handovers` | `org:orders:read` | P1, H5 |
| `GET` · `PUT` · `DELETE /v1/checkouts/:id/orders/:orderId/pickup-booking` | the checkout's customer | P1, P2, P6 |
| `GET /v1/checkouts/:id/orders/:orderId/handovers`; `POST …/handovers/:handoverId/dispute` | the checkout's customer | H5, H6 |
| `GET /admin/seller-orders/:id/handovers` | `commerce:read` | H5 |

Writes by one person are limited per hour (`commerce.handover.writes_per_hour`); their vehicle checks are counted apart, to the same number, so checking never uses up a change. Audited:
`commerce.seller_order.vehicle_checked|pickup_booked|pickup_unbooked|pickup_collector_refused|handed_over|handover_disputed|pickup_failed`;
no audit row or event holds a collector's name, number or document.

## 5. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `logistics.vehicles.capacities` | two-wheeler 20 kg, 80 l, 0.9 m; three-wheeler 500 kg, 1,500 l, 1.8 m; mini truck 1,000 kg, 3,500 l, 2.4 m; pickup truck 1,700 kg, 6,000 l, 2.9 m; truck 9,000 kg, 30,000 l, 6.7 m | default, `party:<seller>` | V2 |
| `logistics.vehicles.size_check` | on | default | V5 |
| `commerce.vehicles.checkout_policy` | `warn` | default, `party:<buyer org>` | V7 |
| `commerce.vehicles.dispatch_policy` | `warn` | default, `party:<seller>` | V8 |
| `commerce.vehicles.hand_piece_kg` | 50 | default | V6 |
| `commerce.vehicles.stairs_length_mm` | 3,000 | default | V6 |
| `commerce.pickup.booking_required` | off | default, `party:<seller>` | P3 |
| `commerce.pickup.slot_days` | 14 | default | P1 |
| `commerce.pickup.counter_opens_hour` · `counter_closes_hour` | 9 · 19 | default, `party:<seller>` | P1 (opens before it closes) |
| `commerce.pickup.rebookings` | 3 | default | P6 |
| `commerce.pickup.id_check` | on | default, `party:<buyer org>` | P2, P4 |
| `commerce.handover.signature_required` | off | default, `party:<buyer org>` | H3 |
| `commerce.handover.dispute_hours` | 72 | default | H6 |
| `commerce.handover.writes_per_hour` | 120 | default | §4 |

## 6. Screens

- **Web** (en, hi, kn): checkout's freight note says what the vehicle check asks or why nothing fits; the site details form offers the two larger vehicles; on an order, a store pickup's booking (day, window, who collects and only the last four of their document, the vehicle) with the changes left and a cancel, and each part's handovers with "Something wrong with this handover?".
- **Seller Hub** (English): the vehicle sent and "I checked this vehicle" on a dispatch and a part; the receiver and a signature photo on a delivery and a part; who collects and the last four of their document at the counter; a "Vehicle and handover" panel with the check of the order, the buyer's booking, every handover and "The pickup did not happen".
- **Ops**: the two larger vehicles' names. The handovers are on `GET /admin/seller-orders/:id/handovers`; the order page's panel and the exception workspace's screen come with TD-09's Ops screen (supplier-fulfilment.md §7 item 6).

## 7. Owner to confirm, and left for later (explicit)

1. **Every default in §5**, above all the capacities (invented from common Indian vehicles: a scooter, an auto, a Tata Ace, a Bolero pickup, a 22-foot truck) and the policies, which warn rather than refuse so nothing that worked before is stopped.
2. ~~**A delivery OTP for a supplier's own delivery** is not built~~ (built, FG-14, [own-delivery.md](own-delivery.md)): the buyer reads the code on their order and gives it to the driver; sending it to the site contact by message is still left.
3. **The carrier's larger vehicles** are booked by class only: whether the logistics partner offers a pickup truck or truck, and at what rate, is for procurement (logistics.md Q1, pickup-otp.md Q5). A load no vehicle carries is shown and, under a refusing policy, refused; splitting a carrier's order is TD-24's.
4. **A business's pickup** is booked by the member who placed the checkout; other members and an approval rule for naming collectors are not built.
5. **The counter's photos** of the collector or the goods are not taken (the code and the document are the proof); a signature at the counter is not asked.
6. **Messages**: ~~a booking is not sent to the seller~~ and ~~a disputed handover is not sent to the supplier~~ (built, FG-10: `commerce.seller_order.pickup_booked.v1` with the day and window, `commerce.seller_order.handover_disputed.v1` without the buyer's words; [handoff-notifications.md](handoff-notifications.md) H6). The collector is still not sent the code (the buyer forwards it): the collector is a third party whose number the buyer typed, and messaging them needs their consent (U4).
7. **Erasure**: with the customer, the booking's collector (name and number as erased, the document's last four, whoever collects, the vehicle's number), who took each handover, the document's last four on it, the device's position and the receiver's signature (the reference; the method stays `signature`), the words of a dispute, and what the counter wrote of a pickup that did not happen (the exception's note becomes `Pickup: [erased]`). What happened, when, how and the photos stay as the seller's proof; the handovers' trigger allows only these changes, and only to "[erased]" or nothing. The collector themselves is not a user; their details go with the buyer who gave them. Left: the signature's image itself stays among the seller's uploads under Media's retention (only its link to the handover goes); TD-09's own exception notes (a supplier's delay or failed attempt) are the supplier's words and are not erased.
8. **Merging with TD-11** (migration 0184): both migrations replace `commerce_order_exceptions_ck`; the lane must merge both kinds lists into the last one at the rechain.
9. **What a supplier sees of a dispute**: the order's handovers show the supplier the buyer's words disputing one and Ops' exception id, as the buyer and Ops see them. Owner to confirm whether the supplier should see the words (or only that it is disputed), and the exception's id at all.

## 8. Tests

- `services/core-api/test/vehicle-rules.test.ts` (pure): a load from parcels; the smallest vehicle by weight, volume and length (6 m pipes need the truck, a tonne of tiles a mini truck, one box more a pickup truck); capacities read fail-closed and their order; each review and misfit reason; the policies.
- `services/core-api/test/handover-rules.test.ts` (pure): a document kept as its last four (a whole number refused) and matched in constant time; the slot within the window and the counter's hours; a named collector and the identity check; the counter's decision; a position; the method; the dispute window.
- `services/core-api/test/handovers.test.ts`: a consignment's check on the cart, frozen at placement and refused under the business's policy; the carrier's vehicle by size, and by weight over a tonne; a supplier's dispatch and each part checked, refused and confirmed under a strict policy, the vehicle asked for, audited with the part only and not on a replay, a changed load previewed (at most each line), vehicle checks counted apart, another seller refused; a delivery's handover with who, where, a signature, shown to the buyer, the seller and Ops and to nobody else, kept as written, a signature never proving a second delivery nor one of its photos, a signature asked for; a dispute once within the window, after it refused; a pickup booked, a whole document number refused, the counter refusing another person's document, the collector in no audit row, a booking changed a limited number of times, each change naming its version, cancelled and booked again, a booking required, who collected kept when the delivery fails once and the counter retries, a pickup that did not happen with Ops.
- `services/core-api/test/personal-data-projects-commerce.test.ts`: erasure of the bookings' collectors (the buyer's own document too), each handover's receiver, document, position and signature through the trigger, a dispute's words and the counter's note, once; another person's untouched; the trigger refusing anything else.
- `apps/web/test/handover.test.ts`, `apps/seller/test/handover.test.ts`: the forms' readers, the words for a check, a booking and a handover in each language.
