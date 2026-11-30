# Buyer extras — design (FG-13)

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built on `feat/FG-13-buyer-extras` against the defaults in §7 and §10 (migration core-api `0236_direct_leftovers`); light checks only, waits for the lane's batch gate |
| **Plan task** | FG-13 in `PRODUCT_PLAN.md` Phase FG (batch 23) |
| **Inputs** | The FG-13 plan row (its items 5–10); [returns.md](returns.md); [marketplace-orders.md](marketplace-orders.md) (checkouts, M1–M3, §11 recovery); [trade-extras.md](trade-extras.md) E2 (a PDF through Media's document pipeline); [supply-chain.md](supply-chain.md) (brands, authorisations, badges S8); [catalogue.md](catalogue.md) (I2, I8); [adaptability.md](adaptability.md) §6.4 (document kinds) |
| **Deployable** | `services/core-api` modules `commerce` (`returns-list.ts`, `checkout-edit*.ts`, `payment-receipt*.ts`, `routes-buyer-extras.ts`, the offer move for a merge), `network` (`brand-letter*.ts`, `routes-brand-letters.ts`, the badges), `catalogue` (`product-requests.ts`, `product-merge*.ts`, `routes-buyer-extras.ts`), `media` (the `brand_letter` purpose); `packages/kernel` (ids `blt`, `mpq`); `apps/web`, `apps/seller`, `apps/ops` |

---

## 1. Purpose and boundary

Six things FG-13 adds for buyers, sellers and Ops (its items 5–10):

1. **A buyer's returns in one list** (item 5): every return and shortfall credit of the buyer's
   shop orders, newest first, each linking to its order. Returns are still asked for and moved on
   each order's page (returns.md).
2. **Editing an unpaid personal order** (item 6): while a personal checkout waits for payment, the
   buyer changes a line's quantity or drops a line. The server cancels the unpaid checkout (its
   intent closed, its stock let go) and prices the edited lines again as a new checkout with a new
   payment window, which the buyer then pays. Nothing paid is ever edited.
3. **A payment receipt** (item 7): a PDF acknowledging what the buyer paid for a checkout (and any
   balance paid later), from a `receipt.payment` document kind on the definition register. Not a
   tax document: the invoices are the sellers' own.
4. **Brand-authorisation letters** (item 8): a seller whose brand is not on the platform uploads the
   brand's letter (role, states, the days it covers); Ops verify or reject it; while verified and in
   force, the seller's listings of that brand show the "authorised" badge as a brand's own
   authorisation does (supply-chain.md S8).
5. **Missing-product requests** (item 9): a signed-in buyer asks Ops to add a product the catalogue
   lacks; Ops work a queue and answer each as added (naming the product) or declined (with why).
6. **Duplicate products** (item 10, P3/P5/Q22): Ops see likely duplicates (same category, brand and
   title once normalised) and merge one into another. The duplicate's variants move to the kept
   product, so its offers, carts, orders and order reviews follow; a variant that is the same as one
   the kept product has is discontinued and its offers move to that twin. Collections and the
   brand's restricted lines name the kept product. The duplicate is archived and its address
   redirects.

