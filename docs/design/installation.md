# Installation add-on — design

| | |
|---|---|
| **Status** | Draft v0.2, 2026-10-21: built against the defaults in §9; v0.2 adds the review's fixes (goods cancelled before the installation's hold is held, installations out of the unpaid-bookings cap, the paid event's amount, the cancel cutoff under the lock, Ops' board and form) and Q8 |
| **Plan task** | R2-17 |
| **Inputs** | R2 plan §6 row R2-17 and U11; ADR-0024 U11; `quick-jobs.md` (R1-25: holds, dispatch, completion, the 72-hour release, Q1–Q7); `packages.md` (R1-26: package quotes from the city's platform rates, K1–K5); `marketplace-orders.md` (R1-13: carts, checkouts, split intents, seller orders, cancellation); `samples.md` (R2-10: something extra bought with the cart); `catalogue.md` (categories, work items, net quantity); `payments-ledger.md` (holds) |
| **Deployable** | `services/payments` (a share's own purpose, no migration); `services/core-api` modules `catalogue` (a category's installation package), `commerce` (the cart's installations, the checkout's installation shares) and `projects` (installation quick jobs), migration `0084_installation`; `packages/contracts` (events); `services/comms` (choose a time); `apps/ops` (the category's installation), `apps/web` (cart, checkout, order, job) |

---

## In this product

Installation is a link between the two products of the platform (link L1 in
[editions.md](editions.md) §5): the goods come from Materials, the installer's job from Projects.
This product is Materials alone, so **no installation is offered**. Core-api answers
`installation: null` on every cart line, and any route past the offer answers `FEATURE_OFF`. Ops'
category page hides its installation card. The table `commerce_cart_installations` and the
columns below stay, empty (E3). The code of the goods side stays, so the add-on works again when
the Projects product is added and the edition is Combined. The rest of this note is the design as
built for that case.

## 1. Purpose and boundary

A customer buying tiles, laminate or wallpaper can **add installation** to the line in the cart. Ops map a **category** to an **installation package**: a quick-job package (R1-26, with a job length) built from the category's work items and priced from the city's **platform rate card**. The cart prices the installation for the line's quantity (the variant's net quantity in the package's unit, e.g. 12 boxes × 1.44 m² = 186 sq ft) and the checkout pays it with the goods in **one payment, into its own hold** (U11). The installation is a **quick job** (R1-25) from the start, linked to the seller order that carries the goods. It waits until that order is **delivered**; the customer then **chooses a time**, and the job runs as any quick job: the best-placed verified installer's time is held, Ops confirm, the installer accepts, completes with proof, and the hold is **released by the 72-hour rule** (D19) with the commission on installation. Cancelling the goods order before dispatch, or its lapse, **refunds the installation too**.

It does **not**:
- price anything new: the price is a package quote (Catalogue and Pricing, K1);
- dispatch, release or refund in a new way: quick jobs and Payments do (quick-jobs.md §3, §4);
- offer installation on trade checkouts (a business buyer), project materials lists or samples (Q7);
- cancel an installation when delivered goods are returned later: the customer or Ops cancel the job (Q6).

| # | Invariant |
|---|---|
| N1 | A line is offered installation only when its category (nearest first along its ancestry) names an active quick-job package offered in the site's city, and the line's quantity converts to the package's unit within its maximum; the quantity is the line's net quantity in that unit rounded up to two decimals, at least the package's minimum |
| N2 | An installation's price is a package quote saved in the checkout's commit, frozen (K2, Q1): the job's amount, GST and taxable value are the quote's totals, with the platform fee on top as for any quick job |
| N3 | The checkout's one payment funds a hold per seller order and a hold per installation (purpose `quick_job`); what the customer pays = goods total − discount + installations, and the customer sees that sum before paying (`PRICE_CHANGED`) |
| N4 | An installation job is dispatched only after its goods order is delivered: until then it is `unscheduled` and has no time, no booking and no vendor |
| N5 | Cancelling or lapsing the goods order before delivery cancels its installations; a cancelled installation refunds everything its hold still holds, to source (Q6 of quick-jobs.md) |
| N6 | One live installation per order line (database unique index) |

## 2. Data model (`core_api` schema, migration `0084_installation`)

**`catalogue_categories.installation_package_id`** (text null, FK `catalogue_packages`): the installation for products in the category and its descendants without their own. Set by Ops; the package must be a quick-job package (`job_minutes` set) when set.

**`commerce_cart_installations`**: `customer_id`, `variant_id` (primary key together), `created_at`. A cart line with installation ticked; deleted with the line, ignored when the line is no longer offered installation (the cart shows why).

**`commerce_checkouts.installation_paise`** (bigint, default 0): what the checkout's installations come to, platform fees included. `total_paise` stays the goods' total.

**`quick_jobs`**:
- `order_id` (text null), `variant_id` (text null): the seller order and line the installation is for; both or neither; unique (`order_id`, `variant_id`) while the job is live (N6);
- `delivered_at` (timestamptz null): when the goods order was delivered (N4);
- `starts_at` becomes nullable: null only for an installation not yet scheduled (`pending_payment`, `unscheduled`, `cancelled`, `refunding`, `refunded`), a check constraint;
- status `unscheduled`.

**Payments** (no migration): a share of a split intent may carry its own `purpose`; its hold has that purpose, the intent keeps its own (`order`). Shares without one behave as before, and their keys still replay.

## 3. State machine

Installation jobs use the quick-job machine (`QUICK_JOB`) with one state added:

| From → to | Trigger | Who |
|---|---|---|
| — → `pending_payment` | the checkout commits: the quote saved, the job written with the checkout's intent and its own hold, no time | customer |
| `pending_payment` → `unscheduled` | `payments.hold.held.v1` for the job's hold (purpose `quick_job`) | event |
| `pending_payment` → `cancelled` | `payments.intent.expired.v1` for the checkout's intent (purpose `order`, matched by intent id) | event |
| `unscheduled` → `unscheduled` | `commerce.seller_order.delivered.v1` for the job's order: `delivered_at` set; `projects.quick_job.schedulable.v1` (Comms: choose a time) | event |
| `unscheduled` → `paid` | the customer chooses a free time (delivered only, else 409 `NOT_DELIVERED`): the best-placed free installer's time is held as at booking; `projects.quick_job.booked.v1` | customer |
| `unscheduled` → `refunding` | cancelled: by the customer or Ops at any time before a time is chosen; by the system on `commerce.seller_order.cancelled.v1` for the job's order | customer, Ops, system |

From `paid` on, the job is an ordinary quick job (quick-jobs.md §3): Ops confirm, the vendor accepts, completes, the customer approves or the 72 hours release it; cancelling follows quick jobs' rules (the 4-hour cutoff once it has a time).

## 4. API

| Route | Auth | |
|---|---|---|
| `PUT /admin/catalogue/categories/:id` | `catalogue:manage` | Gains `installationPackageId` (nullable); `INSTALLATION_PACKAGE_INVALID` (422) for a package that is not a quick job |
| `GET /admin/catalogue/categories` | `catalogue:read` | Categories carry `installationPackageId` |
| `PUT /v1/cart/installations/:variantId` · `DELETE …` | customer | Tick or untick installation for a cart line; 422 `INSTALLATION_NOT_OFFERED`; answers the cart |
| `GET /v1/cart` | customer | Lines gain `installation`: null, or `{ selected, packageName, quantity, unit, amountPaise }`, or `{ selected, unavailable }` with a reason; totals `installationPaise`, `payPaise` includes it |
| `POST /v1/checkouts` | customer | Ticked installations check out with the goods (at most 5, `INSTALLATION_LIMIT`); `expectedPayPaise` includes them |
| `GET /v1/checkouts/:id` | customer | `installationPaise`; `installations: [{ jobId, orderId, variantId, packageName, quantity, unit, amountPaise, status }]` |
| `POST /v1/quick-jobs/:id/schedule` | the job's customer | `startsAt`, `notes`: an unscheduled, delivered installation takes a free time (`GET /v1/quick-jobs/slots?jobId=` lists them); 409 `NOT_DELIVERED`, `SLOT_UNAVAILABLE`, `SLOT_TAKEN` |
| `GET /v1/quick-jobs/:id`, `/admin/quick-jobs/:id` | as before | `startsAt` and `endsAt` nullable; `installation: { orderId, checkoutId, deliveredAt }` or null |

No new permissions.

## 5. Events

| Event | Data | Consumers |
|---|---|---|
| `projects.quick_job.schedulable.v1` | job, customer, order | Comms `projects.installation_schedulable`: the goods arrived, choose a time for installation |
| `projects.quick_job.cancelled.v1` | `startsAt` nullable | Comms as before |

Consumed by quick jobs: `commerce.seller_order.delivered.v1` and `commerce.seller_order.cancelled.v1` (the job's order), `payments.intent.expired.v1` with purpose `order` (the checkout's intent), each applied once by the inbox and guarded by state. Core-api's own two seller-order events are routed back to its events queue (`scripts/db-reset.ts`'s `EVENT_ROUTES` locally).

| Owner | AWS |
|---|---|
| **(owner)** | EventBridge: route `commerce.seller_order.delivered.v1` and `commerce.seller_order.cancelled.v1` to core-api's events queue, as `logistics.shipment.*` is |

## 6. Money

- **Holds.** The split intent's shares are the seller orders' (purpose `order`) and the installations' (purpose `quick_job`, reference the job id, amount = the quote's total + platform fee + its GST). One capture funds all; Payments publishes `payments.hold.held.v1` per hold with its own purpose, so quick jobs hear their holds as for a booking.
- **Release.** As any quick job (quick-jobs.md §4): Pricing's breakdown with the commission for `party:`, `service:`, the service's group (`category:`) or `default` (pricing.md §6), never the goods' category; the vendor's supply invoice or the platform's s.9(5) invoice; the platform-fee invoice. Q5 holds: the breakdown releases exactly the hold.
- **Cancellation.** The job moves to `refunding` and what the hold still holds is refunded to source (`paymentsKey(jobId, 'refund')`); the sweep asks again as for any cancelled quick job. The goods order's own refund is the order's (marketplace-orders.md).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The package loses its city rate or is archived between cart and checkout | The checkout prices the installation again; not offered: 422 `CART_INVALID` with the line's `installation_unavailable`; the customer unticks it |
| The quote or price changed between cart and checkout | `PRICE_CHANGED` with the new total (N3) |
| The checkout lapses | Payments' `intent.expired` cancels the waiting installations with the seller orders |
| The goods order is cancelled before dispatch, or returned undelivered | Its `cancelled` event cancels the installation; the hold is refunded (N5) |
| The delivered event arrives before the hold's `held` | Not possible in order (an order is accepted only once paid); if replayed late, `delivered_at` is set whatever the state of an unscheduled job, and a `pending_payment` job records it for when it is paid |
| No installer is free when the customer chooses | `SLOT_UNAVAILABLE`; the customer chooses another time, or cancels for a full refund |
| Payments down at the refund | The job stays `refunding`; the sweep asks again 15 minutes on |
| The event arrives twice | The inbox applies it once; every step is guarded by state |

