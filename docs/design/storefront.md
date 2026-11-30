# Storefront — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-17: browsing (slices A to E) and the cart, checkout and orders (slice F) built against the defaults in §9; Lighthouse meets SF10 on four key pages; the product page is re-measured on a Linux build (§10b) |
| **Plan task** | R1-16 |
| **Inputs** | PRD §5 (search with typos and synonyms, filters, the product page, calculators, compare, moodboards), §5.1 (canonical products, the buy box), §5.2 (the promise per item by PIN code), §13.1 (principles), §16 (LCP); R1 plan D6 (pure marketplace), §5.6 (budgets); `ui-direction.md`; `public-site.md` (R1-17's `web`: frame, caching, structured data, W1–W7); `catalogue.md` (attributes marked `facet`, I3 Legal Metrology, I4 BIS); `search.md` §4; `offers.md` §1, §4, O10, Q11; `logistics.md` §4; `compliance.md` K3 (who sells), Q4 (analytics); ADR-0016 (analytics) |
| **Deployable** | `apps/web` (Next.js 15); core-api module `boards` (new; migration `0049_boards`); one field on Catalogue's public product (`variants[].id`) |

---

## 1. Purpose and boundary

`web` becomes a materials shop. A visitor **finds** (categories with their facets, search with typos and synonyms), **decides** (the product page: the material first, then the offer and who sells it, the price with GST against the MRP, when it reaches their PIN code, the specs and the declarations the law asks for; calculators that turn an area into boxes, litres or bags; compare up to four), and **keeps** (moodboards). Buying arrives with R1-13: the product page keeps the place where "Add to cart" goes.

It does **not**:
- price, rank or hold stock: the buy box is Commerce's (offers.md §1), and R1-13's cart prices on the server again;
- match words: typos, synonyms and facet counts are Search's (search.md §4);
- store compare lists (the browser keeps them) or keep a guest's board anywhere but the guest's own cookie;
- run the cart, checkout, order tracking or the account's addresses, orders and reorder: they follow R1-13 (§10).

| # | Invariant |
|---|---|
| SF1 | Prices shown are the buy box's offers. The unit price excludes GST, as the offer holds it; the price with GST adds GST at the variant's rate on the line, rounded half-up to the paisa, exactly as Pricing prices a goods line (the rule `offerProblems` holds against the MRP, O10). An offer without a GST rate shows no price and says it cannot be bought online yet. Freight and dates are Logistics' quote and say they are confirmed at checkout |
| SF2 | Every offer shown names who sells it: legal name, GSTIN, registered address and rating from published reviews (compliance.md K3; E-Commerce Rules r.5(3)(a)), with customer care through our support desk |
| SF3 | The product page shows the Legal Metrology declarations when the category is under it (generic name, manufacturer or packer and address, country of origin, the importer when not India, consumer care; the MRP and net quantity per variant) and the BIS standard with the licence or registration where a Quality Control Order applies, as Catalogue answers them, never edited |
| SF4 | A calculator answers only from the catalogue facts it names. A missing fact refuses with that fact's name, never a default. Boxes, packs and bags are whole numbers that always cover the area with its wastage (or coats), and one fewer would not: exact rational arithmetic, no floating point |
| SF5 | Compare holds at most 4 variants, all of one leaf category. A fifth, or one from another category, is refused in words, never dropped silently |
| SF6 | A board is its owner's: every board route reads and writes only the signed-in customer's boards, and anyone else's board or item is 404. At most 20 boards and 60 items each |
| SF7 | A guest's board moves into the account at sign-in once: the move carries the guest board's reference, so a retry, a lost answer or a second tab returns the same board |
| SF8 | Filters reach Search only as `f.<key>=<value>` of the category's facets and `brand`; what Search ignores is not shown as applied; the visitor's words travel only as `q` (search.md S4) |
| SF9 | Analytics events leave only for a signed-in customer whose `analytics` consent Identity holds as granted. They carry ids, slugs and counts, never the words typed or a PIN code. Sellers' counts (R1-31, seller-analytics.md A3) are not events about a person: the server reports, for every visitor but crawlers and prefetches, which products a page listed, a product page's variant, quantity and city, and an add naming its offer, with its own service credential |
| SF10 | Key pages meet W7 (LCP < 2.5 s on the mobile profile, Lighthouse accessibility ≥ 95, no serious axe violation). The product's first image is the only eager, high-priority image; everything below the fold is lazy and sized |
| SF11 | A guest's cart moves into the account at sign-in once: the move carries the cart's reference as the merge's Idempotency-Key (minted again on every change), so a retry or a lost answer replays and never adds the quantities twice. The cookie goes once merged, or when core-api can never take it (400); anything else (the session gone, the key in use, core-api down) keeps it for the cart page's "Move them here". The place goes with the lines only when one names no offer, so the key's request does not change when the visitor's place does |

## 2. Data model

**`web`** keeps no table. Two first-party cookies, httpOnly and `Lax`, and one browser key:

| Name | Holds | Life |
|---|---|---|
| `web_place` | The city and PIN code the visitor chose for the buy box and the promise | 30 days |
| `web_board` | The guest board: a reference (a random UUID) and up to 24 `{ product slug, SKU }` pairs, under 3 KB | 90 days |
| `brand_compare` (localStorage) | The compare tray: the category and up to 4 `slug~SKU` | until cleared |
| `web_cart` | The guest cart (slice F): a reference and up to 20 `{ product slug, variant id, offer id or none, quantity }`, under 3.8 KB | 30 days |

No cookie holds personal data or is logged; a malformed one reads as empty.

**core-api, module `boards`** (`core_api` schema):

**`moodboards`** (`brd_…`; not `boards`, a word Catalogue's seeds use, which the table-ownership test would read as a reference)

| Column | Notes |
|---|---|
| `id` | text PK |
| `owner_id` | The customer (`usr_…`) |
| `name` | 1 to 60 characters. The customer's own words: never logged; audit rows carry ids and counts |
| `client_ref` | The guest board's reference when this board came from one (SF7); else null. At most 64 characters |
| `created_at`, `updated_at` | `updated_at` moves with every change to the board or its items |

Unique (`owner_id`, `client_ref`) where `client_ref` is not null; index (`owner_id`, `updated_at`).

**`moodboard_items`** (`bdi_…`)

| Column | Notes |
|---|---|
| `board_id` | FK `moodboards`, deleted with it |
| `product_id`, `product_slug` | The product as saved; the slug links to its page |
| `sku` | The variant saved, or null for the product |
| `title`, `brand`, `category_name`, `image_url` | A snapshot from Catalogue's public product when saved (the thumbnail, or null) |
| `added_at` | |

Unique (`board_id`, `product_id`, `coalesce(sku, '')`): saving the same thing twice keeps one. Index (`board_id`, `added_at`). Boards show no price: a price needs a city, a PIN code and a quantity, and the product page answers it live.

## 3. State machines

None. A board exists until its owner deletes it; items are added and removed. Every write (board created, renamed, deleted; item added, removed) writes an audit row in its transaction (`board.*`, ids and counts only). Nothing moves money.

## 4. API

**core-api** (all `{ authenticated: true, kinds: ['user'] }`; writes 120 an hour per person, as reviews):

| Route | Purpose |
|---|---|
| `GET /v1/me/boards` | The customer's boards, last changed first: `id`, `name`, `itemCount`, `covers` (up to four thumbnails), `updatedAt` |
| `POST /v1/me/boards` | `{ name, clientRef?, items? }` (at most 60 `{ productSlug, sku? }`). 201 with the board, its items and `skipped` (slugs not on sale, or SKUs they do not have). A `clientRef` this customer already used answers 200 with that board as it is (SF7). 409 `BOARD_LIMIT` at 20 boards |
| `GET /v1/me/boards/:boardId` | The board and its items, newest first |
| `PUT /v1/me/boards/:boardId` | `{ name }` |
| `DELETE /v1/me/boards/:boardId` | 204 |
| `POST /v1/me/boards/:boardId/items` | `{ productSlug, sku? }`: 201 the item, or 200 the one already there; 422 `PRODUCT_NOT_ON_SALE`, `SKU_UNKNOWN`; 409 `BOARD_FULL` at 60 |
| `DELETE /v1/me/boards/:boardId/items/:itemId` | 204 |

A board or item that is not the caller's is 404 `NOT_FOUND` (SF6). Boards reach Catalogue only through a port wired in `app.ts` (`product(slug)`: the active product's id, title, brand, category, first image and SKUs).

**Catalogue.** `GET /v1/catalogue/products/:slug` gains `id` on each variant (`var_…`): the buy box is keyed by it, and so will be the cart.

**Routes in `web`:**

| Route | Auth | What |
|---|---|---|
| `/products` | public | The shop's front: search, the top categories as swatch tiles, their subcategories |
| `/categories/:slug` | public | The category's products from Search with its facets, brands and counts; subcategories; pages of 24 |
| `/search?q=` | public | Words across the catalogue, brands, and links that narrow to a hit's category |
| `/products/:slug` | public | §3 of the page below; `?sku=&quantity=` and the calculators' inputs in the query |
| `/products/:slug/spec?sku=` | public | The printable spec sheet (§9 Q4) |
| `/compare?items=` | public | Up to four `slug~SKU`, side by side |
| `/boards` | public | The guest board |
| `/account/boards`, `/account/boards/:id` | customer | The customer's boards |

**The product page**, top to bottom: the gallery (4:5, the first image eager) beside the title, brand and variant choice; the buy box (the winner's price with GST, "inclusive of all taxes", the MRP struck through when above it, the unit, minimum and maximum, the seller card, the delivery days); "Deliver to" (city and PIN code, kept in `web_place`) and, with a PIN code, Logistics' promise and freight; the other sellers in the buy box's order, each with its card; the calculator for the category; specs (the category's attributes, product and variant level); the declarations (SF3); compare, save to a board, and the spec sheet. Structured data: `Product` with an `Offer` per seller shown (`price` with GST, `priceCurrency` INR, `availability`, `seller`), `BreadcrumbList`.

**Server actions:** `setPlace` (city and PIN code into `web_place`), `saveToBoard` (the guest cookie, or the account's board), `removeFromGuestBoard`, `moveGuestBoard`, and the account's board writes. Each returns to the page with a code (W5).

## 5. Events

None published or consumed. Analytics (SF9) are app events through Workers' `POST /v1/events` as the customer (ADR-0016), sent after the response:

| Event | Props |
|---|---|
| `products_searched` | `category` (slug or null), `has_words`, `filters`, `results` |
| `product_viewed` | `product_id`, `category`, `has_offer` |
| `products_compared` | `category`, `items` |
| `board_item_saved` | `product_id`, `guest` |

## 6. Calls to other modules and providers

| Call | Through | Cached |
|---|---|---|
| Category tree | core-api `GET /v1/catalogue/categories` | 10 minutes |
| Category and search results | Search `GET /v1/search/products` at `SEARCH_URL` (new in web's config; port 4006 locally) | 60 seconds |
| A category's list when Search is down | core-api `GET /v1/catalogue/categories/:slug/products` | 60 seconds |
| A product | core-api `GET /v1/catalogue/products/:slug` | 5 minutes, tag `product:<slug>` |
| Buy box | core-api `GET /v1/commerce/variants/:id/buy-box` with the visitor's `X-Forwarded-For` | never: eligibility and stock are read live (offers.md §7) |
| Promise | core-api `POST /v1/logistics/quote`, likewise | never |
| Boards | core-api `/v1/me/boards…` as the customer | never |
| Consent | Identity `GET /v1/me/consents` as the customer | once per request |
| Analytics | Workers `POST /v1/events` at `WORKERS_URL` (optional: without it nothing is sent) | — |
| Sellers' counts (R1-31) | core-api `POST /internal/storefront/signals` with the `web` service client's token (`WEB_CLIENT_ID`, `WEB_CLIENT_SECRET`; optional: without them nothing is reported) | — |

No third-party provider.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Search is down or answers 503 | A category page falls back to Catalogue's own list, without filters ("Filters are back in a moment"); the search page says search is unavailable and shows the categories |
| A category or product is unknown, archived or a draft | 404 |
| core-api is down on a product page | The error page: the product is core-api's, so there is nothing to show without it |
| The buy box fails | The product, its specs and declarations still show; the buy box says prices are unavailable and gives the phone number |
| No offer serves the city, PIN code or quantity | "Not sold for delivery to {place} in that quantity yet", with the quantity limits when an offer exists elsewhere |
| Logistics refuses or is down | `NOT_SERVICEABLE`: "We cannot deliver to {PIN} yet". `PARCEL_UNKNOWN`, `PICKUP_UNKNOWN`, `LOGISTICS_UNAVAILABLE`: the buy box's delivery days stay, and the date and freight show at checkout |
| A calculator fact is missing | SF4: the calculator says which fact the product lacks and offers the lead form instead |
| Boards are unavailable | Saving says "We could not save that; try again"; the board pages show the error with a retry |
| A saved product leaves sale | The board keeps its snapshot; its page answers 404, which says it is no longer on sale |
| The guest board cannot move at sign-in | Sign-in still succeeds; the cookie stays, and the account's boards page offers "Move the {n} things you saved" |
| Two tabs move the same guest board | Both send its reference; the second gets the first's board (SF7) |
| localStorage is unavailable | Compare still works from the page's URL; the tray just does not count |
| Analytics fail | Swallowed after the response; the page never waits for them |

## 8. Tests

- **Unit** (`apps/web/test`, vitest; `web`'s 80% gate over `src/lib` and `src/components`): the calculators, with property tests over seeded random inputs (boxes always cover the area with its wastage and one box fewer would not; paint packs cover every coat; grout packs cover its weight; each refusal names its fact); compare's limits (four, one category, duplicates); the search query from the URL and its mapping back (chips, ignored filters, pages); the buy box mapping (price with GST against Pricing's rule, MRP, seller cards, a missing rate); the promise from the logistics quote; the `Product`/`Offer` JSON-LD; the guest board's cookie and the move at sign-in; the components as they render.
- **core-api** (`test/boards.test.ts`): every route, the owner checks (another customer and staff get 404 or 403), the limits, adding twice, a product off sale, the guest import with its reference replayed, deleting a board with its items, audit rows; and Catalogue's public variant `id`.
- **Playwright** (`apps/web/e2e/storefront.spec.ts`, Pixel 7, axe with reduced motion, no sideways scroll): the shop's front, a category with a facet applied, a search with a typo, a product page with its buy box, seller card, declarations, calculator and spec sheet, compare of two variants, and a guest board that moves into the account at sign-in.
- **Lighthouse** (mobile, production build, the coordinator): the shop's front, a category page, the search page and a product page.

## 9. Open questions

The owner was not available; each default below is built and can be changed.

| # | Question | Default built |
|---|---|---|
| Q1 | The calculators and the facts each needs | **Four, chosen by the product's facts.** **Tiles, flooring and wallpaper**: area (sq ft or sq m) and wastage (10% by default for a straight lay, 15% suggested for diagonal or herringbone, 0–30%), with `coverage_per_box` (or `coverage_per_roll`), a number in `sqft` or `sqm`, on the variant or the product; boxes = ⌈area × (1 + wastage) ÷ coverage⌉, and pieces when `pieces_per_box` is there. **Paint**: area and coats (2 by default, 1–4), with `coverage_per_litre` (per coat, `sqft` or `sqm`) and the pack in litres (`pack_size` in `l`, else the variant's net quantity in `l` or `ml`); packs = ⌈area × coats ÷ coverage ÷ pack⌉. **Tile adhesive** (`type` is `tile_adhesive`): area and wastage (5%), with `coverage_per_bag` (`sqft` or `sqm`, at the maker's bed); bags = ⌈area × (1 + wastage) ÷ coverage⌉. **Grout** (`type` is `grout`): area, the tile's length, width and thickness and the joint width (3 mm by default) from the visitor, and wastage (10%), with `density` (kg per litre) and the pack in kg (net quantity in `kg` or `g`); kg = area in m² × (L + W) ÷ (L × W) × T × J × density, the makers' published rule. The seeded "Adhesives & tools" category has no `coverage_per_bag` or `density` yet: **Ops** add them to it, and until then those two calculators refuse (SF4) |
| Q2 | Compare | **Up to 4 variants of one leaf category**, side by side on the category's attributes (product and variant level), with net quantity, MRP and the buy box's price with GST for one unit at the visitor's place; rows that differ are marked. Client state (`brand_compare`) plus the page's URL, so a comparison can be shared or bookmarked |
| Q3 | Moodboards | **Signed-in customers' boards server-side** (core-api `boards`, §2, §4). **Guests** get one board in a cookie (24 things), which moves into the account at sign-in as "Saved before you signed in" (SF7). Boards hold products or variants, not prices |
| Q4 | The spec sheet: a print page or Workers' PDF render | **A printable page** (`/products/:slug/spec`, a print stylesheet, "Print or save as PDF"). Workers' render (`media:render`, media.md §4) is for documents a service issues and keeps: it needs a service client and permission that `web` does not have, renders asynchronously into Media, and would keep a stored PDF per product and variant that must be re-rendered on every catalogue change or served stale, and a stale declaration is a Legal Metrology problem. The print page is always the live catalogue, needs nothing new, and every browser saves it as a PDF. Revisit if sellers need a file to attach to quotes (R1-30) |
| Q5 | What the product page shows | **The buy box's winner** with its price with GST (SF1) and MRP, "inclusive of all taxes", the unit, limits, the seller card (SF2) and delivery days; **the others** below with their cards; **the promise** for a PIN code the visitor gives (Logistics' quote: the date and the freight with GST, "confirmed at checkout"); the declarations (SF3). Until R1-13 the buy action says buying online opens soon and offers the phone and the lead form |
| Q6 | Where the shop lives | **`/products`, `/categories/:slug`, `/search`, `/products/:slug`, `/compare`, `/boards`.** The first three slugs are already reserved for the CMS (`RESERVED_SLUGS`); **`compare` and `boards` must join them** in `packages/contracts/src/content.ts`, a hand-written file outside this task: until then a CMS city with either slug would be shadowed |
| Q7 | Sort | **Best match, newest, price both ways, ships soonest (R2-04)**, from the offers' facts Search now indexes (`storefront-gaps.md` §3); the page says the order it shows |
| Q8 | Analytics | **Signed-in customers who turn on "Help us improve the shop"** on the account's privacy page (Identity's `analytics` consent); guests send nothing, and there are no third-party trackers (compliance.md Q4). The privacy notice should name it: R1-47's legal review **(owner)** |
| Q9 | The city and PIN code a buy box uses | **The launch city, Bengaluru,** until the visitor picks a served city; a PIN code given refines serviceability and adds the promise. Both stay in `web_place` for 30 days |
| Q10 | Products no seller offers | **Shown**, with "Not sold for delivery to {place} yet". Hiding them from search waits for Search to index offers (search.md Q2) |
| Q11 | Facets | **Every facet attribute of the category** with its values and counts, several values of one key widening and keys narrowing (Search's rule), and brand; with R2-04 also price bands, in stock only and ships within 1, 3 or 7 days (`storefront-gaps.md` §3) |
| Q12 | Shared components | **None moved into `@brand/ui` yet**: nothing here is reused by Seller Hub or Pro today. The spec table is the first candidate, for Seller Hub's listing preview (R1-30) |

## 10a. As built (browsing)

- **Where the rules live.** `apps/web/src/lib/storefront/`: `catalogue.ts` and `values.ts` (reads and values in words; `values.ts` has no schema library, so the browser's compare button stays small), `search.ts`, `buy-box.ts`, `place.ts`, `calculators.ts`, `compare.ts`, `boards.ts`, `structured-data.ts`, `analytics.ts` and `paths.ts`, all unit-tested; `data.ts`, `track.ts` and `guest-move.ts` are the server glue (cookies, URLs, `after`), outside the coverage gate as `web`'s other loaders are. Components are in `src/components/storefront/`, the stylesheet in `src/app/storefront.css`.
- **Variant labels** name only what differs between a product's variants ("Glossy · 800 x 800"); a product with one variant shows all its variant facts.
- **Calculator inputs** travel in the product page's query (`area`, `unit`, `wastage`, `coats`, `length`, `width`, `thickness`, `joint`), so an answer can be shared; "Price 9 boxes" sets the buy box's `quantity` only for an offer sold by the box, roll or piece.
- **Outside `web` and `boards`**, each additive: `brd` and `bdi` in the kernel's id prefixes; `id` on Catalogue's public variants (`routes-public.ts`, with its test); `SEARCH_URL` and `WORKERS_URL` in `web`'s local environment (`scripts/db-reset.ts`). `web`'s materials pages read R1-13's new `returning` order status as the refund it leads to, until R1-13's order pages replace them.
- **Playwright on the stack** (2026-10-17, with OpenSearch): the four browsing tests pass. The run found three faults, now fixed: the filter chips were named "Polished , remove" (an absolutely positioned hidden span; the chip now carries its name), the compare page was wider than a phone under reduced motion (the table's hidden text escaped its scroll box once no transform held it; `.compare-scroll` is now its containing block), and a delivery check Logistics could not quote did not name the PIN code (now "Delivery to 560038: the date and charge show at checkout."). The spec asks Ops to approve the anchor seller for tiles first (seller-hub.md S2).
- **Owner, once:** `web`'s task definition needs `SEARCH_URL` (and `WORKERS_URL` for analytics) in AWS; `compare` and `boards` should join `RESERVED_SLUGS` (§9 Q6).
- **Stock, honestly (plan TD-08b, 2026-11-07; offers.md §3.1).** The buy box's offers carry `stockFreshness` and `stockCountedOn` (the IST date only, so no one learns a seller's sync times), judged by Commerce under `commerce.stock.fresh_hours.*`; the shop never works freshness out from times. The product page says, in the winner's facts and under each other seller: "Stock counted by the seller on 5 Nov 2026"; "Stock last counted on 5 Nov 2026; the seller confirms it when accepting your order"; or "Stock not counted online; the seller confirms it when accepting your order" (untracked, or tracked and never counted). A confirmed line is ticked like the other facts; a stale or uncounted one has a caution mark and colour and says so in words (`data-slot="buy-stock"` with `data-state`; the compare page's row is `data-slot="compare-stock"`). The compare page adds a Stock row from each column's winner. Never the count (Q11), never a promise: the cart and checkout are unchanged (checkout reserves what is available; the seller accepts or declines). An older Commerce without the fields shows no stock line. Strings in `libShopBuyBox` (`stockConfirmed`, `stockStale`, `stockNotCounted`) and `shopCompare` (`stockRow`), Hindi and Kannada machine drafts.

## 10b. As built (slice F: cart, checkout, orders)

- **Pages.** `/cart` (public, noindex): the account's cart priced by core-api once signed in, else this device's `web_cart` priced from the public buy box and confirmed at checkout; lines grouped by the seller who ships them, with the seller's card (K3), each line's problem in words and its quantity and remove forms. "Cart" joins the header. `/account/checkout` (sign-in returns only to `/account/`, W4): where to deliver (a saved address or a new one with who takes the goods, their mobile and the floor, saved to Identity first), then each seller's part with its freight and promise for that address, the contact prefilled from the address, and one payment on the aggregator's page (an `attempt` key per render, W3); a payment already open is offered first, so a second checkout does not hold the same stock. `/account/orders` and `/account/orders/:id` (Comms' `checkout` link): the payment while open; each seller's part with its steps, shipment, goods and money held, refunds with their expected dates, invoices (the freight one as "Delivery invoice") and proof, and only the actions its state allows: cancel before dispatch, "Everything arrived", a doorstep claim, a return with reason, lines, photos and refund or replacement, withdraw before pickup; "Buy these again" merges the lines back at today's offers. `/account/addresses`: add, suggest first, remove. "Orders" joins the account's nav.
- **Where the rules live.** `lib/storefront/cart.ts` (the cookie, its limits, the merge, SF11), `lib/storefront/cart-view.ts` (grouping, problems in words, when checkout and paying can start, a guest line's price), `lib/account/orders.ts` (states and refunds in words, what each part offers at the window's edges, the contact and return forms, reorder), all unit-tested; `guest-move.ts` merges the cart at sign-in beside the board. Components: `storefront/add-to-cart.tsx`, `storefront/cart-groups.tsx`, `account/shop-order-view.tsx`, `account/address-fields.tsx`; R1-11's `LinesTable` is shared and `BookingRail` takes its steps.
- **Outside `web`**, each additive: `POST /v1/cart/merge` takes an Idempotency-Key, the merge running in that key's transaction (a replay adds nothing twice); cart lines carry `productSlug` (Catalogue's variant facts gained it) for the link and picture.
- **Playwright** (`e2e/checkout.spec.ts`, on the stack after the smoke run): a guest fills a two-seller cart, signs in at checkout, adds the site, pays once, both parts are accepted (Ops for the sellers) and delivered through the mock carrier's signed webhooks, one box is returned with a photo and its refund shows with its date, the other is confirmed, and the lines go back in the cart; a second test cancels a part before dispatch. Both pass, with axe and no sideways scroll at every step.
- **Lighthouse** (12.8.2, mobile defaults, a production build, `--disable-gpu`, median of five, 2026-10-17): `/products` 2.15 s, `/categories/tiles` 2.15 s, `/search?q=statuario` 2.25 s, `/cart` 2.24 s; accessibility 100 and CLS 0 on all five pages measured. The product page measured 2.71 s: its title paints at the first paint (0.47 s observed), and the simulation charges what the page fetched before then, including the fonts. On this Windows machine they start only after the stylesheets, because Next 15.5 never preloads `next/font` files on Windows: its font-manifest plugin matches `/next-font-loader/` with forward slashes, so `.next/server/next-font-manifest.json` stays empty. A Linux build preloads them. The buy box's price is now Plex Sans (numbers are sans, ui-direction.md §3), so pages with a price no longer fetch the serif's `latin-ext` file for the rupee sign.
- **Owner, once:** measure the product page with Lighthouse on the Linux build (staging); the refund and cancellation policy (`lib/policies/refunds.tsx`) needs the shop's terms (cancel before dispatch, 7-day returns with photos, freight refunded only when nothing is kept, refunds within 7 working days) after the legal review (E-Commerce Rules r.4(2)); the privacy notice's cookie list needs `web_place`, `web_board` and `web_cart`; seller reviews of shop orders (reviews.md) are not reachable yet. Not built: a return's price before asking, the shipment's event history, a status filter on `GET /v1/checkouts`.

## 10. Slices

| Slice | Scope |
|---|---|
| A | This design; the `boards` module; Catalogue's public variant `id`; contracts |
| B | The shop's front, category and search pages from Search, the product page with the buy box and the promise, structured data, sitemap entries |
| C | Calculators, compare, the spec sheet |
| D | Moodboards: the guest board, the account's boards, the move at sign-in |
| E | Analytics with consent; Playwright specs |
| F (after R1-13) | Cart, checkout, order tracking; the account's addresses, orders and reorder; the Playwright checkout e2e (built, §10b) |
