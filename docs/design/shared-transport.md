# Shared transport: one vehicle for several suppliers' consignments (pilot)

**Status:** built (plan TD-24, 2026-11-17); waits for the batch gate. Source: the
[direct-procurement roadmap](procurement-roadmap.md) row TD-24 ("pilot only after shipment
data is reliable; check compatible loads, capacity, timing and pickup sequence; disclose freight
allocation; keep supplier ownership, liability, delivery proof and cancellation/refund allocation
distinct") and the owner's decision of 2026-11-11 (product plan §4, "Conditional rows decided"):
**a pilot, off by default; a supplier and a buyer both opt in; settings for the vehicle's
capacity, the time windows and how freight is shared.** Built on Logistics' quotes
([logistics.md](logistics.md)), TD-09's consignments and frozen freight
([supplier-fulfilment.md](supplier-fulfilment.md) F2, F3), TD-10's receipts per delivery
([goods-receiving.md](goods-receiving.md)), TD-11's refunds of freight ([returns.md](returns.md) R4)
and TD-19's vehicle classes, capacities and handovers ([handover.md](handover.md) V1–V6, H1).

## 1. Purpose and boundary

A contractor buys cement from one dealer, tiles from a second and pipes from a third, all in the
same city, for one site. Today each consignment is its own carrier booking with its own minimum
charge: three small vehicles for what one carries. TD-24 lets one vehicle collect the
consignments of the suppliers who agreed to it, in a set order and set windows, and bring them to
the buyer's site, with the trip's freight shared among them by a rule the buyer sees before
choosing it. Each supplier's order stays its own: its own goods and liability, its own booking and
proof of handover, its own receipt, refund and return.

**What was already there.** A checkout already holds several consignments (one per supplier and
origin, TD-06), each its own seller order with its own freight, hold and refund; Logistics quotes
each consignment and books one shipment per seller order at the supplier's acceptance (with its
own AWB, e-way bill, tracking and proof of delivery); the public quote prices up to ten sellers'
consignments to one PIN code, each apart. TD-19 works out a consignment's load (weight, volume,
longest piece) and the smallest vehicle that carries it; TD-09 freezes each consignment's freight at
placement and passes the site's facts to the carrier in its delivery note. Nothing combined loads,
shared freight, or kept a pickup order across suppliers: the carrier's interface has no
multi-pickup booking (logistics.md Q1).

It does **not**: book a multi-pickup vehicle at the carrier (the provider has no such call; each
stop's own shipment is booked with the trip's day and its place in the order written in its note,
§7 item 1); serve several sites (one site per trip, §7 item 2); include a seller's own delivery, a
store pickup or samples (they travel as before); move goods between suppliers (TD-21); change who
owns or answers for any goods.

## 2. Decisions