## 8. Tests

- Pure (`installation-rules.test.ts`): unit conversion and rounding (m² to sq ft and sq m, m to running feet and metres, pieces, litres, kilograms), minimum and maximum, the nearest category's package; the per-share purpose and hash at Payments.
- Integration (`installations.test.ts`, Postgres container): **the plan's verify** (tiles with installation → paid → delivered → scheduled → assigned → accepted → completed → released with the commission); cancelling the order before dispatch refunds the installation; a lapsed checkout cancels it; `NOT_DELIVERED`; `INSTALLATION_NOT_OFFERED`; `PRICE_CHANGED` with installation; unique per line; trade checkouts not offered; the category mapping refuses a package that is not a quick job.
- Payments (`intents.test.ts`): a share's own purpose on its hold and its `held` event; keys stored before still replay.
- Apps: web (`installation.test.tsx`: the cart's tick and price, the checkout row, the order's installation card, a job without a time); Ops (`catalogue.test.ts`: the category's installation select keeps spec keys and vice versa).
- Playwright (`apps/web/e2e/installation.spec.ts`): the plan's verify through the screens.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | What maps to an installation | **A category names one quick-job package**, inherited by its descendants unless one names its own; the package's work items and the city's platform rates price it (U11, K1) |
| Q2 | The installed quantity | **The line's net quantity in the package's unit**, rounded up to two decimals, at least the package's minimum; a line beyond the maximum, or whose unit does not convert (a product without a net quantity can only take a `nos` package, one per piece), is not offered installation |
| Q3 | One job per line or per order | **One per line**: two shades of tile are two jobs; Ops may confirm the same installer for both |
| Q4 | Who chooses the time | **The customer, after delivery**, from the free times as for a booking; Ops confirm the installer as for any quick job (D3) |
| Q5 | How many installations per checkout | **Five**, so a checkout's holds stay within Payments' 20 shares |
| Q6 | Goods returned after delivery | **Not automatic**: the installation stays the customer's to cancel (free before a time is chosen, then until 4 hours before) or Ops' |
| Q8 | An installation delivered and never given a time (review; **for the owner to confirm**) | **No automatic expiry in R2-17**: Ops' dispatch board lists them ("Installations: time not chosen") and Ops may cancel one, refunded in full; a reminder and an automatic refund after N days wait for the owner's N |
| Q7 | Trade buyers and project lists | **Not offered** in R2-17: an installation is the person's quick job and its invoices are the person's; trade installation waits for the owner |
