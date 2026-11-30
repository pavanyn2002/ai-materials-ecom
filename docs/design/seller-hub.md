# Seller Hub — design

| | |
|---|---|
| **Status** | Draft v0.2, 2026-10-17: both parts built against the defaults in §9; the second part (orders, returns, payouts, GST reports) after R1-13 |
| **Plan task** | R1-30 |
| **Inputs** | PRD §3.4 (sellers' pains), §8 (Seller Hub: onboarding, catalogue, inventory and pricing, orders, returns, payouts); R1 plan D6 (pure marketplace), D9, D13 (sellers are registered), D16 (Ops write the catalogue in Wave 1); `docs/design/ui-direction.md` (ledger-dense, the quality meter); `network.md` (the application, the payout account, I2); `offers.md` (locations, offers, stock, the file sync, `org:offers:manage`); `catalogue.md` (variants, SKUs, GTINs, problems, quality); `pro-app.md` (the app this one is a sibling of); `identity.md` (organisations, roles) |
| **Deployable** | `apps/seller` (Next.js 15, port 3002); additions to `services/core-api` module `network` (category approvals, listing upload, listing facts); a screen in `apps/ops` |

---

## 1. Purpose and boundary

Seller Hub is where a material supplier, dealer or distributor runs its {Brand} business: it applies, says where it ships from and what it sells, lists its range against the canonical catalogue from a spreadsheet, keeps price and stock right, and sees how good each listing is and what would make it better. The second part, built once checkout (R1-13) landed, takes its orders (accept, pack, hand to the carrier or deliver itself), follows returns and claims, shows each order's payout with every deduction, and gives its owners the month's payouts and GST report, each as CSV for its accountant.

Like Pro, Seller Hub computes nothing that matters itself: every state, check and amount comes from core-api, and every change is a server action or route handler that calls the APIs as the signed-in seller. It is the same family as Pro for a different trade: Pro is a field tool for a phone on site, Seller Hub is a **ledger** for a desk (ui-direction.md §2): tables first, quiet chrome, the quality meter beside each listing with its exact fix.

It does **not**:
- decide who may sell, or check PAN and GST (Network, `network.md`): it sends the application and shows Network's answer;
- own offers, locations, stock or the file sync (Commerce, `offers.md`): the bulk upload matches rows to the catalogue and hands the matched ones to R1-12's sync;
- write the catalogue (Catalogue, D16): a seller lists against canonical products; a row that matches none is reported, and proposing a new product is a later queue (Q6);
- work out an order's money or tax: the release, its deductions, the invoices and the GST month are core-api's and Payments' (marketplace-orders.md, invoices-and-tax.md); Seller Hub shows them as they come and turns them into CSV;
- approve or refuse returns: a return within its window goes ahead (marketplace-orders.md Q8), and a seller who disagrees asks support;
- upload product photos: Media has no seller-owned catalogue purpose yet, and canonical products' photos are the catalogue team's (Q7).

| # | Invariant |
|---|---|
| S1 | A seller sees and changes only its active organisation's business: Seller Hub sends the user's own Identity token, and core-api enforces `orgScoped` permissions on every route. The organisation must be of kind `seller` |
| S2 | A seller may list a variant only in a category Ops approved for it: an approved category covers itself and every category below it. Seller Hub's upload refuses rows outside them; the commerce hook in §6 refuses them where offers are created |
| S3 | A category approval moves only through its state machine (§3), one row per seller and category, every move audited. Ops decide; the seller asks and withdraws |
| S4 | An upload row becomes an offer only when it matches exactly one canonical variant, by SKU, then GTIN, then brand and model narrowed by the row's attribute cells; anything less is reported with its reason, never guessed |
| S5 | The upload reports every row: its match, its outcome, and every problem, from the match or from R1-12's sync, on the seller's own line numbers. A dry run changes nothing; applying the same file again changes nothing the second time (offers.md O8) |
| S6 | A listing's quality score is 100 less the sum of its listed deductions, never below 0; every deduction names its reason, its fix, and who makes the fix (the seller, or the catalogue team) |
| S7 | Pages carry a per-request CSP nonce; route handlers answer only Seller Hub's own origin and JSON bodies (as Pro, R1-52 APP-8) |

## 2. Data model

### core-api (`core_api` schema), migration `0048_seller_category_approvals`

**`network_seller_categories`**: one row per seller and category it asked to sell in. No personal data.

| Column | Type | Notes |
|---|---|---|
| `org_id` | text PK, FK `network_parties` | The seller (kind `seller`) |
| `category_id` | text PK | Catalogue's `cat_…`. No foreign key across modules; checked through the port (§6) |
| `status` | §3 | `requested` · `approved` · `rejected` · `withdrawn` · `revoked` |
| `note` | text null | The seller's words with the request, at most 500 characters |
| `decision_note` | text null | Ops' note on the last decision, 3 to 1,000 characters |
| `requested_by`, `requested_at` | text, timestamptz | The user who last asked |
| `decided_by`, `decided_at` | text null, timestamptz null | The staff member who last decided |
| `created_at`, `updated_at` | timestamptz | |

Index (`status`, `requested_at`) for Ops' queue. The key is natural, so no new id prefix: the audit aggregate is `network_seller_category` `org_…:cat_…`.

### Seller Hub

No tables. The session is Identity's token in the httpOnly `seller_session` cookie, as Pro's.

## 3. State machines

**Category approval** (`stateMachine('seller category', …)`):

| From → to | Trigger | Who | Conditions |
|---|---|---|---|
| (none), `rejected`, `withdrawn`, `revoked` → `requested` | ask | the seller's owner (`org:network:manage`) | the party exists and is a seller; the category exists and is active |
| `requested` → `approved` | approve | Ops (`network:manage`) | note |
| `requested` → `rejected` | reject | Ops | note |
| `approved` → `revoked` | revoke | Ops | note. Existing offers stay; the hook (§6) refuses new and changed ones |
| `requested`, `approved` → `withdrawn` | withdraw | the seller's owner | |

An undeclared move returns 409 `INVALID_TRANSITION`. Asking again for a category that is `requested` or `approved` returns the row as it is. Two requests at once for a new category: the key lets one in, the other gets 409 `CONFLICT`.

**Onboarding** is not stored: Seller Hub derives its steps from Network's view, the seller's locations and its categories (`apps/seller/src/lib/onboarding.ts`, pure):

| Step | Done when | Otherwise |
|---|---|---|
| Business details | PAN and GSTIN verified at the source, registered address saved | to do (or locked once sent: Ops return it to change) |
| Pickup addresses | at least one open location with a pickup contact (it ships orders, §3.1) | to do, once the application exists: add one, or name the contact at the open one |
| Categories | at least one approved | waiting while one is asked for; to do |
| Our review | verified | waiting in review; blocked when rejected or suspended; to do once the details are done |
| Payout account | activated | to do once verified; waiting while the bank checks; blocked on clarification, suspension or outdated details |

A seller is **ready to sell** when Network finds it eligible (I2) with its registered address saved (the buy box sells only then), it has an open location with a pickup contact (a pickup without one is refused, marketplace-orders.md Q13) and an approved category. The steps, the overview (`readyToSell`, `shipsOrders` in `lib/onboarding.ts`) and core-api's readiness (§3.1, `isPermittedOrigin`) decide alike. The background check is for vendors only (network.md Q2) and is not a step.

### 3.1 Readiness (plan TD-08b, built 2026-11-07)

The direct-procurement roadmap's TD-08 asks that a seller see "business/GST/bank verification status and missing items, approved categories and permitted origins", and that "each outlet has address, coverage, pickup and stock". One read gives it, from the state Network and Commerce already keep; nothing is verified or stored by it (`network/readiness-rules.ts`, pure; `seller-hub.ts` `readiness.of`; Commerce's side through the `origins` port in `seller-hub-ports.ts`).

