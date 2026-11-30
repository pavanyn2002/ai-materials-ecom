# Supplier price levels — design (TD-28)

| | |
|---|---|
| **Status** | v1.0, 2026-11-25: built on `feat/TD-28-price-levels` against the defaults in §7 and §10 (migration core-api `0209_price_levels`); light checks only, waits for the lane's batch gate |
| **Plan task** | TD-28 (`PRODUCT_PLAN.md` Phase FN) |
| **Inputs** | The need for a price per variant by quantity and by the buyer's purchase total with the seller; `pricing.md` (the goods line, `tierDiscountBps`, Q1 seller-funded); `trade-accounts.md` (T1–T5: the trade tier); `trade-extras.md` E5 (tiers by volume); `supply-chain.md` S6 (a distributor's B2B list per dealer tier); `rate-agreements.md` (TD-27: agreed prices and call-offs); `rfqs.md` R5 (an accepted bid's price); `offers.md` (offers, MRP O10); `seller-promotions.md` S3, S4 (the seller's own discounts, taken off after the trade price); `promotions.md` §4 ({Brand}'s, after them) |
| **Deployable** | `services/core-api` module `commerce` (ladders, their reader, line pricing, the cart's and the orders' explanation); `packages/contracts`; `apps/seller` (Seller Hub's Price levels page, English); `apps/web` (the cart's and the checkout's level and next level, en/hi/kn) |

---

## 1. Purpose and boundary

A dealer gives a better price for more: "5% off from 100 bags", "3% off for a buyer who bought
₹2 lakh from us in the last 90 days". The product had
prices set by others (Ops' trade tiers, a brand's distributor's B2B list per dealer tier) and prices
agreed with one business (TD-27), but no way for a retailer to offer a ladder of its own to every
buyer. A **price ladder** is that: a seller's slabs for one of its products, or for a whole brand it
sells, each slab a discount once the line's quantity and the buyer's recent spend with the seller
reach the slab's thresholds.

The cart and the checkout show, per line, **the one price** that applies and why ("Bulk 100+:
5% off, the seller's price level", or "Trade price, 15% off"), and **what the next slab would
save** ("Buy 20 more for Bulk 100+: save ₹1,180"). The checkout freezes the discount and its
explanation into the order line, so the seller's invoice, refunds and release follow the line as
they already follow a trade tier.

It does **not**:
- replace the trade tier, the B2B list, an agreed rate or an accepted bid: it sits beside them in
  one explicit order (L4);
- stack with the trade tier: the larger discount wins, never both;
- count spend on the platform or on a brand across sellers: spend is the buyer's with this seller only (§10 Q2);
- set a net price per unit: a slab is a percentage off the offer's price (§10 Q1);
- change a placed order: its price was frozen at checkout (L6);
- give Ops a screen of sellers' ladders (they are the seller's own terms; §9).

## 2. Invariants

| # | Invariant |
|---|---|
| L1 | **A ladder is one seller's, for one target.** The target is a catalogue product (all its variants, from every location of the seller) or a brand (every product of that brand the seller sells, matched on the catalogue's brand name without case or surrounding spaces). A seller has at most one ladder per target, and sets ladders only for products and brands it has an offer of. A ladder has 1 to `commerce.price_levels.slabs_per_ladder` slabs; a seller at most `commerce.price_levels.ladders_per_seller` ladders |
| L2 | **A slab applies** to a goods line when the line's quantity is at least its `minQuantity` **and** the buyer's spend with the seller (L5) is at least its `minSpendPaise`. The line's **level** is the applying slab with the largest discount (ties: the lower quantity, then the lower spend, then the name). No slab applying means no level |
| L3 | **The product's ladder beats the brand's.** A product with its own ladder is priced by it alone, even where the brand's ladder would give more: a seller sets a product's ladder to carve it out of its brand's |
| L4 | **One price per line, in this order.** (1) A line at an agreed price (an accepted bid, rfqs.md R5; a call-off, rate-agreements.md A5) is at that price: no level, no tier. (2) A sample is at its sample price. (3) Otherwise the line's discount off the offer's price is the **larger** of the seller's level and the buyer's trade price (a distributor's B2B list for an authorised dealer, supply-chain.md S6, else the trade tier, trade-accounts.md T4); on a tie the trade price stands, so nothing priced before changes. (4) The seller's own promotions then come off the discounted value (seller-promotions.md S3, S4), then {Brand}'s promotions, then no-cost EMI, as before |
| L5 | **The buyer's spend with the seller** is the taxable value (before GST, after every discount) of the seller's marketplace orders, samples aside, bought for the same buyer: the business the cart is bought for (its checkouts), else the customer's own personal purchases; counted for checkouts paid within the last `commerce.price_levels.spend_days` days, leaving out orders cancelled or refunded in full. It is read when the cart is priced, once for all the cart's sellers |
| L6 | **Frozen at checkout.** The order line keeps the discount (`tierDiscountBps`, as before) and its explanation (`priceBasis`: the kind, the slab's name, the discount, the ladder). A ladder changed or deleted later changes no placed order, invoice, credit note or refund. The checkout prices the cart again and refuses a payable amount that moved (the existing `expectedPayPaise` check), so the buyer never pays a level they were not shown |
| L7 | **The next level** shown on a line is the slab with the smallest `minQuantity` above the line's quantity whose spend is met and whose discount beats the line's discount now (L4 step 3), when that quantity is within the offer's maximum and the cart line's limit. It says how many more, the slab's name and discount, and the **saving**: the line's total with GST at that quantity priced at the line's discount now, less the same at the slab's. Never shown for agreed prices or samples |
| L8 | **Private to the seller.** A seller reads and changes only its own ladders (organisation-scoped routes; another seller's ladder is 404). A buyer learns only the level applied to its own line and the next one by quantity it can reach; slabs it cannot reach by spend are never shown to it |
| L9 | **A switch.** With `commerce.price_levels.enabled` off, no level prices any line and no ladder is set or deleted (409 `PRICE_LEVELS_OFF`); ladders are kept and readable. Changes apply to carts at once |
| L10 | **Never above MRP.** A level only lowers the offer's price, which offers.md O10 already holds under the MRP |

## 3. Data (`core_api`, migration `0209_price_levels`)

**`commerce_price_ladders`** (`plv_…`):

| Column | Notes |
|---|---|
| `id` | `plv_…` |
| `seller_org_id` | the seller |
| `scope` | `product` or `brand` (CHECK) |
| `target` | the product's id (`prd_…`) or the brand's key (lower case, single spaces); unique with the seller and scope |
| `brand_name` | the brand as the catalogue names it, for a brand ladder; null for a product's (CHECK) |
| `slabs` | jsonb, 1 to 20: `{ name (1–40), minQuantity (1–1,000,000), minSpendPaise (string, 0 to ₹100 crore), discountBps (1 to the setting's cap) }`; no two slabs with the same thresholds |
| `version` | starts at 1; a save names the version it read (409 `PRICE_LEVEL_CHANGED`) |
| `created_by`, `created_at`, `updated_by`, `updated_at` | |

The order line (`materials_orders.lines`, jsonb) gains `priceBasis` when the line was discounted:
`{ kind: 'price_level' | 'trade_tier' | 'b2b_list', name, discountBps, ladderId? }`. No other table
changes; the line's money is unchanged in shape.

## 4. Routes

| Route | Auth (active organisation) | |
|---|---|---|
| `GET /v1/orgs/:orgId/price-levels` | `org:orders:read`, org-scoped | The seller's ladders (each product's page and title), the products and brands it may set them for (from its offers), the settings in force (switch, spend window, limits) |
| `PUT /v1/orgs/:orgId/price-levels` | `org:offers:manage`, org-scoped | Sets one ladder whole: `{ scope, productId \| brand, slabs, version }` (`version` 0 for a new one). 422 `PRICE_LEVEL_INVALID` with `problems`, `PRODUCT_NOT_OFFERED`, `BRAND_NOT_OFFERED`; 409 `PRICE_LEVEL_CHANGED`, `PRICE_LEVELS_LIMIT`, `PRICE_LEVELS_OFF` |
| `DELETE /v1/orgs/:orgId/price-levels/:ladderId?version=` | `org:offers:manage`, org-scoped | 404 for another's; 409 `PRICE_LEVEL_CHANGED`, `PRICE_LEVELS_OFF` |

Changed answers (no new route): every cart answer (`GET /v1/cart` and the cart routes that return
it) gives each line `priceBasis` (`kind`: `list`, `trade_tier`, `b2b_list`, `price_level`, `agreed`
or `sample`; the slab's `name`; `discountBps`; for a spend slab, the spend counted and its window)
and `nextLevel` (`moreQuantity`, `quantity`, `name`, `discountBps`, `savingPaise`) or null. A seller
order's lines (the buyer's checkout and order, the seller's order) give `priceBasis` when one was
frozen. Reads are limited to 120 a minute per person and writes to 30.

## 5. Events and audit

No event: a ladder is read when a cart is priced. Each save and delete writes
`commerce.price_ladder.set` / `.deleted` in its transaction (ids, the scope, the slab count; not the
discounts).

## 6. Screens

- **Seller Hub, Price levels** (`/price-levels`, Selling): what a level does and its order against
  trade prices; the ladders as a table (target, each slab as "name: from N units, from ₹spend,
  X% off"); a form per ladder and one for a new ladder (a product by its page, or a brand from
  the seller's own), slabs one per line as `name, min quantity, min spend ₹, percent`; delete.
  Members read; owners and managers of offers save.
- **Storefront cart and checkout** (en, hi, kn): under a line's unit price, its price basis
  ("Bulk 100+, the seller's price level: 5% off"; "Trade price, 15% off") and, when there is one,
  the next level ("Buy 20 more for Bulk 100+ (5% off): save ₹1,180").
- **Orders**: the frozen basis travels with the line in the API for the buyer's and the seller's
  order views and the invoice amounts; no new screen.

## 7. Settings (`Trade › Price levels`, Commerce's, in force once saved)

| Key | Default | |
|---|---|---|
| `commerce.price_levels.enabled` | on | L9 |
| `commerce.price_levels.spend_days` | 90 (7–730) | L5's window |
| `commerce.price_levels.slabs_per_ladder` | 10 (1–20) | L1 |
| `commerce.price_levels.ladders_per_seller` | 1000 (1–5000) | L1 |
| `commerce.price_levels.max_discount_bps` | 5000 (100–9000) | A slab's largest discount |

## 8. Tests

- Pure (`price-level-rules.test.ts`): validation (names, thresholds, duplicates, the cap, the
  count); the slab chosen (property: it applies, and no applying slab gives more); product before
  brand; one price (property: the line's discount is the larger, never the sum; ties keep the trade
  price); the next level (property: it is above the quantity, its spend met, it beats the discount
  now, within the maximum; the saving with GST is positive and exact).
- Postgres (`price-levels.test.ts`): a seller's ladders set, read, versioned and deleted; members
  read, only managers write, another seller's is 404 and another organisation's route 403; a
  product or brand not offered is refused; the cart's level and next level; a spend slab after a
  paid order; product beats brand; a trade tier larger than the level wins; the checkout freezes
  `priceBasis` and the invoice value; a changed ladder leaves the order as it was; the switch.
- Seller Hub (`price-levels.test.ts`): the slab lines read from the form and back.
- Storefront (`price-levels.test.ts`): the basis and the next level in words, in three languages.

## 9. Left, and for the owner

- Ops have no view of sellers' ladders; a dispute about a level reads the frozen `priceBasis`.
- The product page and the buy box show the list or trade price, not the ladder: a buyer meets a
  level in the cart. Showing a seller's quantity slabs on the product page is a later step.
- A per-brand spend figure ("discount insights") is not built: spend is per seller.
- Levels per location or per city: a ladder covers the seller's every location.

## 10. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| Q1 | A slab as a net price or a percentage | **A percentage off the offer's price**, as B2B lists (supply-chain.md Q5) and trade tiers are: the frozen line, refunds, credit notes and the release need no change, a brand-wide ladder needs no price per product, and a later price change carries through |
| Q2 | Whose spend counts | **The buyer's with this seller only**, before GST, paid in the window, not cancelled or refunded in full. Platform-wide and brand-wide spend would show a seller what its buyers buy from others |
| Q3 | Quantity and spend in one slab: both or either | **Both** (AND); "either" is two slabs |
| Q4 | The level against the trade tier or B2B list | **The larger, never both**: both are seller-funded (pricing.md Q1), and stacking would give away more than either term meant. Ties keep the trade price so existing prices never move |
| Q5 | Product ladder against brand ladder | **Product beats brand**, as a B2B list's product discount beats its brand-wide one (supply-chain.md S6) |
| Q6 | Agreed prices | **Untouched**: a bid or call-off price is already negotiated (as seller promotions treat bids) |
| Q7 | "Save ₹X" | **The line's total with GST at the next quantity, at today's discount less at the slab's**: the money the buyer keeps by reaching it, before promotions |
| Q8 | Who sets ladders | `org:offers:manage` (owners and those who manage offers), as offers and B2B lists; members read |
| Q9 | Spend window | **90 days**, as the trade volume tiers (trade-extras.md E5), one window for every seller so the buyer's figure means one thing |
| Q10 | Largest discount | **50%** by default, Ops may raise it to 90% (B2B lists' ceiling) |
| Q11 | Brand matching | **The catalogue's brand name**, ignoring case and spaces: products carry a brand name, not a brand id; Network's verified brands (`brn_`) cover only manufacturers who claimed one |