It does **not**: edit a paid order (a part is cancelled instead, marketplace-orders.md), edit a
business purchase (purchase-order amendments, purchasing.md P15), issue a GST receipt voucher
(r.50: that is the supplier's, for an advance), verify a letter with the brand (Ops read it), add
the product a buyer asked for (Ops do so through the catalogue as today), or merge products across
categories.

## 2. Invariants

| # | Invariant |
|---|---|
| DL1 | The returns list holds only the signed-in buyer's own returns and credits (`customer_id`), kinds `return` and `shortfall`; a seller's warranty return is not the buyer's. At most 200, newest first |
| DL2 | A checkout is **editable** only while `pending_payment`, bought for the buyer themself from the cart (no business, project, RFQ, call-off or site), paid at checkout (no trade credit, transfer, supplier credit or EMI), with no deposit, installation, sample, BOQ row, chosen transport or shared trip. Otherwise 409 `CHECKOUT_NOT_EDITABLE` with `reason` |
| DL3 | An edit names lines of the checkout's own orders; each quantity is 0 (drop) to 10,000; at least one line stays and something changes (422 `EDIT_INVALID` with `problem`). The edited lines are priced again by the server (offer, tier, promotions, freight, stock) exactly as a checkout from the cart is |
| DL4 | The old checkout is given up first (its intent closed at Payments, its orders cancelled `by: customer` with "Changed by the buyer", its stock released); then the new one is priced, held and committed with `replaces_checkout_id`. A repeat with the same idempotency key answers the first result; a second edit of the given-up checkout is 409. A pricing failure after the give-up leaves the buyer's cart as it was, so they check out again |
| DL5 | A line dropped by an edit also leaves the buyer's cart (they did not want it); a changed quantity stays as the cart has it |
| DL6 | A receipt exists only for money the buyer paid: a checkout paid at checkout, by bank transfer or by the business's trade credit (`NOTHING_PAID` 409 for a checkout waiting, lapsed or on the supplier's credit). It lists each seller order's amount taken at checkout (its deposit when it had one) and each balance paid later, with the payment reference; amounts are integer paise formatted once |
| DL7 | The receipt's PDF is the buyer's own (`ownerKind: user`); asked again for the same checkout within 10 minutes it answers the same media id unless that render failed; the request and its audit row commit together |
| DL8 | A brand letter is a seller organisation's (its owners, `org:network:manage`), for a brand name **not** claimed on the platform (pending or verified, S2): 409 `BRAND_ON_PLATFORM`. The file is the seller's own `brand_letter` upload; role `distributor` or `dealer`; one to 38 GST states; issued on or before today and in force until a day after today, at most `network.brand_letters.max_months` after issue; one live letter (pending or verified) per brand per seller (409 `LETTER_EXISTS`); at most 50 live per seller |
| DL9 | A letter moves `pending → verified | rejected` and `verified → revoked` by Ops (`network:manage`), each with a note; `pending | verified → withdrawn` by the seller. Each move writes an audit row in its transaction |
| DL10 | A badge from a letter (S8) needs the letter verified and in force today, and the brand not verified on the platform: once the brand is on the platform its own authorisations alone decide. A brand authorisation's badge wins over a letter's; a distributor's over a dealer's |
| DL11 | A missing-product request is a signed-in person's: a name (3–120), optional brand, category (a live leaf), description (≤ 1,000) and link (https, ≤ 500); at most `catalogue.product_requests.max_open` open per person (409 `REQUEST_LIMIT`). Ops answer it once: `added` naming an existing product, or `declined` with a note (3–500); answering an answered one is 409 |
| DL12 | A merge keeps one product and archives the other with `merged_into_id`; both are in the same category, different, neither already merged, the kept one not archived (409 `MERGE_INVALID` with `problem`). Both rows are locked and both versions move on; a merged product's status never changes again (409 `PRODUCT_MERGED`) |
| DL13 | After a merge no two active variants of the kept product share variant-attribute values (catalogue I2): each active duplicate variant with a twin is discontinued and its offers move to the twin, unless the same seller already offers the twin at the same location (or city-wide in the same city) or the offer holds reserved stock; those stay, off sale with the discontinued variant, and the answer counts them |
| DL14 | A merged product's slug resolves to the product it was merged into (following at most five merges) through a public read; the storefront redirects permanently. Search hears `catalogue.product.changed.v1` for both |

## 3. Data

Migration **0236** (`0236_direct_leftovers.sql`, chained from 0225):

- `commerce_checkouts.replaces_checkout_id` (text, null): the unpaid checkout this one replaced by an
  edit (DL4); an index on it.
- `network_brand_letters` (`blt_…`): `org_id` (→ `network_parties`), `brand_name`, `brand_key`
  (lower, single-spaced, as S2), `role`, `state_codes` (text[]), `file_id` (Media `med_…`),
  `issued_on`, `valid_until` (dates), `status` (`pending` · `verified` · `rejected` · `revoked` ·
  `withdrawn`), `status_note`, `decided_by`, `decided_at`, `created_by`, `created_at`,
  `updated_at`. Unique (`org_id`, `brand_key`) where pending or verified; checks on role, status,
  states (1–38), dates and the note's length. Business data only.
- `catalogue_product_requests` (`mpq_…`): `customer_id`, `name`, `brand`, `category_id` (→
  categories), `description`, `link`, `status` (`open` · `added` · `declined`), `product_id`,
  `decision_note`, `decided_by`, `decided_at`, `created_at`. Checks per DL11; an index on (status,
  created_at) and (customer_id, status). The description is the person's own words: never logged,
  never in an audit row.
- `catalogue_products.merged_into_id`, `merged_at`, `merged_by`: set together, only on an archived
  product (check).

The variant guard (`catalogue_variant_fixed`, catalogue I2) and the offer guard
(`commerce_offer_fixed`, offers.md O1) are replaced so a merge's own transaction may move a variant
to the product kept and a twin's offer to the twin (D12); a SKU never changes, and an offer keeps
its seller, location and city.