| # | Decision |
|---|---|
| S1 | **A pilot, off by default.** `commerce.shared_transport.enabled` (off), per buying business with the scope `party:<org id>`; a person's own checkout follows the default. Off: nothing is offered, nothing changes. |
| S2 | **A supplier opts in itself.** In Seller Hub, a member who manages orders (`org:orders:manage`) turns shared transport on or off for the supplier (`commerce_shared_transport_suppliers`, versioned: a stale change is 409 `OPT_IN_CHANGED`). Only opted-in suppliers' consignments are offered for sharing; a supplier that opts out later keeps the trips already placed. |
| S3 | **The buyer opts in per checkout, after seeing the allocation.** The cart priced for a site shows the trip on offer (S10); the checkout carries `sharedTrip.tripFreightPaise`, the trip's freight the buyer was shown. Priced again: no trip on offer is 409 `SHARED_TRIP_UNAVAILABLE`; another freight is 409 `SHARED_TRIP_CHANGED` (nothing held, nothing charged). Without it, every consignment is carried apart as before. |
| S4 | **What may share.** Goods consignments the platform's carrier delivers (not a seller's own delivery, a store pickup or samples), of opted-in suppliers, from a located origin in the site's city. At least two, at most `commerce.shared_transport.max_stops` (4). Others in the cart travel apart. |
| S5 | **Compatible loads, capacity.** Every stop's load must be known (TD-19 V3; `load_unknown` otherwise). The combined load is the sum of weights and volumes, the longest and heaviest piece of any. The trip's vehicle is the smallest available class (TD-19's `logistics.vehicles.capacities`) that carries it within `commerce.shared_transport.fill_bps` (90%) of its weight and volume and its longest piece outright, no larger than `commerce.shared_transport.max_vehicle` (truck) (`over_capacity` otherwise), and no larger than the largest vehicle the site says reaches it (`site_too_small`; a site that has not said is allowed, shown as TD-19's review). |
| S6 | **Timing.** The trip leaves when its slowest stop is ready (its lead days); a stop may wait at most `commerce.shared_transport.max_wait_days` (2) working days beyond its own readiness (`timing` otherwise). The trip's promise is Logistics' for the combined load with the slowest lead days; every stop's promised date is the trip's. |
| S7 | **Pickup order and windows.** Stops are ordered furthest first, by the distance between their PIN code and the site's (a proxy until a carrier routes, §7 item 3), ties by supplier and origin. Each gets a window of `commerce.shared_transport.stop_minutes` (60) in turn from `start_hour` (9:00 IST); all must end by `end_hour` (17:00) (`windows` otherwise). Ops may change the order and windows before any stop leaves (S12). |
| S8 | **The trip's freight.** Logistics' quote for the combined parcels from the first stop's PIN code to the site, with the slowest lead days and the declared value of all (its margin as configured), plus `commerce.shared_transport.stop_charge_paise` (₹150) for each further stop, before GST. Offered only when it is at least `commerce.shared_transport.min_saving_bps` (5%) below the stops' own freights together (`no_saving`), and no stop's share is above its own freight (`share_over_own`): nobody is worse off for sharing. The carrier unserving the trip is `not_serviceable`. |
| S9 | **How freight is shared.** `commerce.shared_transport.allocation`: by `weight` (the default), `volume`, `value` (the goods' value with GST) or `equal`. Each stop's share is the trip's freight times its part of the basis, in whole paise by the **largest remainder**: each takes the floor, and the paise left go one each to the largest remainders, ties to the earlier stop. The shares always add up to the trip's freight exactly (a tested property); a basis of zero for all is shared equally. GST is each share's own, half-up at freight's rate (each order's freight is its own invoice line); the trip's GST shown is their sum. Unloading stays each consignment's own (TD-09 F2), added to its share. |
| S10 | **Disclosed before the buyer opts in.** The cart shows the trip on offer, or why not: the vehicle, the pickup day and promise, the stops in order with their windows, the rule in words, and for each consignment its share, its GST and its own freight apart; the trip's freight and the saving. Opted in, each consignment's freight in the cart is its share (with its unloading). |
| S11 | **Frozen at placement.** In the checkout's transaction, `commerce_shared_trips` and one `commerce_shared_trip_stops` row per seller order keep the trip as shown: the rule, the vehicle, the day, the order and windows, each share, its basis and the stop's own freight. A trigger refuses any change to a stop but its order and window, and any delete. Each order's frozen freight (TD-09 F3) is its share. |
| S12 | **Each supplier keeps its own order, liability and proof.** A stop is its seller order as before: its own acceptance, its own shipment booked at acceptance (its own AWB, e-way bill, tracking, the carrier's proof of delivery and TD-19 handover), the buyer's own receipt of it (TD-10), its own claims and returns (TD-11). The trip holds no goods and no money. At acceptance a stop's shipment is booked ready on the trip's day (never before its own lead days) with its stop, the windows and the vehicle in the carrier's note; a supplier that accepts too late to be ready that day ships alone (`off_trip`) as its own booking says, the trip left out of its note, its share unchanged. Ops (`commerce:manage`) may change the order and windows while no stop has left; the change names the version read (409 `TRIP_CHANGED`) and is audited. |
| S13 | **A cancellation or failure is its own stop's.** A stop cancelled (declined, not accepted in time, cancelled by the buyer, Ops or the system, or back with the supplier) refunds its own order with its own share, as any cancellation refunds an order's freight; a return gives back its own share by TD-11's R4. The other stops' shares never change: the platform carries a cancelled stop's part of the vehicle. A failed delivery is that order's (its shipment, TD-09's exception for it alone). The trip goes on with the rest; it is `cancelled` when every stop is. |
| S14 | **Who sees what.** The buyer of the checkout sees the whole trip. A supplier sees, on its own order only, the trip's day, its own stop number, the number of stops, its window and the vehicle: never another supplier's name, goods, prices or share, nor the buyer's freight. Ops (`commerce:read`, city-scoped staff to theirs) see every trip. Another buyer or supplier gets 404. |

## 3. Data model (`core_api`, migration `0191_shared_transport`)

- `commerce_shared_transport_suppliers`: `seller_org_id` (PK), `opted_in`, `version`, `updated_by`, timestamps.
- `commerce_shared_trips` (`trp_`): `checkout_id` (unique), `customer_id`, `buyer_org_id`, `city`, `vehicle_class`, `allocation`, `stops`, `freight_paise` (the trip's, before GST), `gst_rate_bps`, `gst_paise` (the shares' GST together), `own_freight_paise` (the stops' own freights together), `stop_charge_paise`, `lead_days`, `pickup_date`, `promised_date`, `version`, `sequenced_by`, `sequenced_at`, timestamps. Checks: the money is not negative, the trip saves (freight ≤ own), at least two stops.
- `commerce_shared_trip_stops`: `order_id` (PK, the seller order), `trip_id`, `seller_org_id`, `seq`, `window_from`, `window_to` (HH:MM IST, from before to), `basis` (grams, litres, paise or 1), `weight_grams`, `volume_litres`, `share_paise`, `share_gst_paise`, `own_freight_paise` (share ≤ own). Indexed by trip and by supplier. Kept as written but for `seq` and the window (a trigger).

No personal data: the site's address stays with the checkout; the trip keeps its city only.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/cart?addressId=…&shared=1` (and `contextId`, `/v1/cart/emi-options`) | as before | `sharedTrip`: the trip on offer or why not (S10), null when the pilot does not apply; `shared=1` prices the cart with it (S3) |
| `POST /v1/checkouts` | as before | `sharedTrip: { tripFreightPaise }` opts in (S3). 409 `SHARED_TRIP_UNAVAILABLE`, `SHARED_TRIP_CHANGED` |
| `GET /v1/checkouts/:id/shared-trip` | the checkout's customer | `trip`: the trip with every stop (its supplier, window, share, GST, own freight and where its order stands), or null; another's checkout 404 |
| `GET` · `PUT /v1/orgs/:orgId/shared-transport` | `org:orders:read` · `org:orders:manage` | S2: `optedIn`, `version`. 409 `OPT_IN_CHANGED` |
| `GET /v1/orgs/:orgId/seller-orders/:id/shared-trip` | `org:orders:read` | S14: `trip` (its day, own stop, number of stops, window, vehicle, status) or null |
| `GET /admin/shared-trips` · `/:id` | `commerce:read` | Ops: trips by status, newest first (city-scoped); one with every stop |
| `POST /admin/shared-trips/:id/sequence` | `commerce:manage` | S12: the stops in their new order with windows, and the version read. 409 `TRIP_CHANGED`, `TRIP_UNDER_WAY`; 422 `SEQUENCE_INVALID` |

Writes by one person are limited per hour (`commerce.fulfilment.changes_per_hour`). Audited:
`commerce.shared_trip.planned` (with the checkout), `commerce.shared_trip.sequenced`,
`commerce.shared_transport.opted`. A stop's status is read from its order and shipment:
`awaiting_acceptance`, `booked`, `off_trip`, `collected`, `delivered`, `cancelled`; the trip's
from its stops: `planned`, `under_way`, `done`, `cancelled`.

## 5. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.shared_transport.enabled` | off | default, `party:<buyer org>` | S1 |
| `commerce.shared_transport.max_stops` | 4 | default | S4 |
| `commerce.shared_transport.fill_bps` | 90% | default | S5 |
| `commerce.shared_transport.max_vehicle` | truck | default | S5 |
| `commerce.shared_transport.max_wait_days` | 2 | default | S6 |
| `commerce.shared_transport.start_hour` · `end_hour` | 9 · 17 | default | S7 (start before end) |
| `commerce.shared_transport.stop_minutes` | 60 | default | S7 |
| `commerce.shared_transport.stop_charge_paise` | ₹150 | default | S8 |
| `commerce.shared_transport.min_saving_bps` | 5% | default | S8 |
| `commerce.shared_transport.allocation` | `weight` | default, `party:<buyer org>` | S9 |

What each vehicle carries stays TD-19's `logistics.vehicles.capacities`.

## 6. Screens

- **Web** (en, hi, kn): at checkout, "Share one vehicle": the vehicle, the day, each supplier's part with its window, its share against its own freight, the rule in words and the saving, or why sharing is not on offer; a tick prices the order with it (as a store pickup does). On an order, the shared trip: the vehicle, the day, every stop with its window, share and where it stands.
- **Seller Hub** (English): "Shared transport" (the supplier's opt-in, on or off); on an order, "Shared trip": its stop of how many, the window, the day and the vehicle, beside the order's own handovers.
- **Ops**: none yet; the API is complete (§7 item 6).

## 7. Owner to confirm, and left for later (explicit)

1. **Every default in §5**, and above all whether the platform should carry a cancelled stop's part of the vehicle (S13), as built, or re-share it among the rest (which would change a placed order's money and needs the buyer's consent again).
2. **A booking the carrier sees as one vehicle.** Each stop's shipment is booked apart (its own proof and liability) with the trip's day, its stop and window and the vehicle in its note; the carrier's interface has no multi-pickup booking (logistics.md Q1). Until the logistics partner offers one, the carrier bills each shipment as before and the platform carries the difference, as it does when a carrier's rate moves (the existing `freight_differs` audit records it). The trip's saving is real for the buyer only once the partner bills a trip.
3. **Several nearby sites** in one trip are not built (one site per trip).
4. **The pickup order** is by PIN code distance, a proxy; a carrier's or map's route can replace it. Ops can reorder.
5. **Loads that must not travel together** (wet cement with tiles, chemicals) are not checked; only size, weight and length are. A category rule needs the owner's list.
6. **Ops' screen** for trips (list, reorder) comes with the UI screens; the API is built.
7. **Messages**: the suppliers are not sent the trip's window (they see it on the order); the carrier is told in its note. When Ops reorder a trip after some stops were booked, those bookings' notes are not rewritten (the carrier has no call to amend one): Ops tell the carrier, and the trip's page is the record.
8. **Merging**: migration 0191 is chained on 0185's snapshot; the lane rechains it at the batch. The id prefix `trp` is new.
9. **Left by the review (2026-11-18), each low:**
   - The checkout names only the trip's freight (S3). A rule or a pickup day that changed between the cart and the checkout while the freight stayed the same places the trip as it then stands (the order shows it); naming the rule and the day too would refuse it.
   - Ops' list reads the newest 200 trips and filters by status and city after reading, each trip's stops and shipments read in turn; pages and filters in SQL come with Ops' screen (item 6). City-scoped staff match a trip by its city's name: the trip keeps no PIN code.
   - A reorder locks the trip, not its stops' orders: a stop dispatched in the same instant leaves the reorder in place.
   - When every other stop is cancelled, the one left is still booked for the trip's day (it may wait up to `max_wait_days`) with the trip in its note.
   - The trip's own row has no keep-as-written trigger (its stops have); only `placed` and Ops' reorder write it.
   - A person's export does not list the trip apart from their checkout and orders (it holds their ids, amounts and windows; no personal data).
   - Only the switch and the rule are per buying business (`party:<org id>`); the limits (stops, fill, wait, windows, charge, saving) are the platform's. Whether a business may set its own longest wait is the owner's to say.
10. **Never with a bank transfer (batch 13 review, MEDIUM, fixed).** A trip's ready and pickup days
    are fixed at checkout (S11) and a stop that cannot be ready on that day is booked alone; a
    checkout paid by bank transfer (material-bank-transfer.md) may be paid up to 72 hours later,
    so its stops would leave the trip while the buyer had paid the shared freight. A checkout
    asking both is refused (`SHARED_TRIP_UNAVAILABLE`, 409) before anything is priced or held.
    The web still shows both choices and names the refusal; hiding one when the other is ticked
    is left. **For the owner:** whether to offer the two together by fixing the trip's day when
    the money arrives instead.
11. **An unpaid checkout's trip (batch 13 review, LOW, left).** Until a checkout is paid its trip
    reads as planned in Ops' list (its stops as awaiting acceptance); an unpaid checkout that
    expires cancels its orders and the trip with them. Nothing is booked meanwhile.

## 8. Tests

- `services/core-api/test/shared-transport-rules.test.ts` (pure): the largest-remainder allocation always adds up to the total exactly, never negative, within a paisa of the exact share, ties to the earlier stop (fast-check properties), each basis; combined loads and the trip's vehicle within the fill, the largest allowed and the site; the timing; the order and windows; every reason not to offer; the shares' GST.
- `services/core-api/test/shared-transport.test.ts`: off by default; a supplier's opt-in, versioned, by its own members only; the trip on offer with its allocation disclosed, priced with it on `shared=1`; a checkout opting in placed with each order's freight its share, frozen and kept as written; a changed or vanished trip refused; each stop's shipment booked for the trip's day with its note; a supplier sees its own stop only, another supplier and another buyer nothing; a stop cancelled refunds its own share, the others' unchanged; Ops reorder with the version, not once a stop has left.
- `apps/web/test/shared-transport.test.ts`, `apps/seller/test/shared-transport.test.ts`: the words for a trip, a stop and why not, in each language; the forms' readers.
