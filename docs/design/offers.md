# Offers and inventory — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-17: built against the defaults in §9. Plan TD-08a (2026-11-07): stock freshness, ordered stock writes, connector runs and reasoned adjustments (§3.1) built |
| **Plan task** | R1-12 |
| **Inputs** | PRD §3.4 (stock goes out of sync), §5.1 (canonical products with many seller offers; the buy box), §8 (Seller Hub: stock and price by variant and location, bulk edit, low-stock alerts, file sync); R1 plan D6 (pure marketplace), D16; `materials-orders.md` (the price list this grows from), `catalogue.md` (variants, SKUs, MRP), `network.md` (eligibility, I2), `reviews.md` (R3, published reviews only), `compliance.md` K3 (who sells) |
| **Deployable** | `services/core-api` module `commerce`; the low-stock email in `services/comms` |

---

## 1. Purpose and boundary

A marketplace variant (a 600 × 600 grey tile) is sold by many sellers (D6). Each seller has **offers**: its price, MRP, stock, lead time and quantity limits for a variant at one of its **locations** (a warehouse or pickup point). Commerce keeps the offers, the locations and the stock, picks each variant's **buy box** (the offer a shopper is shown first) in a documented order, **reserves stock** for checkouts (R1-13), tells the seller when stock runs **low**, and loads offers from a seller's **CSV file**.

The offer is R1-11's price list grown up: `commerce_price_items` keeps its name and every row of it is an offer. R1-11's rows are **city-wide offers**: no location, stock not tracked, delivery to site in the city included (materials-orders.md Q2). The marketplace adds **located offers**. Project materials orders and the marketplace read the same rows, so a price or a stock count lives in one place.