`GET /v1/orgs/:orgId/network/readiness` (`org:network:read`, the onboarding page's; owners and members) answers:

- `ready`: Network finds the seller eligible (I2: verified, payout account active), it has a **permitted origin** and an approved category.
- `party`: status, legal name, PAN and GSTIN verified at the source, registered address saved, payout account state and the bank account's last four digits (I7); null until the business applies.
- `categories`: approved, asked for (with Ops) and refused (rejected or revoked, with Ops' note).
- `brands` it claimed and the `authorisations` it holds (active, of verified brands: role, GST state codes, dealer tier; supply-chain.md).
- `origins`: every pickup address with its place (its city is its coverage until Logistics serves PIN codes, offers.md Q2), whether the carrier has a pickup contact, whether it is a **permitted origin** (open, with that contact: marketplace-orders.md Q13), and its offers on sale counted by how far their stock counts can be trusted now (`confirmed`, `stale`, `unconfirmed`, `untracked`; offers.md §3.1).
- `missing`: what is left, in the order the seller does it, each with the page that fixes it (`business`, `locations`, `categories`, `review`, `payout`, `offers`; Seller Hub maps each to its path):

| Code | When | Page |
|---|---|---|
| `business_details` | The business has not applied (then the only item) | business |
| `pan_unverified` · `gstin_unverified` · `registered_address` | Not checked at the source, or not saved | business |
| `pickup_address` | No open pickup address | locations |
| `pickup_contact` | An open address without a pickup contact (one item each, with its `locationId`) | locations |
| `category` | None approved and none asked for | categories |
| `application_unsent` · `application_refused` | A draft; rejected or suspended | review |
| `payout_account` · `payout_attention` | Verified without a payout account; the bank needs details, suspended it, or the details changed | payout |
| `stock_unconfirmed` | An open address with offers on sale whose counts are stale or never taken (with `locationId` and `count`); never blocks selling | offers |

In review, a category asked for and a payout account the bank is checking are with Ops or the bank: not missing, and not ready yet. A business that applied as a vendor or trade buyer is refused, 422 `NOT_A_SELLER`; another organisation's, 403.

Later optimisation (not needed at today's sizes): the `origins` port reads the seller's offers (at most 500) and counts them per address in core-api; a grouped count in SQL would read less.

**Seller Hub** shows it on `/onboarding` under the steps, as "Where you stand": "Ready to sell", "What is left" or, with nothing left but Ops' or the bank's decision, "With us"; each item a link to its page (a stale address's to `/offers?location=…&count=1`); the checks (PAN, GSTIN, registered address, our review, bank account), each a badge with its own word and a line only where it adds why; the categories approved, with us and refused with the note, and the brand authorisations; and "Ships from", each address with whether it ships orders and its counts ("4 counted · 3 to count again · 3 not tracked"). In the site's look (TF-UI-40): one `Panel` with four parts, one column on a phone and two from `lg`, states as `StateBadge`s with their words, `data-slot="readiness-missing"` and `"readiness-origins"` as hooks (`components/readiness.tsx` on `components/ds.tsx`, `lib/readiness.ts`). The integrations pages' connector runs are a `TableBox` table (`data-slot="stock-sync"` rows), and the offers list's count line is `data-slot="stock-count"`. When the read fails, the steps and forms still show, with a note in its place.

## 4. API

### core-api, network module (new files: `category-*.ts`, `listing-*.ts`, `seller-hub.ts`, `routes-seller-hub.ts`)

Seller (org-scoped, users only):

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/orgs/:orgId/network/categories` | `org:network:read` | The seller's category requests with names and states |
| `GET /v1/orgs/:orgId/network/readiness` | `org:network:read` | §3.1 (TD-08b): what is done and what is missing, with the page that fixes each. 422 `NOT_A_SELLER` |
| `POST /v1/orgs/:orgId/network/categories` | `org:network:manage` | `{ categoryId, note? }`: ask to sell in a category (201). 422 `NOT_A_SELLER`, 404 `CATEGORY_NOT_FOUND`, 422 `CATEGORY_ARCHIVED` |
| `POST /v1/orgs/:orgId/network/categories/:categoryId/withdraw` | `org:network:manage` | Withdraw a request or stop selling in a category |
| `GET /v1/orgs/:orgId/listings/template?categoryId=` | `org:orders:read` | The category's name and its variant attributes, which Seller Hub writes into the template's columns |
| `POST /v1/orgs/:orgId/listings/upload` | `org:offers:manage` | `{ rows, dryRun }`, at most 500 rows: match each row (S4), check its category (S2), hand the matched rows to R1-12's sync, and answer one result per row (S5) |
| `GET /v1/orgs/:orgId/listings/facts` | `org:orders:read` | For each variant the seller offers: the product's facts the quality score reads (§4.3) |

Ops (staff):

| Route | Auth | Purpose |
|---|---|---|
| `GET /admin/network/categories?status=&orgId=` | `network:read` | The queue of requests, oldest first, with each seller's legal name and party status; at most 200 |
| `POST /admin/network/parties/:orgId/categories/:categoryId/decision` | `network:manage` | `{ decision: approve · reject · revoke, note }` |

Ops' screen is `apps/ops` `/queues/network/categories` (linked from the network queue): the requests by state, oldest first, with the seller's note, and approve, reject or revoke with a note for staff with `network:manage`.

No new permission: the seller's owners hold `org:network:manage` and `org:offers:manage`; members read with `org:network:read` and `org:orders:read` (Q4).

**The second part** calls routes other modules own, as the seller (S1):

| Route | Auth | Used for |
|---|---|---|
| `GET /v1/orgs/:orgId/seller-orders?status=&issue=` · `GET …/seller-orders/:id` | `org:orders:read` | The shop's orders and returns, one order with its payout (marketplace-orders.md §4) |
| `POST …/seller-orders/:id/accept` · `/decline` · `/cancel` · `/invoice` · `/dispatch` · `/deliver` · `/return/received` · `/return/replaced` | `org:orders:manage` | The seller's steps (the last five when it delivers itself) |
| `GET /v1/orgs/:orgId/materials-orders` · `GET …/:id` and its steps | `org:orders:read` · `org:orders:manage` | Project materials orders (materials-orders.md §4) |
| `PUT /v1/orgs/:orgId/locations/:id` | `org:offers:manage` | A pickup address's contact for the carrier |
| `GET /v1/orgs/:orgId/network/statement?month=` | `org:money:read` | The month's releases and payouts (Payments' statement, as Pro's) |
| `GET /v1/orgs/:orgId/network/gst-report?month=` | `org:money:read` | The GST month (new with this part; Payments' `GET /v1/parties/:partyRef/gst-report`, invoices-and-tax.md §4) |
| `POST /v1/media/uploads` with the organisation | `org:orders:manage` | Proof photos when the seller delivers |

### 4.1 The template and the upload

The template is a CSV per category. Seller Hub writes it from the template route, so it follows the category's schema. Columns, in this order:

| Column | Meaning |
|---|---|
| `seller_sku` | The seller's own code, echoed back in the report; never matched |
| `sku` | The platform SKU, when the seller knows it |
| `gtin` | The barcode (8, 12, 13 or 14 digits) |
| `brand`, `model` | The brand and the model or product name, as on the box |
| one column per variant attribute | e.g. `size`, `finish`, `colour`: they choose among a product's variants |
| `location_code`, `price`, `mrp`, `stock`, `lead_days`, `min_quantity`, `max_quantity`, `unit`, `low_stock_at`, `status` | The offer, exactly as R1-12's file sync reads it (offers.md §4) |

Seller Hub reads the file in the browser (CSV, or tab-separated as pasted from a spreadsheet; header names in any order and case; at most 500 rows and 256 KB), names every problem it can see without the catalogue, and sends the rows as JSON. core-api then, for each row:

1. **Matches** (S4), in order: the `sku`; else the `gtin`; else the `brand` and `model`, where the model is the product's `model` attribute when the category has one, or its title, compared without case, spaces or punctuation. A brand-and-model match that leaves several variants is narrowed by the row's attribute cells (a cell left blank, or an attribute the variant lacks, narrows nothing). A `gtin` given beside a matching `sku` must name the same variant (`keys_disagree`). Discontinued variants and archived products do not match (`variant_unavailable`).
2. **Checks** the matched variant's category against the seller's approvals (S2, `category_not_approved`), and that no earlier row names the same variant and location (`duplicate`).
3. **Hands** the rows left to R1-12's sync as one file with the canonical SKU, in one call with the same `dryRun`, and maps its results back to the seller's lines.

Outcomes: `create`, `update`, `unchanged` (dry run); `created`, `updated`, `unchanged` (applied); `failed` (matched but refused); `unmatched` (no single canonical variant).

### 4.2 Seller Hub screens

| Route | What it is |
|---|---|
| `/sign-in` · `/setup` | A one-time code by email or SMS (Identity); then the seller organisation to work as, or a new one (`POST /v1/orgs`, kind `seller`) |
| `/` | **Overview**: what is left to start selling, as the onboarding steps with the next one first; the quality meter's spread; low-stock offers |
| `/onboarding` | Business details (legal name, business type, PAN, GSTIN, registered address; checked at the source on save), send for review, the payout account once verified; "Where you stand", the readiness (§3.1) |
| `/locations` | Pickup addresses (R1-12's locations): add, rename, close and reopen |
| `/categories` | Categories to sell in: ask, see Ops' decision and note, withdraw |
| `/offers` · `/offers/:offerId` | Offers with stock, low stock first on demand, by location; each count as buyers see it ("Counted 5 Nov 2026", "Count again: last 5 Nov 2026", "Not counted yet"; offers.md §3.1, TD-08b), with a "To count again" figure and filter; one offer's price, MRP, stock, limits and status, and its stock movements. Owners correct tracked stock by hand (TD-08c, offers.md §3.1): "Adjust stock" on the offer (received, damaged or lost, counted, each with a reason) and a one-tap "Confirm this count" there and on each "Count again" row, each sent once per form (Idempotency-Key) and a count observed when the page read the offer, so a sale since keeps it out |
| `/listings/upload` | Bulk upload: the template per category, the file, the dry run's report per row, apply, the report as CSV |
| `/quality` | Every offer's score as a meter with its fixes, worst first |
| `/insights` | **Insights** (R1-31, seller-analytics.md): for 7, 28 or 90 days or chosen dates, how shoppers met the seller's products (listed, searched, viewed, its offer shown, carted) and its orders, each day, each product, prices against the lowest other seller in the city, sales lost to stock, orders by area, acceptance and delivery on time; the money (net sales) for owners only |
| `/orders` | **Orders**: the shop's orders in groups, those to accept first with the time left (24 hours), then project materials orders; the nav counts those to accept |
| `/seller-orders/:id` | One shop order: the steps it allows now (accept, decline, cancel before dispatch; invoice, dispatch with an e-way bill above ₹50,000 and deliver with photos when the seller delivers), what to pack, the shipment or delivery, a return or claim with the buyer's description and photos, and **the payout**: goods, what returns took back, commission and its GST, TCS, TDS and what reaches the bank, estimated until the return window ends, then as released, with the invoices and payouts |
| `/orders/:id` | One project materials order (R1-11): confirm with a date or decline, invoice, dispatch, deliver, a damage claim, the payout; a shop order's id here goes to its own page |
| `/seller-orders/:id/packing-slip` · `/orders/:id/packing-slip` | A slip to print and put in the box: the seller's legal name and GSTIN, where it goes (the city and PIN code only when our carrier delivers, whose label carries the address), the order, invoice and tracking, and the goods without prices |
| `/returns` | Returns and claims: what each buyer asked, where it stands and what it refunds; the nav counts the open ones |
| `/payouts` | **Owners**: what is coming (delivered orders and the day each is paid), the month's releases with every deduction, the payouts and their bank references, and the month as CSV |
| `/gst` | **Owners**: the month's tax invoices and credit notes issued in the seller's name, the HSN summary, the TCS collected from its payouts and reported against its GSTIN, and our commission invoices to it; each section as CSV. TCS counts by payout month, supplies by invoice month, and the page says so |

Tables collapse into labelled rows below 640 px. Every page has designed empty, error and success states. Members see orders and returns and may not act; payouts and GST are shown to owners only (Q4).

Seller Hub's own route handlers: `POST /api/listings/upload` (the dry run and apply as JSON, refused from any other origin, for another business than the page's, or for a member), `GET /listings/template?category=` (the CSV download), `POST /api/uploads` (a proof photo, sent on by the server so the browser stays on Seller Hub's origin), `GET /payouts/statement.csv?month=` and `GET /gst/report.csv?month=&section=supplies|hsn|tcs` (owners only; cells defused against spreadsheet formulas). Every other change is a server action.

### 4.3 Listing facts and the quality score

`GET …/listings/facts` answers, per variant offered: the product's title, brand, status and category (with whether the seller is approved for it), its images (ready and total), the variant's GTIN and declared MRP, the GST rate of the product's HSN today, and the catalogue's problems that concern this variant (the product's own and this SKU's: required attributes, Legal Metrology declarations, BIS, HSN).

Seller Hub scores each offer from those facts and the offer (`apps/seller/src/lib/quality.ts`, pure, S6):

| Deduction | Points | Fix | Who |
|---|---|---|---|
| Category not approved | 40 | Ask to sell in the category | you |
| Product not on sale (draft or discontinued) | 20 | The catalogue team publishes it; nothing sells meanwhile | catalogue |
| Out of stock (tracked, none available) | 15 | Restock, or withdraw the offer | you |
| Stock not tracked | 15 | Enter the units on hand | you |
| Price with GST above the product's MRP (no MRP of the seller's own) | 25 | Lower the price, or declare your stock's MRP | you |
| No MRP at all | 10 | Enter the MRP printed on your stock | you |
| Running low | 5 | Restock soon | you |
| No low-stock level | 5 | Set one, to hear before it runs out | you |
| Dispatch slower than 3 days | 5 | Dispatch sooner: delivery time ranks the buy box (offers.md O5) | you |
| No photos / fewer than 3 | 20 / 5 | Send photos to the catalogue team | catalogue |
| Required details missing | 15 | Send the missing details to the catalogue team | catalogue |
| Legal declarations or BIS missing | 15 | The product cannot be published until they are added | catalogue |
| No barcode | 5 | Send the GTIN to the catalogue team | catalogue |

A withdrawn offer is not scored: it is shown as off sale. The deductions are advice, as the catalogue's own score is (catalogue.md I7); the rules that block selling stay in Commerce and Network.

## 5. Events

None published or consumed in this part. A category decision is shown in Seller Hub; telling the seller by email and push needs a `network.seller_category.decided.v1` event in the contracts registry (Q10). Low stock already reaches the seller through `commerce.offer.low_stock.v1` (offers.md §5), whose deep link (`seller_offer` in `@platform/contracts` `links.ts`) is Seller Hub's `/offers/:offerId`. The order links there, `seller_order` (`/orders/:id`) and `seller_marketplace_order` (`/seller-orders/:id`), open the second part's pages; the second part neither publishes nor consumes an event of its own.

## 6. Calls to other modules and providers

The network module's new service (`createSellerHub`) reaches other modules only through `SellerHubPorts`, wired in `src/seller-hub-ports.ts` and `app.ts`:

- **Catalogue**: a category's facts (name, path, active, variant attributes); candidate variants by SKU, GTIN and brand (a variant's SKU, GTIN, product, brand, model, attributes, category path, availability); a product's facts and problems (`products.get`).
- **Commerce**: the file sync (`offers.sync`, R1-12) and the variants the seller offers.
- **Pricing**: the GST rate of an HSN today. **Media**: which images are ready.

**The commerce hook (S2), built with R1-13 (2026-10-17).** Every path that makes an offer now asks Network: the seller's and Ops' saves, the file sync (and so Seller Hub's upload), and R1-11's city-wide price lists that Ops load for anchor sellers (`PUT /admin/commerce/price-list`, 422 `CATEGORY_NOT_APPROVED` naming the SKUs). Tests: `services/core-api/test/commerce-category-approvals.test.ts`. The hook:

```ts
// commerce/ports.ts, CommercePorts
/** Network: whether this seller may offer a variant in this category path (seller-hub.md S2). */
mayOffer(sellerOrgId: string, categoryPath: readonly string[]): Promise<boolean>;
```

checked in `offers.save` (422 `CATEGORY_NOT_APPROVED`) and in `offers.sync`'s `syncRow` (a `category_not_approved` problem on `sku`), with the variant's `categoryPath` from `ports.variants`; wired in `app.ts` as `mayOffer: (orgId, path) => sellerHub.categories.mayOffer(orgId, path)` (Seller Hub is built after Commerce there; the port is only called at request time). Each file and price list asks once per distinct category. Ops' routes (`/admin/commerce/…`) and R1-11's city-wide price lists go through the same check; anchor sellers' existing categories were granted first (Q3).

No third-party provider.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Identity down | Pages show "unavailable" rather than signing the seller out (as Pro) |
| core-api down on a page | The page's error state with a retry; on a form, the error code in the URL |
| PAN or GSTIN provider down | Network's 503 `PROVIDER_UNAVAILABLE`, shown as "try again shortly"; nothing is marked verified |
| A file with a bad header, too many rows or too large | Refused whole in the browser with the reason; nothing is sent |
| Rows that match nothing, several things, or a category not approved | Reported per row; the others go on |
| The sync refuses a row (price, MRP, location, stock below held) | Reported per row with the sync's problems; the others apply (offers.md O8) |
| The same file applied twice | The second run reports `unchanged` |
| A stock adjustment or "Confirm this count" sent twice (a double tap, a retry) | One effect: the form's Idempotency-Key answers the first result (TD-08c) |
| A count confirmed or entered after a sale or a newer count made since the page loaded | Kept on record, not applied; the seller is told to check the units on hand and count again (offers.md §3.1) |
| Two requests for the same category at once | One row; the second request gets the row, or 409 `CONFLICT` on a first insert race |
| Ops decide a request the seller just withdrew | 409 `INVALID_TRANSITION` |
| A category archived after approval | The approval stays; its products leave the storefront with it (catalogue.md) |

## 8. Tests

- **core-api** (`network-seller-hub.test.ts`, Postgres container): category requests by the seller and decisions by Ops with their audit rows; every state move and a refusal; a vendor or another organisation refused; asking again is idempotent. The upload: matching by SKU, then GTIN, then brand and model with attribute narrowing; ambiguous, unmatched and disagreeing rows; categories not approved (and approved through a parent); duplicates; a dry run that writes nothing; applying, then applying again unchanged; the sync's own problems on the seller's lines. Listing facts. `network-seller-rules.test.ts`: the matcher and the category rules, pure.
- **Seller Hub** (vitest, as Pro, `apps/seller/test`): `middleware` (the matcher and the CSP), `routes` (the upload route's same-origin and JSON guard, a business switched meanwhile, members, and the template download), `onboarding` (the steps and ready to sell), `bulk-upload` (the file reader, the report and its CSV, the template), `quality` (every deduction, the bands and the summary), `lib` (money, paths, messages, the offer form, the categories tree), `sign-in` (codes and the business set up as a seller), `orders` (groups, the accept window, the steps each state allows, forms read into core-api's bodies, the payout's lines and notes, the pickup contact), `uploads` and `photo-picker` (the proof photo route and its picker) and `money` (CSV cells defused and exact, IST months, the statement and each GST section with credit notes negative, and the two downloads for owners only); `adjustments` (TD-08c: the "Adjust stock" form and "Confirm this count" read into the adjustment, a count always observed at the page's read, the outcome and refusals in words, the actions sending the form's Idempotency-Key and never reaching core-api with a wrong form, and the panel) and `offers-page` (the counts to take again and, for owners, each row's one-tap confirmation); `src/lib` at 80% or more.
- **Playwright** (`apps/seller/e2e/seller.spec.ts`): a new seller signs up, gives its details, adds a pickup address with who hands goods to the carrier, asks for a category and sends its application; Ops approve both through the API; the seller opens its payout account (the mock aggregator activates it), downloads the template, uploads 100 rows matched by SKU, GTIN and brand and model (the last 30 narrowed by finish), checks them, applies them, and finds 100 offers with their quality; on product 1 it confirms the count in one tap and records 5 units received with a reason, both shown in the stock movements (TD-08c). Then a buyer orders product 1 through the APIs and pays once on the mock aggregator; the seller sees it to accept, accepts in Seller Hub, opens the packing slip; the mock carrier's signed webhooks collect and deliver it; the order shows its estimated payout and tax invoice; the hold is released with the breakdown core-api scheduled, as Payments' job would after the return window; the order shows the payout as released, ending in the net; `/payouts` lists the release and its CSV names the order; `/gst` shows the invoice, HSN 6907 and the TCS, and its supplies and TCS CSVs download. Axe and the 320 to 1440 px widths on every page.
- **Ops** (`apps/ops/test/seller-categories.test.ts`): the category queue's states, views, decisions and refusals in words.

### 4.4 Promotions (R3-06)

`/promotions`: the seller's own discounts and coupons on its own offers, written, started, paused and ended by owners and read by members (`seller-promotions.md` §6). They come off the seller's invoice before GST.

## 9. Open questions

Defaults built while the owner was away; each can change before launch.

| # | Question | Default built |
|---|---|---|
| Q1 | The onboarding steps | **Network's application for kind `seller`** (PAN, GSTIN, registered address; no trades, areas or background check), **send for review**, then **the payout account** once verified (network.md Q3), **pickup addresses as R1-12's locations**, and **categories** approved by Ops. Steps are derived, never stored |
| Q2 | How categories are approved | **The seller asks, Ops approve, reject or revoke** with a note, in Network (`network_seller_categories`). An approval covers the category and every category below it. Ops' second-person rule (R1-52) does not apply: the asker is always the seller's own user |
| Q3 | Sellers that sold before approvals existed (R1-11's anchor sellers) | **A one-off grant in core-api's migration `0050_marketplace_orders`, run when the commerce hook landed (R1-13)**: the product category of every active offer is approved for its seller, by the system, with an audit row per grant (`network.seller_category.approved`, `grant: existing_offers`); a category Ops or the seller already decided is left as it is. The migration was chosen over a step in the local seed and the smoke run because it reaches every database that already has offers (a developer's, and any staging one later) exactly once, before the code that refuses them serves, and needs no one to remember a step; the test runs the migration's statement against an anchor seller's price list. A fresh database has no offers, so new sellers (the smoke run's included) ask for their categories and Ops approve them, as Seller Hub's onboarding does |
| Q4 | Who in the seller organisation does what | **Owners** apply, ask for categories, open the payout account, upload, and change offers and locations (`org:network:manage`, `org:offers:manage`); **members** see everything and change nothing (`org:network:read`, `org:orders:read`). **Since the second part:** owners also act on orders (`org:orders:manage`); members see orders and returns but not money: payouts, the GST report and the CSVs are owners' (`org:money:read`), as in Pro. Separate order and stock staff roles wait for Identity's custom roles |
| Q5 | Bulk upload's matching | **SKU, then GTIN, then brand and model**, narrowed by the attribute cells, exact after normalising case, spaces and punctuation: no fuzzy matching, so no wrong listing. A later version may suggest close matches for the seller to confirm |
| Q6 | Rows that match no product | **Reported as unmatched**, with the brand and model the seller gave. A **product-proposal queue** for Ops (the row becomes a draft canonical product to review, R1-48's moderation) comes later; meanwhile the report CSV is what a seller sends the catalogue team. Built in R1-48 (marketplace-operations.md M4): an unmatched row is proposed from the upload report, and the seller follows its proposals at `/listings/proposals` |
| Q7 | Product photos from sellers | **Not in this part.** Canonical products' photos are the catalogue team's; a seller's photos need a seller-owned Media purpose and arrive with the proposal queue, following Pro's presigned uploads |
| Q8 | The quality score | **Per offer**, the deductions in §4.3, the product's half from the catalogue's facts and the offer's half from Commerce. Advice, not a gate. Ops' own catalogue score (catalogue.md I7) stays as it is |
| Q9 | Orders, returns, payouts and GST reports | **After R1-13.** They need from it: the seller's order list and detail with an SLA to accept or reject; accept and reject with a reason; a pick list and packing slip per order; pickup booked through Logistics (R1-09) with tracking; return requests with evidence and the seller's accept or dispute; the payout statement per order with commission, fees, TCS, TDS and returns as lines; and the GST report (GSTR-1 lines of the seller's supplies, and the TCS the platform collected, GSTR-8) by month. **Built (2026-10-17)** as §4.2: orders with the 24-hour window, accept and decline with a reason, pick list and packing slip, the carrier's pickup booked on accepting with tracking on the order, returns and claims with the buyer's evidence (a return in its window goes ahead; a disputing seller asks support), the payout per order as lines (estimated, then released), `/payouts` and `/gst` with CSVs. The GST report reads Payments' documents by the issuing party, never by GSTIN (invoices-and-tax.md §3) |
| Q12 | For the owner before launch | **The GST report's basis**: supplies by invoice date, TCS by payout date, so one order's two may fall in different months; the tax adviser confirms it and the GSTR-1 sections (B2B, B2C small, HSN) the report should name. **The supply invoice PDF** is issued and stored, but Seller Hub lists invoices without a download until Media lets a seller read documents issued in its name. **The buyer's return photos** are shown to the seller as evidence of the return: the privacy notice (DPDP) must name that purpose |
| Q10 | Telling the seller about a category decision | **Shown in Seller Hub only.** Email and push need a `network.seller_category.decided.v1` event and a Comms route |
| Q11 | Upload size | **500 rows a file**, R1-12's limit: a seller with more uploads several files, one per category or location |