Media gains the purpose `brand_letter` (PDF or image, private, 10 MB, uploaded by
`org:network:manage`, read by Ops with `network:read` through Network's link).

## 4. Routes

| Route | Auth | |
|---|---|---|
| `GET /v1/returns` | signed-in person | DL1: `{ returns: [{ id, kind, status, reason, outcome, refundPaise, units, orderId, checkoutId, sellerName, createdAt }] }` |
| `GET /v1/checkouts/:id/edit` | signed-in person, own checkout | `{ editable, reason, lines: [{ orderId, lineNo, sellerName, description, quantity, unitPricePaise, totalPaise }] }` |
| `POST /v1/checkouts/:id/edit` | as above, `Idempotency-Key`, rate-limited as checkouts | `{ lines: [{ orderId, lineNo, quantity }] }`; 201 the new checkout and its payment, as `POST /v1/checkouts`; 409 `CHECKOUT_NOT_EDITABLE`, 422 `EDIT_INVALID`, and every refusal a checkout gives (`OUT_OF_STOCK`, `INTENT_PAID`, …) |
| `POST /v1/checkouts/:id/receipt` | signed-in person, own checkout, 10 an hour | 201 `{ mediaId }` (DL6, DL7); 409 `NOTHING_PAID`; 503 `DOCUMENTS_UNAVAILABLE` |
| `GET/POST /v1/orgs/:orgId/brand-letters` | `org:network:read` · `org:network:manage`, org-scoped, rate-limited | The seller's letters (each with the file's link); upload `{ brand, role, stateCodes, fileId, issuedOn, validUntil }` (422 `LETTER_INVALID` with `problem`, 409 `BRAND_ON_PLATFORM`, `LETTER_EXISTS`, `LETTER_LIMIT`) |
| `POST /v1/orgs/:orgId/brand-letters/:letterId/withdraw` | `org:network:manage`, org-scoped | Idempotent; 404 another seller's |
| `GET /admin/network/brand-letters?status=` | `network:read` | Ops' queue, oldest first, with the seller's name and the file's link |
| `POST /admin/network/brand-letters/:letterId/decision` | `network:manage` | `{ decision: verify · reject · revoke, note }`; 409 `INVALID_TRANSITION`, `BRAND_ON_PLATFORM` (verify) |
| `GET /v1/commerce/variants/:variantId/buy-box`, `GET /v1/commerce/authorised-badges` | public | Unchanged shape; letters add badges (DL10) |
| `GET/POST /v1/catalogue/product-requests` | signed-in person | Their own requests, newest first; ask (201; 409 `REQUEST_LIMIT`, 422 `CATEGORY_NOT_FOUND`) |
| `GET /admin/catalogue/product-requests?status=` | `catalogue:read` | Ops' queue, oldest first |
| `POST /admin/catalogue/product-requests/:requestId/decision` | `catalogue:manage` | `{ decision: added, productId } · { decision: declined, note }`; 409 `REQUEST_ANSWERED`, 422 `PRODUCT_NOT_FOUND` |
| `GET /admin/catalogue/duplicates` | `catalogue:read` | Likely duplicates: groups of two or more unmerged products, same category, brand and title key; at most 50 groups |
| `POST /admin/catalogue/products/:id/merge` | `catalogue:manage` | `{ duplicateId }`: merges it into `:id`; answers `{ moved, discontinued, offersMoved, offersLeft }`; 409 `MERGE_INVALID` |
| `GET /v1/catalogue/product-redirects/:slug` | public | `{ slug }` of the product a merged one now is; 404 otherwise |

No new permission.

## 5. Events

None new. The merge publishes `catalogue.product.changed.v1` for both products (I8) so Search
reindexes them; an edit's give-up publishes `commerce.checkout.lapsed.v1` as any lapse, and its new
checkout what a checkout publishes when paid.

## 6. Screens

- **Web**, `/account/returns`: the buyer's returns and credits, each with its state in words, the
  refund and a link to its order; linked from the orders page.
- **Web**, an order waiting for payment (`/account/orders/:id`): "Change this order" lists its lines
  with a quantity each (0 drops it) and says the order is priced again; saved, the buyer lands on
  the new order to pay it. A checkout that cannot be edited says why.
- **Web**, a paid order: "Download payment receipt" (the PDF once rendered, as the trade
  statement's).
- **Web**, `/account/product-requests`: ask for a product (name, brand, category, details, a
  link) and see each request's answer, with the product's link once added. Linked from search when
  nothing is found.
- **Seller Hub**, `/brands/letters`: the seller's letters (brand, role, states, days, state, Ops'
  note) with withdraw, and a form to upload one; linked from "Your brands".
