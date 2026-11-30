# Pickup OTP and vehicle class — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-19: built against the defaults in §9 |
| **Plan task** | R2-55 |
| **Inputs** | R2 plan §6 row R2-55 (vehicle tiers, dual OTP handover), §5.3 (state machines and audit); `logistics.md` (R1-09: shipments, the carrier boundary, L4–L6, the delivery OTP as the carrier's proof, Q7); `seller-hub.md` (R1-30: the order page, the pickup address's contact); `marketplace-orders.md` §6 (Commerce books at acceptance and dispatches on `picked_up`); `marketplace-operations.md` §4.1 (exceptions); `identity.md` (OTP digests bound to their challenge, attempts, constant-time compare); `milestone-plans.md` (a settings row with defaults) |
| **Deployable** | `services/core-api` module `logistics` (pickup codes, vehicle bands, a seller route); Commerce's seller order view and exceptions; `packages/authz` and Identity's roles (`org:pickups:confirm`); `apps/seller` (the code on the order page); `apps/ops` (the code's state and a new code on the order page, the new exception); `apps/web` (the vehicle on the cart's delivery line) |

---

## 1. Purpose and boundary

Goods change hands against a code at both ends. **At the drop** nothing changes: the customer gives the carrier's driver R1's delivery OTP and the carrier reports it verified (`logistics.md` L6, Q7). **At the pickup** the carrier's driver shows a pickup code in the carrier's app and the seller's staff enter it in Seller Hub; only then does the platform count the goods as collected (`booked` → `picked_up`), dispatch the order and let the carrier's tracking move the shipment on. The code is issued by the carrier for one booking and reaches the platform only as a digest.

The **freight quote names the vehicle class** the carrier sends (two-wheeler, three-wheeler, mini truck), from the consignment's chargeable weight and Ops' weight bands; the shipment keeps it and the booking asks the carrier for it.

It does **not**:
- change the delivery OTP, its proof or Commerce's C5/M5 (Logistics R1-09);
- issue codes for pickups that are not at a seller's location: a return's pickup from a customer's site (`seller_order_return`) keeps R1's flow;
- send the code to anyone: the carrier gives it to its driver; the platform never shows, logs, audits or publishes it;
- price freight by vehicle: the carrier's rate is unchanged (L1 of `logistics.md`); the class is what to send.

| # | Invariant |
|---|---|
| P1 | A shipment from a seller's location (`materials_order`, `seller_order`, `seller_order_replacement`) booked from now on needs its pickup code: it leaves `booked` only by the code (database check: such a shipment past `booked` has `pickup_confirmed_at`) |
| P2 | The code is per shipment and per issue: its digest is HMAC-SHA256 under core-api's hash key over the shipment, the issue number and the code; a code from another shipment or an earlier issue never matches. Compared in constant time; the plain code is never stored, logged, audited or put in an event |
| P3 | A code expires at the end of the IST day after its pickup day (or after the day it was issued, if later); an expired code is refused and changes nothing |
| P4 | Five wrong entries lock the code; a locked code is refused even when right. A new code (a new issue, its attempts reset) can be asked for at most 5 times per shipment, so at most 25 guesses of a 6-digit code are ever possible |
| P5 | Confirming is idempotent: the same code again after it was accepted answers the shipment as it is; a wrong attempt is counted and audited in a transaction that commits before the refusal |
| P6 | While a shipment waits for its code, the carrier's updates are stored and held (`pending`), not applied; once the code is accepted they are applied in their order (L5 of `logistics.md` unchanged). Confirming does not set `last_event_at`, so no carrier update is made stale by it |
| P7 | The vehicle class follows the bands: chargeable weight ≤ the two-wheeler limit is `two_wheeler`, ≤ the three-wheeler limit `three_wheeler`, else `mini_truck`; the bands are a setting (defaults 20 kg and 500 kg) with `0 < two-wheeler < three-wheeler ≤ 2,000 kg` checked in the API and the database |

## 2. Data model

`logistics_shipments` gains:

| Column | Notes |
|---|---|
| `vehicle_class` | `two_wheeler` · `three_wheeler` · `mini_truck`; fixed at quote with the freight (L1). Null for shipments quoted before R2-55 |
| `pickup_code_required` | Set at booking for the kinds in P1; false for older bookings and returns |
| `pickup_code_digest` | P2; hex. Never returned by any route |
| `pickup_code_issue` | Codes issued so far (0 to 5) |
| `pickup_code_expires_at`, `pickup_code_attempts`, `pickup_code_locked_at` | P3, P4 |
| `pickup_confirmed_at`, `pickup_confirmed_by` | Who entered it (a seller member or staff) and when |

