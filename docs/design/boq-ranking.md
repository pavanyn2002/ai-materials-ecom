# Whole-BOQ supplier ranking without an RFQ — design (TD-29)

| | |
|---|---|
| **Status** | v1.0, 2026-11-25: built on `feat/TD-29-boq-ranking` (off `feat/TD-28-price-levels`) against the defaults in §7 and §10; no migration (0210 released); light checks only, waits for the lane's batch gate |
| **Plan task** | TD-29 (`PRODUCT_PLAN.md` Phase FN) |
| **Inputs** | The need to rank every supplier for every BOQ line by stock, quantity, distance and price; `boq.md` (rows, matches, B4 quantities, B5/B8 the cart and its lineage, B11 who owns a BOQ); `rfqs.md` and `quote-comparison.md` (the RFQ path, unchanged); `offers.md` (offers, the buy box O4/O5, exclusion reasons, G4 freight); `price-levels.md` (TD-28: the one price per line); `need-by.md` (TD-23: a business row's need-by date); `logistics.md` (quotes, transit days, working days); `marketplace-orders.md` (the cart, M1 line problems) |
| **Deployable** | `services/core-api` module `commerce` (the ranking, its rules and routes; the BOQ cart takes a chosen offer per line); `packages/contracts`; `apps/web` (the BOQ's "Compare suppliers" page, en/hi/kn) |

---

## 1. Purpose and boundary

A contractor with a bill of quantities wants to know, for every line, who can supply it to the
site and at what landed cost, without sending an RFQ and waiting for bids. The product carted the
buy box's winner per row, or asked for bids (TD-03). This ranks **every live seller for every
line** of the BOQ on the offers on sale now: the price the buyer would pay (the TD-28 price level
or trade price for the line's quantity and this buyer), freight to the site, stock, delivery
against the line's need-by date, and the seller's rating, weighted by settings. The buyer picks a
seller per line, or one seller for every line it can supply, and the choice goes to the cart,
which groups it by seller as always and prices it again for real.

It does **not**: replace RFQs (a line needing a negotiated price still goes to TD-03); hold stock
or prices (the cart and checkout decide, M1); quote freight to the paisa (the ranking's freight is
an estimate the cart replaces, R4); keep the ranking (it is read fresh each time, so there is no
table and no migration); rank substitutes (TD-20's substitutions stay on the row).

## 2. Invariants

| # | Invariant |
|---|---|
| R1 | **The lines.** A line is one matched variant of the BOQ, with every open row that buys it (rows of one variant share one cart line, B8) and their quantities summed (B4's cart quantity). Rows not matched, held back (B5's codes) or already ordered are listed with that state and not ranked; rows the buyer left out are not listed. At most `commerce.boq_ranking.max_lines` lines (422 `RANKING_TOO_LARGE`) |
| R2 | **The candidates.** For each line, the seller offers on sale for its variant, the cheapest `commerce.boq_ranking.offers_per_line` by list price, read in **one query** for the whole BOQ (a window per variant). Each is priced and checked by the cart's own line resolution (M1): the same problems a cart would show exclude it, with their codes (`out_of_stock`, `below_minimum`, `above_maximum`, `seller_ineligible`, `location_closed`, `brand_restricted`, `tax_rate_missing`, `not_serviceable`, …), plus `not_serviceable` from the carrier's transit days for a located offer, and `late` when the switch says so (R5) |
| R3 | **The price is the cart's.** A candidate's goods are priced as the cart would price that line now for this buyer and quantity: the offer's price less the larger of the seller's price level and the buyer's trade price (price-levels.md L4), with GST and any levies. Its basis is shown |
| R4 | **Freight, estimated per supplier location.** Each located supplier location that could serve any line is quoted **once**, for every line it could serve, to the site's PIN code (one carrier call per location, at most `commerce.boq_ranking.freight_quotes`, in parallel, within a deadline). Its freight with GST is shared over those lines by goods value, the shares adding up exactly. A seller's own delivery (a city-wide offer) carries none. A location not quoted (past the cap, failed, or no carrier) gets, per line, the highest share quoted for that line, marked `estimated`; with nothing quoted at all, freight is 0 and marked. The cart quotes the real freight for what is chosen |
| R5 | **Delivery against need-by.** A candidate's promise is today plus its lead days and transit days, in working days (Logistics' week and holidays). A line's need-by date is the earliest of its rows' (a business BOQ's TD-23 schedule; a person's BOQ has none). A promise after it is `late`: it scores no delivery points, and with `commerce.boq_ranking.exclude_late` on it is excluded |
| R6 | **The score, stated.** Each eligible candidate scores 0–10,000 as the weighted mean of four parts, each 0–10,000: **cost** (the line's lowest landed cost ÷ this landed cost), **delivery** (on time 10,000 and late 0 against a need-by; without one, the fastest promise's days + 1 ÷ this one's days + 1), **rating** (the buy box's rating in tenths, the neutral rating below its minimum reviews, ÷ 50) and **stock** (10,000 for a tracked count that is fresh, 5,000 for an untracked or stale one). The weights are settings; they need not sum to anything. Order: score, then landed cost, then promise, then offer id. The first is the line's **best** |
| R7 | **Sellers across the BOQ.** For each seller with an eligible candidate: the lines it can supply (its best candidate per line), their landed total, and whether it covers every ranked line, for "one seller for all" |
| R8 | **The choice goes to the cart.** The buyer sends one offer per line, or one seller. Each chosen line is set in the buyer's cart at the line's quantity **from that offer** through the BOQ's own cart path (B5, B8: its rows remembered, its batches, its refusals reported); one seller's lines are its best candidate per line, and the lines it cannot supply are reported (`not_from_seller`), not carted. The cart then groups the lines by seller and origin and prices them for real (freight, promise, problems) |
| R9 | **Who may.** A BOQ's ranking is read by whoever may read the BOQ (B11) and sent to the cart by whoever may prepare it, as the BOQ's own cart route; anyone else is told it does not exist (404). The site is one of the buyer's own addresses, or an open site of the business the BOQ is for (422 `SITE_REQUIRED`, `CONTEXT_INVALID`) |
| R10 | **Bounded.** A ranking makes a fixed number of database reads whatever the BOQ's size (the BOQ, the progress, the candidates, the variants, the sellers, the B2B terms, the price ladders, the spend, the need-by dates; ratings and GST rates once per seller and per HSN), one transit-days call, and at most the cap of freight quotes |

## 3. Data

None new. Read: `commerce_boq_imports` (rows), `commerce_cart_sources` (progress), offers and
locations, `commerce_need_dates`, TD-28's ladders and spend, Network, Pricing and Logistics as the
cart reads them. The BOQ's cart path (`boq-cart.ts`) gains an optional offer per variant.

## 4. Routes

| Route | Auth | |
|---|---|---|
| `GET /v1/boqs/:id/ranking?addressId=\|contextId=` | signed-in user; the BOQ's read rule (B11) | The lines with their ranked and excluded candidates, the sellers across the BOQ, the weights in force. 404 for a BOQ not the caller's; 409 `RANKING_OFF`; 422 `SITE_REQUIRED`, `RANKING_TOO_LARGE` |
| `POST /v1/boqs/:id/ranking/cart` | signed-in user; the BOQ's prepare rule | `{ addressId \| contextId, lines: [{ variantId, offerId }] }` or `{ …, sellerOrgId }`: answered as `POST /v1/boqs/:id/cart` (added, skipped with codes, remaining, cart limit). 422 `CHOICE_INVALID` for a line not in the BOQ or named twice |

Both are limited per person (`commerce.boq_ranking.per_hour`). The site's city and PIN code are
the cart's place.

## 5. Events

None: a ranking is a read; the cart's writes audit as `commerce.boq.carted`, as today.

## 6. Screens

**Storefront, `/account/boqs/<id>/suppliers`** (en, hi, kn; linked from the BOQ): the site to
rank for (the buyer's addresses); a table of sellers across the BOQ with "Buy every line it can
supply from it"; then per line its quantity and need-by, its ranked sellers (price and its basis,
freight share and whether estimated, landed cost, promise and on time or late, stock, rating,
score) with the best chosen, a choice per line, and a fold naming each seller left out and why;
"Add my choices to the cart" sends them. The cart then shows them by seller.

## 7. Settings (`Trade › BOQ supplier ranking`, Commerce's)

| Key | Default | |
|---|---|---|
| `commerce.boq_ranking.enabled` | on | Off: 409 `RANKING_OFF` |
| `commerce.boq_ranking.weight_cost_bps` | 6000 | R6 |
| `commerce.boq_ranking.weight_delivery_bps` | 2000 | R6 |
| `commerce.boq_ranking.weight_rating_bps` | 1000 | R6 |
| `commerce.boq_ranking.weight_stock_bps` | 1000 | R6 |
| `commerce.boq_ranking.offers_per_line` | 8 (1–20) | R2 |
| `commerce.boq_ranking.freight_quotes` | 30 (0–100) | R4 |
| `commerce.boq_ranking.max_lines` | 500 (1–1000) | R1 |
| `commerce.boq_ranking.exclude_late` | off | R5 |
| `commerce.boq_ranking.per_hour` | 60 (1–1000) | Rankings and sends per person per hour |

## 8. Tests

- Pure (`boq-ranking-rules.test.ts`): the score's parts and order (property: the best has the
  highest score, every score within 0–10,000, the order total and stable); freight shares by value
  add up exactly (property); the sellers across the BOQ; weights of zero.
- Postgres (`boq-ranking.test.ts`): two sellers for a BOQ's lines ranked with price, freight,
  promise and rating; a price level changes the order; an out-of-stock or below-minimum seller left
  out with its reason; a need-by date makes a slow seller late, and excluded with the switch; rows
  unmatched or held back listed with their state; per-line choices and one seller for all go to
  the cart from those offers, with lines a seller cannot supply reported; another person's BOQ is
  404; the switch.
- Storefront (`boq-ranking.test.ts`): the choices read from the form; the words for reasons,
  states and the promise.

## 9. Left, and for the owner

- Freight is an estimate per location for every line it could serve; mixing sellers changes each
  consignment, and the cart's real quote is what is paid. A full optimiser (the cheapest split of
  the BOQ across sellers including freight) is not built.
- Candidates are the cheapest few by list price; a seller with a deep price level beyond them is
  not seen (raise `offers_per_line`).
- Ratings are read once per seller in the BOQ (the reviews port has no batch read).
- No Pro or Ops screen; no e2e test of the page.

## 10. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| Q1 | A line: per row or per variant | **Per variant**: rows of one variant share one cart line (B8), so they can only come from one seller |
| Q2 | Freight per line | **One quote per supplier location for all the lines it could serve, shared by value**: bounded carrier calls, and freight behaves per consignment, not per line |
| Q3 | Weights | **Cost 60%, delivery 20%, rating 10%, stock 10%**, settings for the owner to tune |
| Q4 | Late sellers | **Ranked, scored nothing for delivery, marked late**; a switch excludes them |
| Q5 | One seller for all | **Its best offer per line it can supply; the rest reported**, left for the buyer to choose |
| Q6 | Whose price | **The cart's buyer's** (the business bought for, else the person), so the ranking's price is the cart's |
| Q7 | Keep rankings | **No**: read fresh, so stock and prices are current; nothing to migrate (0210 released) |
| Q8 | Candidates per line | **The 8 cheapest by list price**, a setting |
