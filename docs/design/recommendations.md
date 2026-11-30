# Recommendations and automated collections — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-22: to be built against the defaults in §9 |
| **Plan task** | R2-14 |
| **Inputs** | R2 plan §6 row R2-14, U1 (recommendations live in Growth); PRD §5.1 ("complete the look" and frequently bought together: R1 curated, R2 automated); `growth.md` (the module and its sweep); `marketplace-operations.md` (collections, M3, placements); `catalogue.md` (attributes, facets, I11); `search.md` and `storefront-gaps.md` (search's filters, offer facts G1: `offered`, `inStock`); `marketplace-orders.md` (seller orders, delivery); `storefront.md` and `client-boards.md` (product page, cart, boards); `style-quiz.md` (collections' style and room tags) |
| **Deployable** | `services/core-api` module `growth` (pairs and runs; migration `0090_recommendations`, number assigned at build), `catalogue` (a collection's `rule`, same migration); `apps/web` (rails on the product page, cart and board; smart collections resolved through search); `apps/ops` (the rule editor, a product's pairs) |

---

## 1. Purpose and boundary

Three ways to show the next thing to buy, all plain counts and rules:

1. **Frequently bought together (FBT).** Each night, Growth counts which products were delivered together in the same checkout, keeping only pairs seen in at least 3 baskets.
2. **Complete the look.** Products from the other categories of the published collections that hold this product. If those give too few, products from other categories that share the product's `room`.
3. **Smart collections.** A collection Ops define by a search rule (category, brands, facet values, price, sort) instead of a list. Search answers it, so it stays current as products and stock change.

FBT and complete the look show on the product page; FBT on the cart; complete the look on a board. Smart collections show wherever collections do (homepage, category pages, `/collections/{slug}`).

It does **not**: train or serve a model, or call AI; personalise these rails (R2-13 orders collections); count project orders or samples; store which rail a shopper clicked.

| # | Invariant |
|---|---|
| RC1 | A recommended product is, when shown, `active`, in a live category, and `offered` and `inStock` by Commerce's buy-box facts (the facts search indexes, G1). It is never one of the products asked about, and never twice in one answer. This is checked on every read, never only by the nightly job; a replica may answer the same products and kinds from memory for up to 30 s, so a change shows within that long |
| RC2 | A basket is one marketplace checkout's seller orders that are not samples, were delivered in the window (`delivered_at` in [from, to), IST days), and are now `delivered`, `claimed` or `released`. Its items are the distinct products of those orders' lines (variant → product). A basket of more than 100 distinct products (a bulk or trade order) is not counted at all |
| RC3 | For products A ≠ B: `baskets(A)` = baskets holding A, and `together(A,B)` = baskets holding both. A pair A→B is kept only when `together ≥ 3` (the minimum support). It is ranked by `together`, then `together / baskets(B)` (the share of B's own baskets that also held A, so a specific complement beats a product in every basket), then B's id, and the best 10 per A are kept. The stored numbers are these counts exactly (`baskets` stored is `baskets(A)`); nothing is smoothed |
| RC4 | A run covers the 180 IST days ending yesterday. It runs once per IST day, after 02:00 IST, and replaces every pair in one transaction, so readers see the old set or the new one and never a mix. A replica that finds the day's run row already present does nothing |
| RC5 | A smart collection has a `rule` and no `product_ids`; a curated one has products and no rule (CHECK). A rule is search's own query (the category slug, `brand`, `f.<key>` values among that category's facets and options, `minPrice`/`maxPrice`, `sort`) plus `limit` (4–48), validated against the live tree and the limit settings when saved. Publishing checks it against the live tree only, so a rule saved under earlier limit settings stays publishable. It is always resolved with `inStock=true` |
| RC6 | M3 still holds: a smart collection shows only while published and only where it is placed. A rule that no longer fits the live tree (`rule_stale`) is left out of every public read, since search would drop the unknown category or facet and answer more, not less. If its rule finds nothing, the web leaves it out |

## 2. Data model

**`growth_fbt_runs`**: `day` (IST date, PK), `window_from`, `window_to` (dates), `baskets` (int), `pairs` (int), `started_at`, `finished_at`.

**`growth_fbt_pairs`**: `product_id`, `other_product_id` (PK both), `together` (int ≥ 3), `baskets` (int ≥ `together`), `run_day` (→ `growth_fbt_runs`). Index (`product_id`, `together` desc). Replaced whole on each run (RC4).

**`catalogue_collections`** gains `rule` (jsonb, null for a curated collection). CHECK: `rule is null or cardinality(product_ids) = 0`. Publishing a smart collection needs a valid rule instead of I11's active products.

## 3. State machines

- A run: started (row inserted for the day) → finished (`finished_at`, counts). A run that fails rolls back its transaction, row included, and the next sweep tries again.
- Collections keep catalogue's `COLLECTION` machine (draft ↔ published → archived) unchanged.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/recommendations?productIds=…&kinds=together,look` | public | Up to 20 product ids (the product page's one, the cart's lines, a board's items). Answers `together` (≤ 8) and `look` (≤ 8) as product cards, each filtered by RC1. FBT across several products is merged: a candidate's `together` counts are summed over the products asked about |
| `GET /admin/growth/fbt?productId=` | `growth:read` | The product's pairs with `together`, `baskets` and the run's window: the numbers behind the rail |
| `POST/PUT /admin/catalogue/collections` | `catalogue:manage` | Gain `rule` (RC5); 422 `RULE_INVALID` names each bad key or value |
| `GET /v1/catalogue/collections`, `/:slug` | public | Answer `rule` (and no products) for a smart collection; the web resolves it through `GET /v1/search/products` with `inStock=true`, `size=limit` |

