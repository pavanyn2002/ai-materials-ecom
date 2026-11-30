# In-stock alternatives — design

| | |
|---|---|
| **Status** | v1.1, 2026-10-19 (review: the reference only from an offer there; stale spec keys ignored) |
| **Plan task** | R2-07 |
| **Inputs** | `catalogue.md` §2 (categories, attribute definitions, variants); `offers.md` and `storefront-gaps.md` (the buy box: candidates by city and PIN code, landed price, delivery days, G2); `storefront.md` (product page, cart) |
| **Deployable** | `services/core-api` (Catalogue: a category's interchangeable attributes and each variant's spec group; Commerce: the alternatives read), `apps/ops` (the category editor), `apps/web` (product page and cart) |

---

## 1. Purpose and boundary

When the product a customer wants cannot be bought for their site — out of stock at that quantity, not sold there, or arriving too late — the product page and the cart offer **in-stock alternatives**: other products that are interchangeable with it, offered now within a tenth of its price, deliverable to the same place, the soonest first. In the cart a line can be **swapped** for one, keeping its quantity.

Interchangeable is defined by Ops per category: the attributes that must match (for tiles, size, finish and grade; for plywood, thickness and grade). Products in the same category whose values for those attributes are equal form a **spec group**.

It does not suggest across categories, rank by taste (R2-14), or substitute anything without the customer choosing it.

| # | Invariant |
|---|---|
| A1 | An alternative is in the same category and spec group, active and findable, and not the product itself |
| A2 | An alternative is offered now: in stock at the quantity, deliverable to the city (and PIN code when known), priced within ±10% of the reference price |
| A3 | A category without interchangeable attributes has no spec groups, so offers no alternatives |
| A4 | Swapping replaces the cart line with the alternative at the same quantity and re-prices the cart; nothing else in the cart changes |

## 2. Data model

- `catalogue_categories.spec_keys` (text[], default empty): the attribute keys, from the category's own or inherited definitions, that make two products interchangeable.
- `catalogue_variants.spec_group` (text, nullable, indexed): the category and the values of its spec keys (product and variant level) as one canonical key; null when the category has no spec keys or a value is missing. Recomputed whenever a product, a variant or the category's spec keys change.

## 3. Flows

**Spec keys.** Ops edit a category's interchangeable attributes (`PATCH /admin/catalogue/categories/{id}` gains `specKeys`, each an attribute the category has). Saving recomputes the spec group of every variant in the category (and below it, for inherited definitions), in batches in the same request (categories hold hundreds of products, not millions).

**Alternatives.** `GET /v1/commerce/variants/{variantId}/alternatives?city=&pincode=&quantity=` (public, 60 a minute per address: each answer weighs up to a dozen buy boxes). The reference is the variant's own winning offer at that place and quantity, else the cheapest offer it has there that only the quantity or stock hold back (not one in another city, at a closed location, from an ineligible seller, or of an unavailable variant); with no offer there is nothing to compare, so no alternatives. Candidates are the other active variants of the spec group in live categories (12 read, from at most 50); for each, the buy box's winner at the place and quantity, judged one at a time (each may ask Logistics for freight); kept when it has a GST rate, is sold in the reference's unit and its per-unit price before GST and freight is within ±10% of the reference's. Answers up to 6, the soonest delivery first, then the cheaper, each with the product's title, image, slug, price and delivery days.

**Swap.** The cart's existing replace: the line's variant is removed and the alternative added at the line's quantity, with the alternative's winning offer; the cart re-prices as on any change.

## 4. Failure modes

| Case | Behaviour |
|---|---|
| The item has no offer at the place | No alternatives (A2 needs a price to compare) |
| An alternative is sold in another unit (bag against box) | Left out: the prices do not compare |
| An alternative sells out between showing and swapping | The cart line shows it unavailable, as any line |
| A category's spec keys name an attribute it no longer has | Refused at save; an attribute removed later leaves the key ignored (its group is recomputed without it) |

## 5. Tests

Catalogue: spec groups from product and variant attributes, null when a value is missing, recomputed on product, variant and category changes. Commerce: only same-group, in-stock, deliverable offers within ±10% are answered, the soonest first, at most 6; the reference price order (winner, then the cheapest offer held back only by quantity or stock; none otherwise). Web: the product page and cart show alternatives when the item cannot be bought, and a swap keeps the quantity (unit). Playwright: an out-of-stock tile shows an in-stock alternative and the cart swaps to it.

## 6. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | The price band | ±10% of the reference's per-unit price before GST and freight (one category's products share their GST rate, so the band is the same with GST) |
| Q2 | "Too late" | The product page shows alternatives also when the item's delivery is more than 7 days and an alternative arrives sooner |