It does **not**:
- hold product facts or SKUs (Catalogue), or decide who may sell (Network I2) or how a seller is rated (Reviews R3);
- carry goods, know which pincodes a location reaches or how long transit takes (Logistics, R1-09; §6's port);
- price a cart, charge shipping, take commission or decide the marketplace's GST treatment (R1-13, Pricing). Offer prices are integer paise per unit, excluding GST, as today;
- run checkout (R1-13 calls the reservation functions here) or Seller Hub's screens (R1-30). An API or Tally connector and POS are R2 (PRD §3.4).

| # | Invariant |
|---|---|
| O1 | One offer per seller, variant and location; one city-wide offer per seller, variant and city. A location belongs to one seller and keeps its code and city for ever (its offers' service area) |
| O2 | A tracked offer's available stock (on hand less reserved) is never below zero: reservations take row locks and a database check backs them. An untracked offer is always available |
| O3 | Every change to on hand or reserved writes one row to the append-only stock movement log, so each offer's movements sum to its counts |
| O4 | The buy box considers only offers that are active, at an open location, from a seller Network finds eligible now, of a sellable variant, that deliver to the buyer, with stock for the quantity, within the offer's minimum and maximum |
| O5 | Among those, the winner is the first in the documented order (§1, the buy box): lowest price, earliest delivery, higher rating, deeper stock, then the lower offer id. The order is total, so the same offers always give the same winner |
| O6 | A reservation is made once per caller reference; it is held, then released or sold, never both, and an expired hold is released |
| O7 | A tracked offer at or below its low-stock threshold publishes one alert per crossing; the alert re-arms only once stock rises above the threshold |
| O8 | A file sync applies each valid row in its own transaction and reports every problem of every other row; the same file applied twice changes nothing the second time |
| O9 | A seller changes only its own locations and offers; Ops can change any seller's; every change is audited |
| O10 | An offer's price with GST is never above its MRP, when it declares one |
| O11 | A count (a set of on hand) carries when its source saw it; a count seen before the offer's last count or last movement of on hand is recorded and never applied, so a replayed or late feed cannot write over newer stock or put back units sold since (§3.1) |
| O12 | Only a count refreshes when stock was last confirmed (`stock_observed_at`); a sale, a return, an adjustment of units received or damaged, or an edit of other terms never does |
| O13 | A reasoned adjustment (`received`, `damaged`, `counted`) names its reason and who made it, records on hand before and after, and never takes on hand below what checkouts hold (O2) |

### The buy box (O4, O5)

For a variant, a destination (a city now; a pincode once Logistics has it) and a quantity:

1. **Candidates**: the variant's active offers, at most 500, cheapest first.
2. **Eligibility** (O4). Each excluded offer gets every reason that applies: `offer_withdrawn`, `location_closed`, `seller_ineligible` (Network: not a verified, registered seller with an active payout account and a registered address now), `variant_unavailable` (not an active variant of an active product), `not_serviceable` (Logistics' port says it does not deliver there; until R1-09, an offer delivers within its own city), `below_minimum`, `above_maximum`, `out_of_stock` (tracked, and available below the quantity).
3. **Order** (O5), each step deciding only when the earlier ones tie:
   1. the **lowest price per unit** (paise, excluding GST: one variant has one HSN, so one rate);
   2. the **earliest delivery**: lead days plus transit days (0 until Logistics);
   3. the **higher seller rating**, in tenths of a star, from published reviews (Reviews R3) once a seller has at least **3**; below that a seller is **neutral at 3.0**, the middle of the scale;
   4. the **deeper stock**: available units; an untracked offer counts as deeper than any count (it says it is always available);
   5. the **lower offer id**. Ids are unique, so the order is total and the winner deterministic.
4. The **winner** is the first; the **others** follow in the same order (the storefront's "other sellers"). Ops also see the excluded offers with their reasons.

`rankBuyBox` in `offer-rules.ts` is pure: the property test in §8 checks it against the order written above.

## 2. Data model (`core_api` schema)

No column holds personal data: a location's address is a business address.

**`commerce_locations`** (`slo_…`)

| Column | Notes |
|---|---|
| `seller_org_id` | Fixed |
| `code` | The seller's own short code, `^[A-Z0-9][A-Z0-9-]{0,19}$`, unique per seller; the file sync's key. Fixed |
| `name` | Shown in Seller Hub and Ops |
| `line1`, `line2`, `pincode`, `state_code` | The address; the state is two letters, as Identity's |
| `city` | The service area until Logistics (§6). Fixed: moving city is a new location |
| `status` | `active` · `closed` |
| `updated_by`, timestamps | |

Unique (`seller_org_id`, `code`). A trigger refuses changing the seller, code or city, and deletes.

**`commerce_price_items`** (`cpi_…`, from R1-11) gains:

| Column | Notes |
|---|---|
| `location_id` | Null for a city-wide offer (R1-11's price list); else the offer's location, whose city is copied into `city` |
| `mrp_paise` | The MRP the seller declares for its stock, or null (O10) |
| `lead_days` | Days from order to delivery from this offer, 0–60, default 1 (R1-11's rows) |
| `max_quantity` | Per order, or null for no limit beyond the order's 100,000 |
| `stock_tracked`, `stock_on_hand`, `stock_reserved` | Untracked by default (R1-11's rows); a check keeps `0 ≤ reserved ≤ on hand` and zeroes both when untracked (O2) |
| `low_stock_threshold`, `low_stock_alerted_at` | O7; only on tracked offers |
| `stock_observed_at`, `stock_source`, `stock_synced_at` | TD-08a (§3.1): when on hand was last counted, by which source (`manual` Seller Hub or Ops, `file`, `api`, `tally`) and when that count reached us. Set only by a count; null until one is recorded (offers made before 0170 start with none) and on untracked offers |
| `stock_moved_at` | TD-08a: when a movement recorded here last changed on hand (a counter sale at its bill time, an order's sale or restock, a counter return, an adjustment of units received or damaged); only moves forward. Null on untracked offers |

Unique (`seller_org_id`, `variant_id`, `lower(city)`) **where `location_id` is null**, and (`seller_org_id`, `variant_id`, `location_id`) where it is not (O1).

**`commerce_stock_reservations`** (`rsv_…`): `offer_id`, `ref` (unique: the caller's key, e.g. a checkout line), `quantity`, `counted` (whether it took tracked stock), `status` (§3), `expires_at`, `created_by`, timestamps. Index (`status`, `expires_at`) for the sweep.

**`commerce_stock_movements`** (`smv_…`, append-only, a trigger refuses updates and deletes): `offer_id`, `kind` (`set` by a sync, an edit, the seller API or Tally, `reserved`, `released`, `sold`, `restocked`, and since TD-08a the reasoned `received`, `damaged`, `counted`), `on_hand_delta`, `reserved_delta`, `on_hand_after`, `reserved_after`, `reservation_id`, `source` (`sync` the file, `edit`, `checkout`, `expiry`, `cancellation`, `pos`, `pos_return`, and since TD-08a `api`, `tally`), `ref`, `actor_type`, `actor_id`, `reason` (required, 3–500 characters, with an actor, for the reasoned kinds), `observed_at` (a count's observation, a counter sale's bill time), `superseded_at` and `proposed_on_hand` (a count recorded and not applied, §3.1: its deltas are 0, it names the count it carried and the newer time it lost to), `created_at`. Index (`offer_id`, `created_at`). It is the record of checkouts' holds and sales, which write no audit row; saves and syncs write both. On hand before a movement is `on_hand_after − on_hand_delta`.

**`commerce_stock_syncs`** (TD-08a): per seller and connector (`api`, `tally`, `file`, `pos`), `last_success_at`, `last_failure_at` with `last_failure_code`, and `failures` (runs failed since the last clean one). In Commerce beside the stock it describes, so the file sync records here directly and the seller API, Tally and the counter through their ports.

## 3. State machines

**Location**: `active` ⇄ `closed`, by the seller or Ops, audited. A closed location's offers leave the buy box and come back when it reopens.

**Offer**: `active` ⇄ `withdrawn` (as R1-11), by a save or a sync row.

**Reservation**:

| From → to | Trigger | Side effects |
|---|---|---|
| — → `held` | `reserve(offerId, quantity, ref)` | Tracked: under the offer's row lock, `reserved += quantity` if available, else 409 `OUT_OF_STOCK`; a `reserved` movement |
| `held` → `released` | `release(ref)`, or the sweep once `expires_at` passed | Tracked: `reserved −= quantity`; a `released` movement (`checkout` or `expiry`) |
| `held` → `sold` | `sell(ref)` when the order is paid | Tracked: `on hand −= quantity`, `reserved −= quantity`; a `sold` movement; the low-stock check |
| `released` → `held` → `sold` | `retakeIn(ref)` (TD-07, marketplace-orders.md §11): a checkout's payment whose event came after its hold lapsed. In one transaction under the offer's row lock, only while the offer is on sale and its available stock covers the units; else 409 `OUT_OF_STOCK` or `OFFER_WITHDRAWN` and nothing changes | Tracked: a `reserved` movement, then a `sold` one, as any checkout's; the low-stock check |

A repeat of the same step returns the reservation as it is; `sell` after `released` is 409 `RESERVATION_RELEASED` and `release` after `sold` is 409 `RESERVATION_SOLD`; anything else is `INVALID_TRANSITION`. A `ref` reused for another offer or quantity is 409 `RESERVATION_REF_TAKEN`. No money moves here.

### 3.1 Stock freshness, ordered writes and reasoned adjustments (plan TD-08a)

Built 2026-11-07 for the direct-procurement roadmap's TD-08 and the TD-03/TD-08 acceptance extensions (`procurement-roadmap.md`; audit `procurement-journey-audit.md` §7.3). `stock-rules.ts` holds the rules, pure.

**Two clocks on a tracked offer.** `stock_observed_at` (with `stock_source`) is when on hand was last **counted**: the time it is known to have been right. `stock_moved_at` is when a movement recorded here last **changed** on hand. A count's *bound* is the later of the two.

**Counts and their observation.** A count is any write that sets on hand: Seller Hub's or Ops' save (source `edit`, stock source `manual`), a file row (`sync`, `file`), a seller API item (`api`), a Tally row (`tally`) and a `counted` adjustment (`edit`, `manual`). It carries when its source saw it: the item's or the file's `observedAt`, a Tally summary's `observedAt` (set at preview), else when the request reached us. A time later than receipt is taken as receipt, so a source whose clock runs ahead cannot outrank a count seen after it arrived.

| A count… | Step | Effect |
|---|---|---|
| on an untracked or new offer, or with a new value | `apply` | On hand set, a `set` (or `counted`) movement with `observed_at`; the clock takes the observation, the source and the receipt |
| repeating the offer's value, from a connector (file, API, Tally) or a `counted` adjustment | `confirm` | Nothing moves (no movement for a connector's repeat; a `counted` adjustment records its zero movement); the clock takes the observation: the count is known right as of then |
| repeating the offer's value in Seller Hub's or Ops' whole save | `none` | Nothing: the form sends every term, so an unchanged count with a price edit confirms nothing (O12) |
| equal to the `stockShown` Seller Hub's form sends back with it (the on hand it displayed) | not a count | The offer keeps the on hand it has under the lock, so a sale made while the page was open is never undone; nothing is confirmed. A different value is a count observed at the form's `shownAt`, so a sale or count recorded since makes it stale (the save answers `stale: [{ term: 'stock', … }]` and Seller Hub asks the seller to count again). A save without them (Ops, other clients) is a count as it arrives |
| seen **before** the bound | `stale` | Not applied: a movement of nothing with `proposed_on_hand`, `observed_at` and `superseded_at` (the bound). The save's other terms still apply. Answered `stale_ignored` (API, Tally, adjustment) or as the row's problem `stock_stale` (file) |

A tie applies (same instant). An offer with no clock yet (every offer before 0170) takes any count, as before.

**What moves `stock_moved_at` and what does not.** A counter sale moves it to its bill's time (never past now), so a feed counted before the units left the shelf is older than the sale; an order's sale at payment, a cancellation's restock, a counter return and a `received` or `damaged` adjustment move it to now. Holds and releases change reserved only and move neither clock. None of these refreshes `stock_observed_at` (O12): a seller selling only at the counter stays as confirmed as its last count, and confirms again with a `counted` adjustment. Untracking an offer clears both clocks.

**Prices observed late.** A seller API price item or a Tally row with `observedAt` is held to the time the offer took its current price and MRP (the first of the latest run of equal rows in `commerce_offer_prices`, CP6): a price seen before it is kept out, recorded in the audit (`commerce.offer.price_superseded`, both times) and answered `stale_ignored` with `PRICE_STALE`; without `observedAt` a price applies as before.

**Idempotent connectors.** The seller API's stock and price batches take an `Idempotency-Key` (`seller-api.md` §4.2); Tally's apply runs once per preview (K5); the file sync's rows are idempotent sets, and with `observedAt` a re-sent old file is kept out; counter bills sync once per number (seller-pos.md P3). A replay never has a second stock effect, and reservations are untouched by any count (O2 keeps on hand at or above them). A Tally row whose count already matched (`unchanged` in the preview) is applied too: it confirms the count as of the summary, so an offer fed by a daily import stays confirmed, and it is answered `unchanged` (Seller Hub offers "Confirm these counts" for a summary with nothing to change).

**Locks and the pool.** A seller API batch makes every read first (each item's offer, its location, category approval, GST rate and levies), then opens its one transaction and saves the items in offer id order, each under a savepoint, as a counter bill locks its lines (seller-pos.md P4): two batches and a bill never wait on each other in a circle, and the transaction never waits for a second pooled connection while it holds row locks. An item that still meets a deadlock or lock timeout (an order's sale locks its lines in variant order) rolls back alone and is answered `failed` with `OFFER_BUSY`; any other error fails the whole batch. An adjustment likewise reads its offer's view before its transaction.

**Connector runs.** Each run of a seller's connector is recorded in `commerce_stock_syncs`: a run is clean when every item was applied, already so, or stale (the rule working); a refused item or a refused file fails it with the first refusal's code (`NOT_FOUND`, `OFFER_INVALID`, `sku_unknown`, `FILE_INVALID`, `SYNC_FILE_INVALID`, `NUMBER_NOT_ISSUED`…), and `failures` counts failed runs since the last clean one. A file dry run or a Tally preview that reads is not a run; a Tally file that cannot be read fails it. A replayed API batch records nothing again.

**Reasoned adjustments (O13)** are the seller's manual correction path, also while its own system is down: `received` (units in, ≥ 1), `damaged` (units spoiled, ≥ 1), `counted` (on hand as counted, ≥ 0, optionally when it was counted). Each needs a reason (3–500 characters) and is recorded with its actor, before and after (movement and `commerce.stock.adjusted` audit; the reason is free text and may name people, so it stays on the movement and the audit row points to it). A count kept out is audited too (`commerce.stock.count_superseded`: source, proposed and current on hand, both times). Refusals: 422 `ADJUSTMENT_INVALID`, 409 `STOCK_UNTRACKED` (set a count on the offer first), 409 `STOCK_BELOW_RESERVED`. When the system comes back, its counts observed after the seller's corrections apply and older ones are kept out, so reconciliation is ordered by observation, not by arrival.

**Open, owner to decide: a feed that always lags.** On a busy offer a seller system whose counts arrive later than the next sale (an ERP exporting hourly while the counter sells every few minutes) is kept out every time, so its counts never land. Two options: (a) *rebase* a stale count by the movements recorded after its observation (count minus what sold since, plus what came back), safe only if the seller's system does not also receive our orders and counter bills (Tally does, through the export, §6.1 of `seller-api.md`: rebasing would then take them twice); (b) leave counts as they are and *alert* the seller when an offer's counts from one connector have been `stale_ignored` several times running, asking it to send `observedAt` from its count or to count in Seller Hub. Built today: neither; each stale count is recorded (movement and audit) and the connector's run stays clean.

**Freshness limits** (settings, owner to confirm): `commerce.stock.fresh_hours.manual` 72, `.file` 48, `.api` 24, `.tally` 48 hours (1–720). `stockFreshness` reads an offer as `untracked`, `unconfirmed` (no count yet), `confirmed` (counted within its source's limit) or `stale`; TD-08b shows it to buyers and asks sellers to reconfirm. Shorter is the safe side: a stale count asks for confirmation, it never sells or refuses on its own.

**Shown to buyers and sellers (plan TD-08b, built 2026-11-07).** Freshness is judged on the server, under the limits in force when the page is read, never from raw times in the browser:

| Where | What it carries | How it reads |
|---|---|---|
| The buy box's offers (`GET /v1/commerce/variants/:variantId/buy-box`, its `others`, the alternatives and shared carts' offers, Ops' buy box) | `stockFreshness` and `stockCountedOn`, the IST calendar date of the count's observation (null when untracked or never counted). Never the count (Q11), and never the time: the moment would tell a competitor when each seller's system syncs. Ops' buy box adds `stockCountedAt`, the moment | `confirmed`: "Stock counted by the seller on 5 Nov 2026"; `stale`: "Stock last counted on 5 Nov 2026; the seller confirms it when accepting your order"; `untracked` or `unconfirmed`: "Stock not counted online; the seller confirms it when accepting your order" (`apps/web` `lib/storefront/buy-box.ts` `availabilityOf`, `availabilityText`). The product page says it in the winner's facts and under each other seller; the compare page adds a Stock row for each column's winner |
| The seller's and Ops' offer views (`GET /v1/orgs/:orgId/offers`, `/admin/commerce/offers`, a save's and an adjustment's answer) | `stockFreshness` beside `stockCounted` | Seller Hub's offers list: "Counted 5 Nov 2026", "Count again: last 5 Nov 2026" or "Not counted yet", a "To count again" figure and filter (`?count=1`) over the same set as readiness's `stock_unconfirmed`: on sale, at an open pickup address, the count stale or never taken (`apps/seller` `lib/offers.ts` `toCountAgain`) |
| The seller's readiness (`seller-hub.md` §3.1) | Each pickup address's offers on sale by freshness; `stock_unconfirmed` for an open address with stale or uncounted ones | A missing item linking to that address's offers to count again; it never blocks selling |

**A count is never a reservation.** Freshness ranks nothing and refuses nothing: the buy box, the cart and checkout behave as before (checkout reserves what is available, O2), and the seller still accepts or declines each order within its window (`commerce.orders.accept_within_hours`). The words say so: a stale or uncounted count is one "the seller confirms when accepting your order", and a confirmed one is a date, not a promise of goods held. Not built (TD-08 follow-up): a reconfirmation request with a deadline and expiry.

**The manual path in Seller Hub (plan TD-08c, built 2026-11-07).** The reasoned adjustments above are the seller's way to keep stock right when its own system is down or stock moves outside it, without core-api changes (`apps/seller` `lib/adjustments.ts`, pure; `app/(hub)/offers/stock-forms.tsx`, `stock-actions.ts`). Owners only, on tracked stock at one of the seller's pickup addresses (a city-wide price-list offer is Ops'):

- **"Adjust stock"** on the offer page: what happened (Received, Damaged or lost, Counted), the units (1 or more received or damaged; a count is every unit on hand, held ones included, 0 or more) and a reason (3–500 characters). A count is observed at the moment the page read the offer, taken before the read: a sale, return or newer count recorded since makes it stale, kept on record and not applied, and the seller is told so in words and asked to count again; it is never sent as "now".
- **"Confirm this count"**, one tap on the offer page and on each "Count again" row of the offers list: a `counted` adjustment of the on hand the page showed, reason "Confirmed as counted", observed at the page's read. It confirms the count as of then (freshness `confirmed`, source `manual`) and moves nothing. It cannot undo a sale or a reservation: a sale since the page loaded moved `stock_moved_at` past its observation, so it is stale; a hold changes reserved, never on hand, and a count is never below reserved (`STOCK_BELOW_RESERVED`).
- **Once only.** Each form is rendered with its own `Idempotency-Key` (a UUID in a hidden field), kept across a resubmit of that form, so a double tap or a retried request moves stock once; the next render has a new key. The same key with other figures (a form resubmitted after going back and changing it) is refused `IDEMPOTENCY_KEY_REUSED` and the seller is pointed to the fresh form.
- **What the seller is told**, as the page's notices: units received or damaged recorded, a count recorded or confirmed ("Buyers see the stock as counted today"); refused, in words: a stale count, `STOCK_BELOW_RESERVED` (held units are still the seller's to ship), `STOCK_UNTRACKED`, `ADJUSTMENT_INVALID`. Each change shows in the offer's stock movements with its reason.
- **Reconciliation on recovery** is the ordering above: when the seller's API, file or Tally comes back, its counts observed after these corrections apply and older ones are kept out (`stale_ignored`, or the file row's `stock_stale`), so a late feed never writes over a correction made while it was down.

## 4. API

New permission **`org:offers:manage`** (organisation owners): a seller's own locations, offers and file sync. Reading them takes **`org:orders:read`**, as the price list's read already does. Ops read with `commerce:read` and change with `commerce:manage`.

Public (no sign-in, 240 a minute per client, in `public-operations.json`):

| Route | Purpose |
|---|---|
| `GET /v1/commerce/variants/:variantId/buy-box?city=&pincode=&quantity=` | The winner and the others: price, MRP, unit, GST rate, minimum, maximum, delivery days, and a seller card each (compliance K3: name, GSTIN, registered address, rating). Stock counts are not shown (Q11); TD-08b adds each offer's `stockFreshness` and the date of its count, `stockCountedOn` (§3.1). An unknown or unsellable variant has no winner |

Seller (org-scoped, the API Seller Hub builds on):

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/orgs/:orgId/locations` | `org:orders:read` | Its locations |
| `POST /v1/orgs/:orgId/locations` | `org:offers:manage` | `code`, `name`, `line1`, `line2`, `city`, `stateCode`, `pincode`; 409 `LOCATION_CODE_TAKEN` |
| `PUT /v1/orgs/:orgId/locations/:locationId` | `org:offers:manage` | Name, address lines, pincode, `status` |
| `GET /v1/orgs/:orgId/offers?locationId=&lowStock=` | `org:orders:read` | Its offers (city-wide and located) with SKU, title, location, stock and whether low |
| `PUT /v1/orgs/:orgId/offers` | `org:offers:manage` | One offer, upserted by variant and location: `pricePaise`, `mrpPaise`, `unit`, `leadDays`, `minQuantity`, `maxQuantity`, `stock` (null: untracked), `lowStockThreshold`, `status`. The body is the offer's whole state: what is left out takes its default. 422 `OFFER_INVALID` with the problems. TD-08a (§3.1): optional `stockShown` and `shownAt`, what the form displayed; the answer adds `stale` (terms kept out) |
| `POST /v1/orgs/:orgId/offers/sync` | `org:offers:manage` | The file sync (below) |
| `GET /v1/orgs/:orgId/offers/:offerId/movements` | `org:orders:read` | The latest 200 stock movements, with on hand before and after, the reason, the observation and a superseded count's `{ proposedOnHand, newerAt }` |
| `POST /v1/orgs/:orgId/offers/:offerId/adjustments` | `org:offers:manage` | TD-08a (§3.1): `{ kind, quantity, reason, observedAt? }` → `{ offer, movement, outcome: applied · stale_ignored }`. Takes an `Idempotency-Key`: a retry answers the first result and moves nothing again |
| `GET /v1/orgs/:orgId/stock/syncs` | `org:orders:read` | TD-08a: each connector (`api`, `tally`, `file`, `pos`) with its last clean and failed run, the failure's code and the failed runs since |

Ops (staff):

| Route | Auth | Purpose |
|---|---|---|
| `GET /admin/commerce/locations?sellerOrgId=` · `POST /admin/commerce/locations` · `PUT /admin/commerce/locations/:locationId` | read · manage · manage | As the seller's, `sellerOrgId` in the query or body |
| `GET /admin/commerce/offers?sellerOrgId=&lowStock=` | `commerce:read` | A seller's offers; with `lowStock=true` and no seller, every seller's low offers (Ops' low-stock list), at most 200 |
| `PUT /admin/commerce/offers` | `commerce:manage` | As the seller's, with `sellerOrgId` |
| `POST /admin/commerce/offers/sync` | `commerce:manage` | The file sync for a seller (Ops upload now; the seller in Seller Hub later) |
| `GET /admin/commerce/offers/:offerId/movements` | `commerce:read` | The stock log |
| `GET /admin/commerce/buy-box?variantId=&city=&quantity=` | `commerce:read` | The buy box with the excluded offers and their reasons, and each offer's rating and available stock |

Offers (seller's and Ops' views) show `stockCounted: { observedAt, source, syncedAt }` or null, and (TD-08b) `stockFreshness` read now under the limits in force (§3.1).

**File sync** (`{ csv, dryRun, observedAt? }`; `observedAt`, TD-08a, is when the file's counts were taken), shaped like the catalogue import (`/admin/catalogue/import`): a header row names the columns, in any order, case and spacing ignored. Required: `sku`, `location_code`, `price`. Optional: `mrp`, `stock`, `lead_days`, `min_quantity`, `max_quantity`, `unit`, `low_stock_at`, `status`. Prices are rupees with at most two decimals. A row is the offer's whole state: a blank `mrp` is none, a blank `stock` untracked, `lead_days` 1, `min_quantity` 1, `max_quantity` none, `low_stock_at` none, `status` active, and a blank `unit` keeps the offer's unit (`NOS` for a new one). At most 500 rows and 256 KB. The answer is one result per row: `line`, `sku`, `locationCode`, `outcome` (`create`, `update`, `unchanged` on a dry run; `created`, `updated`, `unchanged` applied; `failed`), the offer id, and every problem (`field`, `code`, `message`). A row's SKU must be in the catalogue, its location the seller's own and open, a pair once per file; offers not in the file are left as they are.

**Reservations** (in process, exported from `index.ts` for R1-13): `commerce.stock.reserve({ offerId, quantity, ref, holdMinutes? }, actor)` (30 minutes by default, at most 120), `release(ref, actor)`, `sell(ref, actor)`, each returning the reservation.

**Screens.** Ops (`apps/ops`, built): `/commerce/offers`, a seller's locations (add, close and reopen), its offers with stock and low-stock flags, and the file sync with a dry run and its per-row report; with no seller chosen, every seller's low-stock offers. Seller Hub (R1-30, first part built 2026-10-17, `seller-hub.md`): `/locations` (pickup addresses), `/offers` and `/offers/:offerId` (price, MRP, stock, limits, status and the stock log, through the seller routes above), and the bulk upload, which matches a category template's rows to canonical variants in the network module and hands the matched ones to this file sync in one call (`seller-hub.md` §4.1). Storefront (R1-16): the buy box and other sellers on the product page.

**Category approvals (R1-30).** A seller may list only in categories Ops approved for it (`seller-hub.md` S2). Seller Hub's upload refuses rows outside them; refusing them in `offers.save` and the sync itself needs a `mayOffer(sellerOrgId, categoryPath)` port here (`seller-hub.md` §6), not built yet.

## 5. Events

Published (outbox, in the transaction of the change; ids only):

| Event | Data | Comms |
|---|---|---|
| `commerce.offer.low_stock.v1` | `offerId`, `sellerOrgId`, `variantId`, `locationId` (null for a city-wide offer) | `commerce.offer_low_stock` to the seller's organisation (email and push), linking to Seller Hub's offer page |

It is published in the transaction that took on hand to the threshold or below (a sync, an edit, a sale), or that set a threshold already reached, and `low_stock_alerted_at` is set with it. A later change that keeps it low publishes nothing; one that lifts on hand above the threshold clears it (O7). The threshold is on units **on hand**, which only syncs, edits and sales move, so checkouts that come and go never make it flap. The `commerce.` route to Comms already exists (`scripts/db-reset.ts`). Nothing is consumed.

## 6. Calls to other modules and providers

In process through the commerce ports (wired in `app.ts`): Catalogue (variant facts, and **SKUs to variant ids** for the file sync, new), Network (eligibility and tax facts, as R1-11), Reviews (`rating`: published reviews only), Pricing (`gstRateBps` for the MRP check).

**Logistics port (R1-09).** `DeliveryEstimates.transitDays(origins, destination)` answers, for each origin (a location's city and pincode, or a city-wide offer's city), the transit days to the destination or null when it does not deliver there. Commerce is built with `cityServiceArea`: an origin delivers only within its own city, in 0 transit days. When Logistics lands, `app.ts` passes its implementation in `CommerceDeps.delivery`; nothing else changes.

**Checkout port (R1-13).** `stock.reserve`, `release` and `sell` above. Commerce's sweep releases expired holds.

**Wired with R1-13 (2026-10-17, `marketplace-orders.md` §6).** `DeliveryEstimates` is `logisticsDelivery`: a located origin's transit days to a destination PIN code come from the carrier (one question per PIN code), and the city rule stays for city-wide offers, a destination without a PIN code, no carrier, or a carrier that is down. Logistics' lead days read the slowest active offer of the seller for the variants (`offerLeadDays`). Checkouts hold stock for 35 minutes under refs `<order>:<line>`, sell it in the payment event's transaction (`sellIn`) and release it on the lapse (`releaseIn`); a cancellation before dispatch puts sold units back (movement `restocked`, source `cancellation`). Locations gain an optional pickup contact (`pickupContact`: name and mobile), which a platform-delivered offer needs. Offers, file rows and R1-11's price lists are refused outside the seller's approved categories (seller-hub.md S2: `CATEGORY_NOT_APPROVED`, `category_not_approved`).

No third-party provider.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Two checkouts reserve the last units at once | Both lock the offer's row in turn; the second finds too little and gets `OUT_OF_STOCK`. The database check refuses anything that would make available negative (O2) |
| The same reservation is asked for twice (a retry) | The second finds its `ref` under the lock and returns the first reservation |
| A checkout never comes back | Its hold expires; the sweep releases it with an `expiry` movement |
| Two saves create the same new offer at once | The unique index lets one in; the other gets 409 `OFFER_CONFLICT` (a file row reports it) and a retry finds the offer |
| A sync sets on hand below what checkouts hold | That row fails with `stock_below_reserved`; the seller syncs again once they finish |
| Tracking switched off while units are held | Refused the same way: held units must finish first |
| A seller turns ineligible, or a location closes | Its offers leave the buy box at once; they keep their stock and come back when it clears |
| A row of a file is wrong | That row reports its problems; the others apply. Re-running the corrected file applies the rest and leaves the applied rows unchanged |
| Comms is down when stock runs low | The event waits in the outbox; the alert is already recorded, so a retry never sends two |
| Reviews or Network change between two reads | The buy box reads them on every request; nothing is cached |
| A feed or file arrives after a sale or a newer count (TD-08a) | Its count is recorded as superseded and not applied (O11); the caller sees `stale_ignored` or `stock_stale` with the newer time |
| A connector replays a batch | With the same Idempotency-Key the first answer comes back and nothing moves; without one, an item carrying its `observedAt` is kept out once a sale or count is newer |
| The seller's system is down | The seller corrects stock with reasoned adjustments in Seller Hub; the system's later counts apply only if observed after them |
| A connector keeps failing | Each failed run is recorded with its code and counted; Seller Hub's integrations read shows it (`GET …/stock/syncs`) |

## 8. Tests

- Pure (`commerce-offer-rules.test.ts`): **the plan's verify**, a property test with fast-check: for any set of generated offers and quantity, every excluded offer has a reason and never wins or is listed, the winner and the others are in the documented order (checked against an independent tuple of price, delivery, rating, depth, id), the winner beats every other eligible offer, offers identical but for their ids fall to the lower id, and shuffling the input never changes the result. Also the rating floor, the low-stock step, the offer's checks (MRP with GST, quantities, stock against what is held) and the CSV reader (headers, quotes, rupees, blanks, per-row problems).
- Integration (`commerce-offers.test.ts`, Postgres container): locations and offers by the seller and by Ops, with audit rows; a seller cannot touch another seller's (403 on another organisation, 404 on another's offer); the file sync's per-row problems, partial application and idempotency; reservations: concurrent reservations of the last units never oversell, a retry returns the same reservation, release and sell with their movements, the sweep releasing expired holds, the movement log summing to the counts; low-stock alerts once per crossing and re-armed above; the public buy box with its seller cards and the exclusions Ops see.
- TD-08a (§3.1): pure `stock-rules.test.ts` (which counts apply, confirm or are stale, the clocks moving forward only, freshness per source, adjustment refusals); `commerce-offers.test.ts` (a price edit or a sale leaves the count's time, a count below reserved is refused, a damaged adjustment records reason, actor, before and after once per key, an older count is kept out, an older file count is a row problem, the file connector's runs); `sellerapi.test.ts` (a replayed batch has one effect, a reused key is refused, older counts and prices are `stale_ignored`, a Tally row taken before a later loss is kept out, each connector's runs); `pos.test.ts` (an API count seen before a counter sale is kept out; the counter's runs).
- R1-11's materials order tests run unchanged.
- Coverage: core-api's 80% gate; `offer-rules.ts` and `offer-csv.ts` ≥ 90% branches.

## 9. Open questions

Defaults built while the owner was away; each can change before launch.

| # | Question | Default built |
|---|---|---|
| Q1 | A new offers table, or R1-11's price list grown into it? | **Grown into it.** The table keeps its name `commerce_price_items` (ids `cpi_…`) and every row is an offer: renaming it would touch R1-11's frozen order lines (`priceItemId`), its DTOs and Ops' screens for no change in behaviour. R1-11's price-list routes read and write only city-wide rows, as before; materials orders take a seller's best offer in the site's city, which for an anchor seller is its one price-list row |
| Q2 | What a location is, and how far it delivers | **A seller's warehouse or pickup point** with a code, a name and an address; **its city is its service area** until Logistics (R1-09) gives pincode serviceability and transit times through the port in §6. A location keeps its city: moving city is a new location |
| Q3 | Stock when a seller does not track it | **Untracked means always available** (every R1-11 row). Tracking is per offer; a sync or edit sets on hand, and may not set it below what checkouts hold |
| Q4 | How long a checkout holds stock | **30 minutes** (Payments' intent window), at most 120 if the caller asks; the sweep releases what expired. **Project materials orders do not hold stock**: they skip a seller's offer that lacks stock for the line and the seller still confirms or declines. R1-13 brings reservations to both |
| Q5 | The buy box order | **Price, delivery, rating, stock depth, offer id** (§1, the buy box). Price compares the unit price excluding GST; **with a PIN code (R2-04), the landed price**: the price plus the freight for the asked quantity per unit, quoted for the five cheapest that can serve (a seller's own delivery carries none; an unquoted one keeps its price), `storefront-gaps.md` G4 |
| Q6 | Rating floor | **3 published reviews**; fewer is neutral at **3.0**, so a new seller beats a poorly rated one and loses to a well-rated one |
| Q7 | Do anchor sellers' city-wide prices compete in the marketplace? | **Yes**: they are offers with delivery included, untracked stock and 1 lead day (D6: anchor sellers sell on the same model) |
| Q8 | Low-stock alerts | **A threshold per tracked offer on units on hand, alerting at or below it, once per crossing**, to the seller's organisation by email and push; Ops see the list. No digest |
| Q9 | Who changes offers | **The seller's owners (new `org:offers:manage`) and Ops (`commerce:manage`)**; members read with `org:orders:read`. Order staff and stock staff split when Seller Hub's teams arrive (R1-30) |
| Q10 | The file's format | **CSV with a header naming the columns** (§4), rupees, a row being the whole offer, at most 500 rows: one seller's city range per file. One transaction per row, so a bad row never blocks the rest |
| Q11 | Are stock counts public? | **No**: the storefront sees only offers that can serve the quantity asked for; Seller Hub and Ops see the counts |
| Q12 | MRP | **Optional on the offer** (it is the seller's stock's printed price, which may differ from the catalogue's declared one); when given, the price with GST may not exceed it (Legal Metrology: no sale above the retail sale price) |