Checks: the vehicle class in its set; P1; a required code has a digest, an expiry and an issue of 1 to 5; attempts 0 to 5, locked exactly at 5.

**`logistics_vehicle_bands`** (one row, `id = 'default'`; absent means the defaults): `two_wheeler_max_grams`, `three_wheeler_max_grams`, `updated_by`, `updated_at`, with the bounds of P7.

## 3. State machine

The shipment's machine (`logistics.md` §3) is unchanged; one trigger is added and one is gated:

| From → to | Trigger | Who | Side effects |
|---|---|---|---|
| `booked` → `picked_up` | the pickup code, right, unexpired, not locked (P1–P5) | the seller's members (`org:pickups:confirm`) in Seller Hub; Ops (`logistics:manage`) for a seller who reads the code out on the phone | `picked_up` (Commerce dispatches the order), audit `logistics.shipment.picked_up` with `via: pickup_code`; then the held carrier updates applied |
| `booked` → any carrier state | carrier event | provider | only once the code is in (P6); before, the update is stored `pending` |

A code is issued with the booking (`quoted` → `booked`: the carrier books, then issues code 1, both before the transaction, as the booking itself). A new code: the carrier issues the next one, audited `logistics.shipment.pickup_code_issued` (issue and expiry only). A wrong code: `pickup_code_attempts` + 1, audited `logistics.shipment.pickup_code_refused` (attempt, locked). Refusals: `PICKUP_CODE_INVALID` (422, with `attemptsLeft`), `PICKUP_CODE_EXPIRED`, `PICKUP_CODE_LOCKED`, `PICKUP_CODE_NOT_REQUIRED`, `PICKUP_ALREADY_CONFIRMED` (another code after the pickup), `PICKUP_CODE_LIMIT` (409 each); a shipment not `booked` is `INVALID_TRANSITION`.

## 4. API

| Route | Auth | Purpose |
|---|---|---|
| `POST /v1/orgs/:orgId/shipments/:id/pickup` | `org:pickups:confirm`, org-scoped; the shipment's seller only (else 404) | `{ code }`: P1–P5. Answers the pickup's state |
| `POST /v1/orgs/:orgId/shipments/:id/pickup-code` | likewise | The carrier sends the driver a new code (P4) |
| `POST /admin/logistics/shipments/:id/pickup` · `…/pickup-code` | `logistics:manage` | The same for Ops |
| `GET` · `PUT /admin/logistics/vehicle-bands` | `logistics:read` · `logistics:manage` | The bands, with their defaults; audited `logistics.vehicle_bands.updated` |

The pickup's code state (`pickupCode`, never the code): `required`, `state` (`not_required`, `active`, `expired`, `locked`, `confirmed`), `expiresAt`, `attemptsLeft`, `issuesLeft`, `confirmedAt`. Ops' shipment view and the seller order view carry it; the public quote's consignments, Ops' shipment, the cart's consignments and the seller order's shipment carry `vehicleClass`. New permission `org:pickups:confirm` for an organisation's owners and members: the person at the dock is often not the owner.

## 5. Events

No new event. `logistics.shipment.picked_up.v1` is published once, by the code (its `at` is when the code was entered). Nothing about the code is in any event.

## 6. Calls to other modules and providers

`LogisticsProvider` gains `issuePickupCode({ providerRef, shipmentId, issue, expiresAt }) → { code }`: the carrier gives the code to its driver for that booking; the same booking and issue give the same code. `book` takes `vehicleClass`.

- **Mock:** the code is six digits of HMAC-SHA256 under the mock's webhook secret over `pickup:<providerRef>:<issue>` (the first 15 hex digits mod 10⁶), so it is deterministic and survives a restart; tests and the local stack's e2e helpers compute it from the secret (`mockPickupCode`). Refused in production with the mock.
- **The logistics partner** (chosen at procurement, `logistics.md` Q1): its adapter takes the issue as the idempotency key once its API is known.

