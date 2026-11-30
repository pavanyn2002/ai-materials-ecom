# Storefront gaps from R1 — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18 |
| **Plan task** | R2-04 |
| **Inputs** | `search.md` (§1 deferral, §2 reserved fields, S1–S5), `storefront.md` (Q7 sort, Q11 ranges), `offers.md` (O5 and Q5 on landed price), `project-home.md` (the request's photos shortcut), R1-06, R1-09, R1-12, R1-13, R1-16, R1-21 |
| **Deployable** | `services/core-api` (Commerce: offer facts, `commerce.offer.changed.v1`, the buy box's landed price), `services/search` (offer fields, filters, sorts), `apps/web` (sort, filters, prices on cards, the request's photos), `apps/ops` (the request's photos at inspection) |

---

## 1. Purpose and boundary

Three things R1 deferred until offers, logistics and the uploader existed, now that they do:

1. **Offers in search.** A product's listing carries its price, whether it is in stock and how soon it ships, from its buy box; the storefront filters and sorts by them; a product nobody offers is not listed.
2. **Landed price in the buy box.** With the customer's PIN code, offers whose freight differs are compared by price plus freight per unit, not price alone (`offers.md` Q5).
3. **Site photos on a project request.** The customer attaches photos when asking for a project (the API already takes them); Ops see them at the inspection.

It does **not** index per-PIN-code delivery dates (they depend on the address and are shown on the product page and in the cart), or prices per trade tier (the listing shows the public price; the cart prices the buyer).

| # | Invariant |
|---|---|
| G1 | A listed product's `price` is its cheapest variant's buy-box winner's unit price (with GST, as the card shows it) for the launch city; `inStock` and `dispatchDays` are that winner's |
| G2 | A product with no offer on sale is not listed (S1 still applies); its page still opens by its link |
| G3 | Offer facts reach the index within a minute of a price, status, lead-time or availability change, and an older fact never replaces a newer one (`offersAt`) |
| G4 | With a PIN code, the buy box ranks by landed unit price (price + freight for the asked quantity, per unit, both excluding GST); without one, by price as before (O5) |
| G5 | A request's photos are the customer's own `site_photo` uploads (core-api already refuses others, `PHOTO_NOT_YOURS`) |

## 2. Data model

**Search index** (a new index version, filled by a rebuild): `price` (long, paise), `inStock` (boolean), `dispatchDays` (integer: the winner's lead days), `offered` (boolean), `offersAt` (date). The reserved `deliveryBy` is dropped (G-boundary: delivery dates are per address).

**Commerce:** no new table. Offer facts are computed on read from `commerce_price_items`, stock and the buy box.

## 3. Flows

**Facts (Commerce).** `GET /internal/commerce/offer-facts?productIds=` (service, `catalogue:export`) answers per product: `offered`, `price` (or null), `inStock`, `dispatchDays` (or null), `at` (now). Computed with the buy box for the launch city, cheapest winner across the product's variants (G1).

**Event.** `commerce.offer.changed.v1 { productId }` is published in the transaction of: an offer created, edited (price, MRP, lead days, quantities), put on or off sale, withdrawn, taken down or restored by Ops; its location closed or reopened; and a stock change that makes an offer able or unable to sell its minimum quantity. Product ids are read on the transaction's own connection. Routed `commerce.offer.` → the search queue. `offered` means some offer could sell (only stock or quantity stand in its way); a variant with no GST rate is not priced.

**Indexing (Search).** Every write is a scripted update applied in one step (a scripted update raises OpenSearch's internal `_version`, so S2 now compares a stored `version` field instead): a catalogue document replaces the stored one unless that holds a newer version, and keeps the stored offer fields; the product's facts are then read and written with a script that applies them only when its `offersAt` is newer (G3). Reading facts after the document is written closes the race with an offer event that found no document. On `commerce.offer.changed.v1`, Search reads the facts and updates only the offer fields; a product not in the index is skipped (it is not findable). A removal leaves a tombstone with its version, never listed. A rebuild writes each page, then its facts (`search.md` §11).

**Query.** `GET /v1/search/products` gains `minPrice`, `maxPrice` (paise), `inStock=true`, `dispatchWithin` (days: 1, 3, 7) and `sort` (`relevance`, `newest`, `price_asc`, `price_desc`, `dispatch`); every query filters `offered: true` (G2). Results carry `price`, `inStock` and `dispatchDays`; facets gain price bands (a range aggregation in fixed bands) and an in-stock count. Unknown values are ignored and named (S4).

**Landed price (Commerce).** When the buy box is asked with a PIN code, the offers that can serve get a freight figure for the asked quantity, cheapest first, five at a time in parallel within 2.5 seconds, until no unquoted offer's price could beat the best landed price so far (at most 15 quotes): Logistics' quote for platform delivery, zero for a seller's own delivery (its price includes delivery, as at checkout); ranking uses `price + freight ÷ quantity` (G4). An offer left unquoted, or whose quote failed for any reason (the carrier down, no parcel size), ranks with the highest freight seen, so a skipped quote is never an advantage; when no quote came back at all, every offer ranks by price. `landedPricePaise` and `freightPaise` are returned only for quoted offers; the storefront's delivered figure adds the price's GST, not the freight's.

**Request photos.** The storefront's new-project form gets the existing photo picker (up to 20 site photos, `site_photo`), sending their ids with the request. Ops' field inspection shows the request's photos above the checklist (read-only), and the project home already shows them to the customer and the vendor.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /internal/commerce/offer-facts` | service, `catalogue:export` | Facts per product (§3) |
| `GET /v1/search/products` | public | New filters, sorts and result fields (§3) |
| `GET /v1/commerce/variants/{variantId}/buy-box` | public | With `pincode`: landed price and freight on each offer and the winner |

## 5. Failure modes

| Case | Behaviour |
|---|---|
| An offer event arrives before the product is indexed | Skipped; the product's own indexing reads the facts |
| Two offer events race | The newer `offersAt` wins (G3) |
| Commerce cannot answer for facts | The event is retried from the queue; a product reindex writes the document without offer fields and the next offer event fills them |
| Logistics cannot quote a freight | That offer ranks with the highest freight seen, or by price when nothing was quoted; the buy box still answers |
| A seller's eligibility or a GST rate changes | No offer event: the listing follows at the product's next offer or catalogue event, or a rebuild (Ops' search rebuild); the product page, which caches nothing, is right at once |
| Facts for a large page | Products are read one at a time, so a rebuild never crowds the connections live traffic shares |

## 6. Tests

Search: mapping, merge, partial update ordering, filters, sorts, `offered` filter, ignored values. Commerce: facts follow the buy box; the event fires on each change listed and not on others (a reservation that leaves stock above zero); landed ranking with mixed platform and seller delivery, and the fallback. Web: sort and filter controls, prices on cards, the photo picker on the request. Playwright: a category page sorted by price shows the cheapest first and hides an unoffered product; a request with photos shows them on the project home.

## 7. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Price bands | ₹0–500, 500–2,000, 2,000–10,000, 10,000–50,000, 50,000+ for every category; per-category bands later |
| Q2 | Production routing | `commerce.offer.` to the search queue needs the same route in Terraform's core-api `EVENT_ROUTES` (owner, with the deployment) |