- **Ops**, `/queues/network/brand-letters`: pending letters oldest first with the file, verify or
  reject with a note; verified ones can be revoked.
- **Ops**, `/queues/catalogue/product-requests`: open requests, answer added (a product id) or
  declined (a note).
- **Ops**, `/catalogue/duplicates`: likely duplicates by group, each with "merge into" the product
  kept; a product's own page takes a duplicate's id to merge.

## 7. Settings

| Key | Default | |
|---|---|---|
| `network.brand_letters.max_months` | 36 (1–120) | One person, `config:manage`. How long after issue a letter may run (DL8) |
| `catalogue.product_requests.max_open` | 10 (1–100) | One person. Open requests a person may have (DL11) |
| `commerce.receipts.per_hour` | 10 (1–100) | One person. Receipts a person may ask for an hour |

No statute sets any of them.

## 8. Tests

- `test/buyer-extras-rules.test.ts`: the edit blocker and the edited lines (property: an edit
  never adds a line, never keeps a dropped one, and keeps every untouched quantity); the letter's
  checks and the badge choice; the product request's checks; the title key and duplicate groups
  (property: a key is stable under case and spacing); the twin pairing of a merge.
- `test/returns-list.test.ts`, `test/checkout-edit.test.ts`, `test/payment-receipt.test.ts`
  (Postgres, marketplace fixtures): the list's scope; an edit's give-up, new price, idempotent
  repeat, refusals and the cart; a receipt's amounts, its reuse and refusals.
- `test/brand-letters.test.ts` (Postgres): upload, refusals, Ops' moves, the badge appearing and
  going, the brand on the platform winning; access.
- `test/product-requests.test.ts`, `test/product-merge.test.ts` (Postgres): asking, the limit,
  answering; duplicates found; a merge moving variants, discontinuing twins, moving and leaving
  offers, rewriting collections, the redirect, refusals.
- App tests in web, Seller Hub and Ops for each screen's helpers and words.

## 9. Left

- Telling the buyer when Ops add the product they asked for (Comms has no template yet; the request
  shows it).
- Moving moodboard items, ads and seller-hub insights to the kept product: they keep naming the
  archived duplicate, whose page redirects.
- Cart lines of a discontinued twin stay in carts as unavailable, as for any discontinued variant.
- Editing a delivery date, address or note of an unpaid order: an edit is quantities and lines; a
  new address is a new checkout.
- Checking a letter with the brand, and multi-tier chains (stockist, regional distributor).

## 10. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | **An edit gives up the unpaid checkout and checks out again** from its lines, rather than changing the checkout in place | A checkout's price, holds, promotions and intent are frozen together (M1); pricing anew through the one checkout path keeps every rule (stock, promotions, freight) without a second pricing engine |
| D2 | **Give up first, then price** | Holding both at once could refuse a smaller order of a scarce item; if pricing then fails the cart still has the goods and the buyer checks out again |
| D3 | **Only plain personal checkouts are editable** (DL2) | Credit, deposits, transport, shared trips, BOQs and business purchases each tie the checkout to other records; refusing with a reason is the safe default, and those buyers cancel and check out again |
| D4 | **A dropped line leaves the cart too** | The buyer said they do not want it; a paid checkout would otherwise leave it behind |
| D5 | **The receipt is the platform's acknowledgement, not a tax document** | Each seller issues its own invoice; r.50's receipt voucher is the supplier's, for advances. The receipt says so |
| D6 | **Letters only for brands not on the platform** | A brand on the platform decides its own channel (S1, S3); a letter cannot override it |
| D7 | **A letter's badge is the same badge** | The buyer cares that the seller is authorised; the source is Ops' record, audited |
| D8 | **Merge moves variants, not offers one by one** | Offers, carts, orders and their reviews name variants, so they follow without rewriting each table; only true twins need an offer move |
| D9 | **Offers that would collide or hold reserved stock stay** with the discontinued twin | Moving them could break a seller's unique offer per place or a payment in flight; the answer counts them so Ops can tell the seller |
| D10 | **Duplicates are found by exact keys** (category, brand, title lower-cased and stripped of punctuation) | Cheap, explainable and with no false merges; Ops still decide each merge |
| D11 | **No notification events** | Each answer shows on the requester's own page; Comms templates can follow without a schema change |
| D12 | **The variant guard (catalogue I2, migration 0007) lets a merge move a variant**, inside the merge's transaction only (`set_config('catalogue.merge', 'on', true)`, read by the trigger); a SKU still never changes | A duplicate's variant is the same goods: moving it keeps every cart, order line and review pointing at it, where copying would strand them; every other write is still refused |