The digest key is core-api's `CORE_API_HMAC_KEY` (`app.ts` passes it as `pickupCodeKey`).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The carrier is down when booking or issuing | 503; the shipment stays `quoted` (booking) or keeps its current code (a new one); a retry asks for the same issue |
| The carrier collects but the seller never enters the code | Its updates wait `pending`; Ops see `pickup_unconfirmed` among the order exceptions from the carrier's first held update, and can enter the code the seller reads out, or send a new one |
| The code expired or locked before the driver came | A new code from Seller Hub or Ops, five per shipment; past that Ops cancel and book again |
| Two people enter the code at once | The shipment's row lock orders them; the second sees it confirmed (P5) |
| A wrong code and the request fails after | The attempt is already committed; the refusal follows the commit |
| The carrier returns a code that is not six digits | 502 `PROVIDER_REJECTED`; nothing stored |
| Held updates and the retry job | The retry skips shipments waiting for their code, so they never crowd out deliveries waiting for their proof |
| Bookings made before R2-55 | `pickup_code_required` false: R1's flow, the carrier's update moves them |

## 8. Tests

- Unit (`pickup-rules.test.ts`, `logistics-providers.test.ts`): the vehicle class over a table of weights at and around each band's edge, and a property test over random bands and weights (monotone, matches the bands); the bands' problems; the expiry across IST midnight; the pickup state; `decideEvent` holding updates for a waiting shipment; the digest bound to shipment and issue, compared in constant time; the mock's code deterministic per booking and issue.
- Integration (`logistics-pickup.test.ts`): no pickup without the code (carrier updates held, then applied after); a wrong code counted, five lock it, the right one then refused; expired after its day; a code per shipment and per issue (another shipment's and an earlier issue's refused); a new code resets the attempts, five at most; replays idempotent; another org 404; Ops enter it; the delivery OTP unchanged (an OTP-only delivery after the code); returns need no code; the vehicle class on the quote, the shipment and the cart, following the bands Ops set; permissions; nothing about the code in audit rows or events.
- The R1 suites (`logistics.test.ts`, the marketplace fixtures' `carry`, `marketplace-operations.test.ts`) enter the driver's code before the carrier's updates; `marketplace-operations.test.ts` also lists `pickup_unconfirmed` until the code is in.
- Seller Hub (`pickup-code.test.ts`): the code field's reading, the pickup panel in each state and the vehicle in words. Ops (`marketplace.test.ts`): the code's state, the new exception kind, the vehicle. Web (`storefront-cart.test.ts`): the vehicle on the delivery line. The Playwright flows enter the code: the seller in Seller Hub (`seller.spec.ts`); Ops for sellers in the web and Ops helpers and `smoke-marketplace.ts`.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Who issues the pickup code | **The carrier, per booking, to its driver's app**; the platform keeps a digest. Whether the logistics partner supports it is unknown until procurement (`logistics.md` Q1); without it, the platform could issue the code and send it to the carrier instead (the interface takes the same shape) |
| Q2 | Who may enter it | **Any member of the seller organisation** (`org:pickups:confirm`), and Ops for a seller on the phone |
| Q3 | How long a code lives | **Until the end of the IST day after the pickup day**; five attempts per code, five codes per shipment |
| Q4 | Which weight picks the vehicle | **The chargeable weight** (the greater of actual and volumetric, `logistics.md` §2), since bulk as well as mass rules out a two-wheeler |
| Q5 | The bands | **Two-wheeler up to 20 kg, three-wheeler up to 500 kg, mini truck above** (Ops change them in `PUT /admin/logistics/vehicle-bands`; no Ops screen yet). A consignment above a mini truck's load is the carrier's to split; a larger class (a truck) comes with the carrier's API |
| Q6 | Does the class change the price | **No**: the carrier's rate stands (L1); a per-vehicle rate card comes with the carrier's API |
| Q7 | A carrier that collects without the code | **Its updates wait** and Ops see the exception; the goods are not dispatched for the platform until the code is in |
| Q8 | A replacement's pickup | **R1's flow for now** (no code): Seller Hub and Ops show only the order's own shipment's code. Codes for replacements come with a replacement card on both order pages |
| Q9 | Cancelling while the carrier says it has the goods | **Refused** (`SHIPMENT_PICKED_UP`) while a code-awaiting shipment holds carrier updates: the goods may be on the road. Enter the code (Ops can, for a seller on the phone), and the order is then a return |
| Q10 | A carrier without pickup codes | `LogisticsProvider.issuesPickupCodes`: the mock issues them; **a carrier whose endpoint is not confirmed does not**, so its bookings keep R1's pickup instead of failing at acceptance. A seller may ask for a new code only once the current one is expired or locked |
