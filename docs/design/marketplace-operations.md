# Marketplace operations — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18: built locally against the defaults in §9, with the screens; §10 lists where the build departs from draft v0.1 |
| **Plan task** | R1-48 |
| **Inputs** | PRD §5.1 (catalogue, collections), §5.2 (orders), §11 (Ops); `catalogue.md` (products, collections, the quality score; moderation of sellers' listings in Wave 2), `offers.md` (offers, the buy box), `seller-hub.md` Q6 (a product-proposal queue for rows that match no product), `marketplace-orders.md` §4, §7 (Ops' exceptions: late, failed delivery, returned to origin, stuck proofs, returns), `logistics.md` §4, §7 (failed and returned shipments, pending proofs), `search.md` (products in Ops' global search), `ops-operations.md` (the board, the queues, global search), `content.md` (the homepage's featured collections) |
| **Deployable** | additions to `services/core-api` modules `catalogue`, `commerce` and `logistics`; screens in `apps/ops`, `apps/seller` and `apps/web` |

---

## 1. Purpose and boundary

Ops run the open marketplace from their console: they moderate the catalogue (a product's status with a reason, a seller's offer taken down, sellers' proposals for products the catalogue lacks), merchandise it (collections, shown on the homepage and on category pages), work the marketplace orders that need a person (late, delivery failed, returned to origin, a proof that will not arrive, damage, a return stuck on its way back, an acceptance about to lapse), and find products in global search. Every action is permission-checked and audited.

It does **not**:
- change how orders move: the actions on an order are R1-13's (accept, decline, cancel, claims, a return received or withdrawn, marketplace-orders.md §4); this adds the view that finds them and a working note;
- talk to carriers: a failed delivery is the carrier's to reattempt or return (logistics.md §3); Ops call the customer, note it, and may cancel before dispatch or wait for the return;
- edit the homepage's text and hero: that is the CMS's (content.md); the CMS names which published collections the homepage features;
- give sellers products of their own: a proposal becomes a draft canonical product that Ops complete and publish (catalogue.md D16).

| # | Invariant |
|---|---|
| M1 | Every new admin route names a permission (`authz:coverage`), and every change writes an audit row in its transaction |
| M2 | An offer Ops took down is out of the buy box and cannot be bought (a cart line shows `offer_withdrawn`) until Ops restore it, whatever its seller sets; the seller sees why |
| M3 | A collection shows on the storefront only while published, and only its active products; a category page shows only collections placed on that category |
| M4 | A proposal is accepted at most once, into exactly one draft product, and the seller sees its outcome; one open proposal per seller, brand and model |
| M5 | Exceptions are derived from orders, shipments, claims and returns as they are now; nothing is stored about them but Ops' notes |

## 2. Data model

### core-api, migration `0052_marketplace_operations`

**`commerce_price_items`** (offers) gains `blocked_at`, `blocked_by`, `block_reason` (Ops' take-down; all null or all set). The buy box, the cart and checkout treat a blocked offer as withdrawn.

**`catalogue_collections`** gains `category_ids` (text[], default empty): the leaf or parent categories on whose pages it shows, above the results.

**`catalogue_proposals`** (`cpr_…`): a seller's request for a product the catalogue lacks.

| Column | Notes |
|---|---|
| `seller_org_id`, `submitted_by` | The seller and the person |
| `title`, `brand`, `model` | As the seller's upload row gave them |
| `category_id` | The seller's guess, or null |
| `hsn`, `gtin`, `note` | Optional |
| `status` | `open` → `accepted` · `rejected` · `withdrawn` |
| `product_id` | The draft product made on acceptance |
| `decision_note`, `decided_by`, `decided_at` | Ops' decision |

A partial unique index keeps one open proposal per seller, brand and model (lower-cased).

**`commerce_order_notes`** (`onn_…`): `order_id` (a seller order), `note` (3 to 1,000 characters), `created_by`, `created_at`. Ops' working notes on an order; never shown to the customer or the seller.

## 3. State machines

**Proposal:** `open → accepted` (Ops, `catalogue:manage`, makes the draft product in the same transaction), `open → rejected` (Ops, with a note), `open → withdrawn` (the seller's owner). Others answer 409 `INVALID_TRANSITION`.

**Offer take-down:** `blocked_at` null ↔ set by Ops (`commerce:manage`), with a reason to block; restoring clears all three. Independent of the seller's own `active`/`withdrawn`.

Exceptions have no state (M5).

## 4. API

### Catalogue (core-api)

| Route | Auth | Purpose |
|---|---|---|
| `GET /admin/catalogue/products?q=` | `catalogue:read` | `q` matches part of the title, brand or slug, or an exact SKU or product id |
| `POST /admin/catalogue/products/:id/status` | `catalogue:manage` | Takes an optional `reason`, recorded in the audit (a take-down says why) |
| `PUT /admin/catalogue/collections/:id` · `POST /admin/catalogue/collections` | `catalogue:manage` | Take `categoryIds` |
| `GET /v1/catalogue/collections?category=:slug` | public | Up to 3 published collections placed on a live category, newest published first, each with its active products as cards (M3) |
| `GET /admin/catalogue/proposals?status=` · `GET …/:id` | `catalogue:read` | The queue, oldest open first |
| `POST /admin/catalogue/proposals/:id/accept` | `catalogue:manage` | `{ categoryId, slug, hsn, title?, note? }`: makes the draft product, without variants or attributes, in the same transaction (M4); Ops complete it through the import (D16, upsert by slug) and publish it |
| `POST /admin/catalogue/proposals/:id/reject` | `catalogue:manage` | `{ note }` |
| `POST /v1/orgs/:orgId/proposals` · `GET` · `POST …/:id/withdraw` | `org:offers:manage`, a seller organisation (403 `NOT_A_SELLER` otherwise) | A seller proposes from an unmatched upload row, sees its proposals, withdraws one; 409 `PROPOSAL_EXISTS` for a second open one of the same brand and model |

### Commerce (core-api)

| Route | Auth | Purpose |
|---|---|---|
| `POST /admin/commerce/offers/:offerId/block` · `/unblock` | `commerce:manage` | Take an offer down with a reason, or restore it (M2) |
| `GET /admin/commerce/offers?variantId=` | `commerce:read` | Every seller's offers of a product's variants (located and R1-11's city-wide), with the take-down |
| `GET /admin/seller-orders/exceptions` | `commerce:read` | Counts and rows by kind (§4.1) |
| `GET /admin/seller-orders/:id/notes` · `POST` | `commerce:read` · `commerce:manage` | Ops' notes on an order |

#### 4.1 Exceptions

| Kind | When |
|---|---|
| `acceptance_due` | Paid, not accepted, and its accept-by is within 4 hours or past |
| `late` | Confirmed or dispatched, its promised date before today (IST) |
| `delivery_failed` | Its forward shipment's last status is `failed` |
| `proof_pending` | The carrier said delivered, but the proof is still `pending` (logistics.md §7) |
| `returned_to_seller` | Cancelled because the carrier returned it, in the last 14 days |
| `damage` | A claim open, or a return for `damaged` or `defective` not yet settled |
| `return_stuck` | A return's pickup `failed`, or picked up more than 7 days ago and not received |

An order may be in several kinds; each row names its kinds, the time it entered the oldest, and the shipment. At most 200 rows, oldest first.

### Logistics (core-api)

Logistics' shipments service answers `needingAttention(kinds)`: the shipments of those reference kinds whose last attempt `failed`, or whose `delivered` update waits `pending` for its proof. Commerce reads it through its logistics port for seller orders and their returns' pickups.

## 5. Events

None new. Take-downs, proposals, collection placements and notes are audited (`commerce.offer.blocked|unblocked`, `catalogue.proposal.submitted|accepted|rejected|withdrawn`, `catalogue.collection.updated`, `commerce.seller_order.noted`).

## 6. Calls to other modules and providers

- **Commerce → Logistics** through `MarketplaceLogistics` (commerce's port): the seller orders' shipments that failed or wait for a proof.
- **Catalogue → Commerce** for a collection's cards: none; the storefront reads the buy box per product as it does on category pages.
- **Seller Hub → core-api**: proposals from its upload report's unmatched rows.
- Providers: none.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A seller sets a taken-down offer active | Saved, but it stays out of the buy box until Ops restore it (M2); Seller Hub shows the take-down |
| An offer taken down while in carts | Those lines show `offer_withdrawn` and the checkout refuses them; placed orders keep theirs |
| A product archived while in a collection | The collection hides it (M3); publishing a collection still needs every product active (catalogue.md) |
| Two Ops accept one proposal | One wins (row lock); the other gets 409 `INVALID_TRANSITION` |
| A collection unpublished, or a product archived | The storefront caches collections for 60 seconds, so it may show for up to a minute more |
| A collection placed on a parent category | Shows on that category's page only, not its subcategories' (M3) |
| Logistics' read fails while listing exceptions | The shipment kinds are left out and the answer says so (`partial: true`); the rest still list |

## 8. Tests

- **core-api** (`marketplace-operations.test.ts`): products found by title, SKU and id; a take-down out of the buy box and the cart and back, refused without `commerce:manage`, audited; collections placed on a category, shown publicly only while published and only their active products; a proposal submitted by a seller, deduplicated, accepted into one draft product, refused twice, rejected with a note, withdrawn; exceptions of each kind from a paid checkout driven through the mock carrier (late by the clock, failed, returned, a pending proof, a damage claim, a stuck return) and acceptance due; notes. Every new route's 403 and audit row.
- **Ops** (vitest): the exception rows and words, the product and proposal rows, the collection editor's form reading.
- **Seller Hub** (vitest): proposing from the upload report.
- **web** (vitest): the collection page and the homepage band.
- **Playwright** (`apps/ops/e2e/marketplace.spec.ts`): Ops find a product in global search, take a seller's offer down and restore it, place a collection on a category and publish it (the storefront's category page shows it), and see a failed delivery among the exceptions and note it.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Who owns the homepage's featured collections | **The CMS names them** (content.md: `featuredCollections`, slugs); Ops own the collections themselves. Category pages show the collections Ops place on them |
| Q2 | What "moderation" covers in R1 | **A product's status with a reason, an offer taken down, and proposals**; automatic checks of sellers' listings (images, prices far from others') wait for volume (R2). Built in R2-52 (listing-extraction.md): the listing checks flag prices far from similar offers and proposals' poor photos into Ops' queue at `/catalogue/checks` |
| Q3 | What Ops do about a failed delivery | **Note it and call the customer**; the carrier reattempts or returns it (then the order is cancelled and refunded automatically); Ops may cancel only before dispatch, as today |
| Q4 | Thresholds | **Acceptance due within 4 hours; returned to seller listed for 14 days; a return stuck after 7 days** picked up |
| Q5 | Permissions | **The existing ones**: `catalogue:read/manage` for the catalogue and proposals, `commerce:read/manage` for offers, exceptions and notes; the Ops role holds them all |
| Q6 | Telling sellers of a proposal's outcome | **In Seller Hub only** (its proposals page), as for category decisions (seller-hub.md Q10); a message through Comms waits for sellers' notification settings (R2) |

## 10. Changes from draft v0.1

- **A take-down covers the seller's item, not only one row.** A seller whose offer of a variant Ops took down cannot open a new offer of it from another location (409 `OFFER_TAKEN_DOWN`, per row in a file sync); the offers it already had elsewhere stay as they are, for Ops to take down too from the product page.
- **Accepting a proposal checks the product's own limits:** a title of 3 to 200 characters and a brand of at most 100 (a seller may propose a brand of 120, as an upload row allows). Ops respell the brand on acceptance (`brand`), else 422 `PROPOSAL_FIELDS_INVALID`. The draft has no variants or attributes; Ops complete it through the import.
- **Proposals accept a brand of 120 and a model of 200 characters**, as upload rows do; an unknown category is 422 `CATEGORY_UNKNOWN`.
- **A return's pickup counts against the order only while the goods are on their way back** (the return requested or picked up): a pickup that failed, that the carrier took back to the customer (`returned`), or whose proof is pending shows as `return_stuck` until Ops record the goods received or the return moves on. Each kind's rows are read oldest first before the 200-row limit.
- **Reads Ops' screens needed:** `GET /admin/catalogue/collections/:id`, and `id` (repeatable, a collection's 60 at most, in one page) on the admin product list.
- **Screens.** Ops: Catalogue (products with search and the state change with a reason; a product's sellers' offers with take-down and restore; collections with the ordered products and category placements; sellers' proposals), Marketplace orders (the board by kind, all orders, an order's page with its steps, tracking and notes), and products in global search. Seller Hub: proposing from the upload report and `/listings/proposals`; taken-down offers marked with the date and reason. Storefront: `/collections/[slug]`, the homepage's collections from the CMS's featured slugs, and the collections placed on a category above its results (first page, unfiltered only).

