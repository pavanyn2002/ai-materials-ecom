# Buyer-chosen transport: the seller's delivery, a courier, a truck or a pickup

**Status:** built (TD-30, 2026-11-25); waits for the batch gate. Source: the plan's Phase FN
row TD-30 (owner, 2026-11-25: "at checkout the buyer chooses the seller's delivery, a courier
(parcels) or a truck with the vehicle type, sees each choice's price and slot where the seller
offers it, and the choice flows to the seller's dispatch, the vehicle check (TD-19) and shared
trips (TD-24)"), and what it builds on:
Logistics' freight quotes ([logistics.md](logistics.md)), TD-09's consignments, frozen freight and
work queue ([supplier-fulfilment.md](supplier-fulfilment.md) F2–F4), TD-19's vehicle classes,
capacities and checks ([handover.md](handover.md) V1–V8, P1), TD-24's shared trips
([shared-transport.md](shared-transport.md) S4) and store pickup
([trade-extras.md](trade-extras.md) E4).

## 1. Purpose and boundary

A contractor ordering forty bags of cement wants it on a tempo tomorrow morning, not split into
parcels; a homeowner ordering two boxes of fittings wants a courier; a builder ordering six-metre
pipes needs to know an LCV is coming, not a mini truck. Today a consignment from a seller's
location goes with the platform's carrier (its vehicle picked by the load, TD-19 V5), a city-wide
offer with the seller, and the buyer may only tick a store pickup. TD-30 lets each seller say which
ways it offers to bring its goods and at what rate, and lets the buyer choose one per consignment
at checkout, seeing each option's price and earliest slot. The choice is kept with the order and
used by the seller's work queue, the vehicle check before dispatch and shared trips.

It does **not**: book a truck with a transport aggregator (a seller-carried option is the seller's
to arrange, as its own delivery is today); price the platform carrier's larger vehicles (the
courier is the carrier for parcels; its rate stays Logistics'); change how freight is invoiced or
released (it stays the platform's freight line, marketplace-orders.md Q6); move money when a choice
changes after placement (§7 item 3); add vehicle classes (TD-19's five stand).

## 2. Decisions

| # | Decision |
|---|---|
| T1 | **A switch, off by default.** `commerce.transport_choice.enabled`, per buying business (`party:<org id>`); a person's own checkout follows the default. Off: every consignment goes as before, whatever cards sellers saved. |
| T2 | **A seller offers choice by its transport card.** In Seller Hub a member who manages orders (`org:orders:manage`) saves the card: whether it is in force, courier on or off, store pickup on or off, its own delivery's rates (or not offered), the trucks it can send (each class with its rates), the working days it needs to arrange a vehicle once the goods are ready (0–7), and its delivery window (IST hours). Versioned: a stale save is 409 `CARD_CHANGED`. A card in force offers at least one way (422 `CARD_INVALID`). No card, or a card not in force: the seller's consignments go as before. |
| T3 | **Four ways.** `seller` (the seller's own delivery, a vehicle of its choice), `courier` (the platform's carrier, parcels only), `truck` with a vehicle class (a vehicle of that class for this consignment alone, arranged by the seller), `pickup` (the buyer collects, E4). Courier and pickup need a location (a city-wide offer has no origin for a carrier or a counter); the seller's ways do not. A courier order is a platform delivery (`delivery_mode = platform`); the seller's delivery and a truck are the seller's (`seller`); a pickup is `pickup`. |
| T4 | **The trucks are TD-19's classes.** Tempo = `three_wheeler`, mini truck = `mini_truck`, LCV = `pickup_truck`, HCV/trailer = `truck`. What one carries is `logistics.vehicles.capacities` with the seller's own scope (`party:<seller>`), so a seller whose HCV is a 40-foot trailer says so there. |
| T5 | **Courier is for parcels.** Offered only when the load is known (V3) and its heaviest piece, its longest piece and its total weight are within `commerce.transport_choice.courier_max_piece_kg` (30), `…courier_max_length_mm` (1,200) and `…courier_max_total_kg` (100); else `not_parcel` or `load_unknown`. Priced by Logistics as today, with TD-09's unloading; its slot is the carrier's promise. The carrier not serving it is `not_serviceable`. |
| T6 | **Distance bands are PIN code zones**: `local` (the same PIN code), `city` (the first three digits, the sorting district; a city-wide offer to its own city), `region` (the first two), `outstation`. Sellers' locations carry no coordinates, so a band in kilometres would be a guess; zones are what the mock carrier already prices by. A rate card gives a price per band before GST; a band without a price is not served (`out_of_range`). |
| T7 | **Each truck is checked before it is offered.** TD-19's check (V6) of the consignment's load against that class with the seller's capacities and the site's facts: `unsuitable` (too small, larger than the site takes, nothing carries it) is shown with its reasons and cannot be chosen; `review` (load or site facts unknown, a heavy or long piece) can be chosen and says so. The seller's own delivery carries TD-19's check as before (its fleet, no vehicle named). |
| T8 | **Price.** The seller's rate for the band, plus GST at the freight SAC's rate (`invoice.freight.sac`), half-up: the same freight line as the carrier's. Unloading by the seller is `with_seller` (TD-09 F2: a charge is a later extra). A pickup costs nothing. |
| T9 | **Earliest slot.** Courier: Logistics' promise. Seller and truck: the goods' lead days plus the card's days to arrange a vehicle, in working days (IST, the logistics holidays), in the card's window. Pickup: the lead days, in the counter's hours (TD-19 P1). The order's promised date is the chosen option's day. |
| T10 | **The default and the choice.** The cart is priced with the buyer's choice per consignment (`transport=` on the cart, `transport[]` at checkout), else the default: the cheapest way delivered (total with GST), ties to the earliest day, then courier, the seller's own, then trucks smallest first. A store pickup stays the existing pickup tick (E4), offered only when the card says so (422 `PICKUP_NOT_OFFERED`). A consignment nothing can bring is `not_serviceable`, as a carrier that does not serve a PIN code is today. |
| T11 | **Checkout names what it was shown.** Each choice names its consignment, way, vehicle and the total with GST shown. Not available now: 409 `TRANSPORT_UNAVAILABLE`; another total: 409 `TRANSPORT_CHANGED` (nothing held, nothing charged). A choice for a consignment not in the cart, of a seller without a card in force, twice for one consignment, or for one collected at the counter: 422 `TRANSPORT_INVALID`. |
| T12 | **Frozen at placement.** In the checkout's transaction `commerce_order_transport` keeps, per seller order with a card, the way, the vehicle, the band, the freight and GST, the slot, the check and every option as shown. The order's frozen freight (TD-09 F3) is its carriage. |
| T13 | **Where the choice goes.** The supplier's work queue shows each order's way, vehicle and slot, and a change asked (F4). Before its own vehicle leaves (V8), an order whose buyer chose a truck is checked against that class when the supplier names none, and another class is refused (409 `VEHICLE_NOT_CHOSEN`): the buyer chose and paid for it. A shared trip (TD-24) takes only courier consignments: a truck is a vehicle for this consignment alone, the seller's own delivery is the seller's, and a pickup travels with nobody. |
| T14 | **A change after placement needs the seller's agreement.** The buyer of the checkout asks for another of the seller-carried options shown at placement (the seller's own delivery, or a truck of another class) while nothing of the order has left (paid or accepted, no part dispatched). The supplier agrees or declines, with a note. One ask open at a time (409 `TRANSPORT_CHANGE_OPEN`), at most `commerce.transport_choice.change_asks_per_order` (3) per order (409 `TRANSPORT_CHANGE_LIMIT`); the buyer may withdraw one. An agreement is checked again under the order's lock; the order then goes by the new way and vehicle (T13). **The freight paid does not change**: a dearer way the supplier agrees to carry at the price paid, or asks the difference as a TD-09 extra the buyer approves; a cheaper one refunds nothing (§7 item 3). Courier, pickup and shared-trip orders cannot change (409 `TRANSPORT_CHANGE_NOT_ALLOWED`): their bookings are the carrier's or the counter's; cancel and order again. |
| T15 | **Who sees what.** The buyer of the checkout sees the options, the choice and its asks. The supplier sees, on its own orders, the way, vehicle, band, slot and asks, and its own carriage's money only for the ways it carries (never the courier's freight, F4). Another buyer or supplier gets 404. |

## 3. Data model (`core_api`, migration `0211_buyer_transport`)

- `commerce_transport_cards`: `seller_org_id` (PK), `active`, `courier`, `pickup`, `own_rates` (jsonb: a price in paise per band, or null when not offered), `trucks` (jsonb: each class with its rates), `prep_days` (0–7), `window_from`, `window_to` (whole hours IST, from before to), `version`, `updated_by`, timestamps.
- `commerce_order_transport`: `order_id` (PK, the seller order), `checkout_id`, `customer_id`, `seller_org_id`, `mode`, `vehicle_class` (a truck's only), `band`, `freight_paise`, `freight_gst_paise` (the chosen way's, before TD-09's unloading), `earliest_date`, `window_from`, `window_to`, `check_status`, `options` (jsonb, every option as shown), `version`, timestamps. Checks: the way and class agree (a truck has a class, nothing else has one), the money is not negative.
- `commerce_transport_changes` (`tcr_`): `order_id`, `seller_org_id`, `customer_id`, `from_mode`, `from_vehicle`, `to_mode`, `to_vehicle`, `status` `asked` · `agreed` · `declined` · `withdrawn`, `note` (the supplier's, ≤ 300), who and when. One `asked` per order (a partial unique index).

No personal data: the buyer gives no words with an ask; the site stays with the checkout.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/cart?addressId=…&transport=…` (and `contextId`, `/v1/cart/emi-options`) | as before | each consignment's `transport`: the band, every option the card offers with its price, slot and check, the one priced and a choice not on offer; `transport` is `<seller>~<location or city>~<way>[~<class>]`, comma-separated (T10) |
| `POST /v1/checkouts` | as before | `transport: [{ sellerOrgId, locationId, mode, vehicleClass?, totalPaise }]` (T11). 409 `TRANSPORT_UNAVAILABLE`, `TRANSPORT_CHANGED`; 422 `TRANSPORT_INVALID`, `PICKUP_NOT_OFFERED` |
| `GET` · `PUT /v1/orgs/:orgId/transport-card` | `org:orders:read` · `org:orders:manage` | T2. 409 `CARD_CHANGED`; 422 `CARD_INVALID` |
| `GET /v1/orgs/:orgId/seller-orders/:id/transport` | `org:orders:read` | T15: the choice and its asks, or null |
| `POST …/seller-orders/:id/transport/changes/:changeId/agree` · `/decline` | `org:orders:manage` | T14. 409 `TRANSPORT_CHANGE_DECIDED`, `ORDER_INVALID_STATE` |
| `GET /v1/checkouts/:id/orders/:orderId/transport` | the checkout's customer | the choice, the options as shown and the asks, or null |
| `POST /v1/checkouts/:id/orders/:orderId/transport/changes` · `/:changeId/withdraw` | the checkout's customer | T14: `{ mode, vehicleClass?, version }`. 409 `TRANSPORT_CHANGE_NOT_ALLOWED`, `TRANSPORT_CHANGE_OPEN`, `TRANSPORT_CHANGE_LIMIT`, `TRANSPORT_VERSION_CHANGED`, `ORDER_INVALID_STATE`; 422 `TRANSPORT_INVALID` |
| `GET /v1/orgs/:orgId/seller-orders/queue` | as before | each order's `transport` (T13) |
| `POST /v1/orgs/:orgId/seller-orders/:id/dispatch` · `/parts` | as before | 409 `VEHICLE_NOT_CHOSEN` (T13) |

Writes by one person are limited per hour (`commerce.fulfilment.changes_per_hour`). Audited:
`commerce.transport_card.saved`,
`commerce.seller_order.transport_chosen` (with the checkout),
`commerce.seller_order.transport_change_asked|agreed|declined|withdrawn`. No new events: each
side sees an ask on the order and in the queue (§7 item 4).

## 5. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.transport_choice.enabled` | off | default, `party:<buyer org>` | T1 |
| `commerce.transport_choice.courier_max_piece_kg` | 30 | default | T5 |
| `commerce.transport_choice.courier_max_total_kg` | 100 | default | T5 (no less than a piece) |
| `commerce.transport_choice.courier_max_length_mm` | 1,200 | default | T5 |
| `commerce.transport_choice.change_asks_per_order` | 3 | default | T14 |

What each vehicle carries stays TD-19's `logistics.vehicles.capacities`; the counter's hours TD-19's
`commerce.pickup.counter_opens_hour` and `…closes_hour`; the rates are each seller's card.

## 6. Screens

- **Web** (en, hi, kn): at checkout, "How it comes" for each consignment of a seller with a card: each way with its price with GST and its earliest day and window, a truck's vehicle and whether its load needs a look, and why a way is not on offer; choosing one prices the order with it (as a pickup tick does), and the order is placed with the totals shown. On an order: the way chosen, the vehicle and the slot; "Ask the supplier to change it" listing the seller-carried options shown at placement, the ask's state and a withdraw.
- **Seller Hub** (English): "Transport options": the card (in force or not, courier, pickup, the own delivery's rates per band, each truck's rates per band, the days to arrange a vehicle, the window). On an order: "Transport chosen" (the way, vehicle, band, slot, the carriage for the ways it carries) with an ask to agree or decline. The queue's rows say the way and vehicle.
- **Ops**: none; the order's choice is in its frozen freight and audit (§7 item 5).

## 7. Owner to confirm, and left for later (explicit)

1. **Every default in §5**, above all the courier's parcel limits (invented: what one person lifts, a box under 1.2 m, a 100 kg consignment), and the switch's default off.
2. **Paying the seller for its carriage.** The buyer's freight for any way stays the platform's freight line (SAC 996812) and is released to the platform with the order (marketplace-orders.md Q6), as the brief asks. For the seller's own delivery and a truck the platform buys the carriage from the seller at the seller's own rate, settled outside the platform as the carrier's bill is: nothing in Payments pays it yet. Whether the seller's carriage should instead be on the seller's own goods invoice (a composite supply at the goods' rate) is for the **CA** and the owner; it needs Payments' invoice and release changes.
3. **Re-pricing a change.** An agreed change moves no money (T14): a refund of a cheaper way, or collecting a dearer one, comes with TD-16's partial payments or TD-12's extras collection.
4. **Messages.** An ask is not sent to the supplier, nor a decision to the buyer; both see it on the order (and the supplier in its queue). A message in three languages each is left.
5. **Ops' view** of an order's choice and asks: the API's buyer and supplier views are built; an Ops route and screen come with TD-09's Ops screen.
6. **A truck booked with an aggregator** at the aggregator's rates: needs a provider and a contract; until then a truck is the seller's.
7. **Bands in kilometres** need coordinates on sellers' locations (a geocoder); PIN code zones stand in.
8. **A later slot.** The buyer sees the earliest slot and gets it; choosing a later day (beyond the date wanted, TD-23) is left.
9. **Other paths.** An RFQ's order, a call-off, a job's purchase and a reorder take each carded consignment's default way; only the cart's checkout chooses.

## 8. Tests

- `services/core-api/test/transport-rules.test.ts` (pure): PIN code zones; a band's price; a card's checks (at least one way, rates within bounds, one entry per class, the window); the parcel test; each option's availability and reasons (no origin, out of range, not a parcel, the truck's check), price with GST and slot; the default (cheapest, then earliest, then the order of ways) as a property over random options; a choice's match and refusals; the change rule (which ways, which states, the limit).
- `services/core-api/test/buyer-transport.test.ts`: off by default and without a card nothing changes; a card saved versioned by its own members only; the cart's options with a heavy load (no courier), a light one (courier), a city-wide offer (no courier or pickup), a truck too small refused, a choice priced and an unavailable one flagged; a checkout with a truck placed with its freight, frozen, its order a seller delivery; a changed total and an unavailable way refused; pickup refused when the card says no; the queue's transport; dispatch with another class refused, with none checked against the chosen one; a courier consignment still sharing a trip, a truck not; a change asked, agreed once by the supplier only, declined, withdrawn, limited, refused for a courier order and after dispatch; another buyer and supplier get 404.
- `apps/web/test/buyer-transport.test.ts`, `apps/seller/test/buyer-transport.test.ts`: the words for each way, reason and ask in each language; the choice's and the card's form readers.