## 5. Rules (pure, `growth/recommend-rules.ts`)

- `pairCounts(baskets, minSupport = 3, keep = 10, maxItems = 100)`: RC3 over `{ checkoutId, productIds }[]`. Each basket is deduplicated first; a single-product basket counts towards `baskets(A)` but makes no pair; a basket of more than `maxItems` products is skipped (RC2).
- `merge(pairsByProduct, asked, basketsOf)`: sums `together` per candidate across the asked products, drops the asked ones, and ranks as RC3 against each candidate's own `baskets` (read from the candidate's stored pairs).
- `lookCandidates(product, collections, roomMatches)`: first, the other products of the published curated collections holding it, from other categories, newest collection first and then in each collection's order. If fewer than 8, add products from other categories whose product-level `room` overlaps this product's, most recently published first. A read asks for the room matches of all the asked products that fall short in one query (the union of their rooms, at most 48), and gives each product only those sharing its own room.
- `ruleCheck(rule, tree, limits)`: RC5 against the category's effective facets, search's `SORTS`, the price bounds (`minPrice < maxPrice`, paise), at most 50 values across all facets, and the limit bounds. When the limit settings conflict (fewest above most) it names that (`limit: limits_conflict`) instead of an impossible range.

A read checks a rail's candidates (at most 48) in one call to the RC1 port and keeps the first 8.

## 6. Calls to other modules

All are wired as ports in `app.ts`:

- **Commerce:** delivered baskets for a window (RC2, read from `materials_orders` and their `lines`), and `buyBox.facts(productIds)` for RC1.
- **Catalogue:** variants → products, live product cards (as collections show them), published curated collections holding given products, and products of other categories by `room`.
- **Search:** none from core-api; the web resolves smart collections and Ops preview a rule as a search.

The sweep sits in `server.ts` beside `growth.sweep()`. After a failed run it waits 30 minutes before trying again, since each try reads the whole window.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Fewer than 3 baskets hold any pair (a young marketplace) | No FBT rail; complete the look still shows |
| A paired product is archived, unoffered or out of stock | Filtered on read (RC1); the next ranked one takes its place |
| The night's run fails or the service is down at 02:00 | Yesterday's pairs stay; the next sweep runs it (RC4) |
| Commerce's facts fail during a read | The API answers 503 rather than unfiltered cards; the web leaves the rail out and the page renders without it |
| A rule's category is archived or a facet is removed | Core-api leaves the collection out of its public reads (RC6), so search never answers the wider query; Ops' list flags it `rule_stale` and it cannot be published again until the rule is fixed |
| Search is down | A smart collection is left out, as a failing collection is today |
| An order is returned after the run | It leaves the counts at the next run (RC2: status now) |

## 8. Tests

- **Pure:** `pairCounts` on hand-made baskets (a duplicate line, a single-product basket, exactly 2 vs 3 together, ties by id, the top-10 cut); `merge`; `lookCandidates` ordering; `ruleCheck` for each bad key, value, sort and price.
- **Integration (the plan's verify):** seed one test week of checkouts: delivered, returned, cancelled, sample and project orders, one checkout split across two sellers. Run the job with the window set to that week. Each stored pair's `together` and `baskets` must equal an independent SQL count over `materials_orders` for the same week. Then archive one paired product, take another's stock to 0, and unpublish a third: `GET /v1/recommendations` never answers any of them (RC1). Also: the run is once per day across two replicas; admin routes are permission-checked and audited; a smart collection cannot also hold products.
- **Apps:** web rails (product page, cart, board) render cards and hide when empty or failing; Ops' rule editor and pairs view.
- **Playwright:** Ops make a smart collection "Matt floor tiles under ₹80", publish it and place it on Tiles. The category page shows it, and a product taken out of stock drops out of it.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Minimum support and window | **3 baskets, 180 days, top 10 per product, baskets of at most 100 products**, as settings in the configuration registry (`configuration.md`, owner 2026-10-22: nothing a buyer of the platform may change is hard-coded), with these as the defaults |
| Q2 | What a basket is | **A marketplace checkout** (all its seller orders), not a customer's orders over time; project orders and samples are left out |
| Q3 | The attribute rule for complete the look | **`room` overlap only** (the attribute shared across categories; Ops can add `room` to more categories). Colour and finish matching wait for real use |
| Q4 | Smart collections' products | **Resolved by search at read time**, not stored; complete the look reads curated collections only |
| Q5 | Merchandising overrides (pin or block a pair) | **None in R2**; an unwanted product leaves through RC1 or by its offers |
| Q6 | Support counted by baskets or by distinct buyers (one buyer's repeat checkouts can reach the minimum alone) | **Baskets**, as RC3. Counting distinct buyers needs each checkout's buyer in RC2 and a second independent count in the integration test; revisit if one trade buyer's repeat orders are seen driving pairs |
