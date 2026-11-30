# Seller analytics — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18: built locally against the defaults in §9, with Seller Hub's screens; §10 lists where the build departs from draft v0.1 |
| **Plan task** | R1-31 |
| **Inputs** | PRD §5.1 (the seller's view of its catalogue and sales), §2 (KPIs); R1 plan row R1-31 (storefront events per product: impressions, views, searches that showed it, add-to-cart, orders, returns, revenue; conversion funnel; price competitiveness against similar offers; lost sales from out of stock; by area; shown in Seller Hub on the R0-10 pipeline; Ops' KPI dashboards gain marketplace conversion and fulfilment SLA); `seller-hub.md` (the shell, Q4: members see orders but not money), `offers.md` (offers, the buy box, stock), `marketplace-orders.md` (checkouts, seller orders, the 24-hour acceptance, promised dates, cancellations, claims and returns), `storefront.md` SF9 and §5 (consented events), `kpis.md` (R1-46: KPIs from analytics events, Metabase), ADR-0016 (the analytics pipeline), `compliance.md` Q4 |
| **Deployable** | additions to `services/core-api` module `commerce`; `packages/analytics`, `infra/athena` and the local KPI scripts; the storefront (`apps/web`) reports what it showed; screens in `apps/seller`; Identity gains the storefront's service client |

---

## 1. Purpose and boundary

A seller sees, in Seller Hub, how shoppers meet its products and what came of it, for a period it chooses (a week by default): how often each product it sells was listed, came up in searches and was viewed; how often its own offer was the one shown, put in a cart and ordered; what the orders came to, what was cancelled and returned; where the goods went; how its prices compare with the other sellers of the same item in the same city; and the sales it lost because it had no stock. Ops' KPI dashboards (R1-46) gain the marketplace's conversion and its fulfilment against the acceptance window and the promised dates.

It does **not**:
- track people: the storefront's counts are per product, offer and day, with no customer, cookie, address or PIN code; the consented per-customer events stay as SF9 has them;
- name or describe other sellers: a seller sees the lowest other price for its item in its city and how many others sell it, both already public on the product page, never another seller's name, stock or sales;
- copy orders into a second store: order, return and money figures are read from the orders themselves, so they always agree with the order pages and payouts;
- forecast, recommend prices or send reports by email (R2).

| # | Invariant |
|---|---|
| A1 | A seller reads only its own organisation's figures (org-scoped, `org:orders:read`); one seller's offers, orders, refusals and prices never appear in another's answer |
| A2 | Money (sales, cancellations and refunds in rupees, the value of lost sales) is for the owners (`org:money:read`), as payouts are (seller-hub.md Q4); members see counts |
| A3 | Storefront counts hold no person: per product (listed, searched, viewed, carted) and per offer (shown first, carted, viewed out of stock) per IST day. Only the storefront's server may report them, with its own service credential; crawlers are not counted |
| A4 | An order counts on the IST day its checkout was paid; its goods with GST are its sales; cancellations and refunds count against the orders they belong to, so a period's net sales is what its orders came to |
| A5 | A lost sale is counted where it happened: a product page view where the seller's offer in the visitor's city could not cover the quantity, and a checkout (or its stock hold) refused for want of the seller's stock, once per shopper, offer and day |
| A6 | The period is whole IST days, at most 92, ending today at the latest |

## 2. Data model

### core-api, migration `0054_seller_analytics`

**`commerce_product_signals_daily`**: `day` (IST date), `product_id`, `listed` (times shown on a category or collection page), `searched` (times shown in search results), `viewed` (product page views). Primary key (`day`, `product_id`). Counters only.

**`commerce_offer_signals_daily`**: `day`, `offer_id`, `seller_org_id`, `product_id`, `variant_id`, `shown` (product page views where this offer was the one shown first, the buy box's winner), `carted` and `carted_units` (adds naming this offer), `stockout_views` (views where this offer, in the visitor's city, could not cover the quantity only for want of stock). Primary key (`day`, `offer_id`); index (`seller_org_id`, `day`).

**`commerce_stockout_misses`**: `day`, `offer_id`, `seller_org_id`, `customer_id`, `units` (the most wanted that day). Primary key (`day`, `offer_id`, `customer_id`); index (`seller_org_id`, `day`). One row per shopper refused for want of the offer's stock (A5); the seller sees counts and units only.

Orders, returns, claims and money are read from `materials_orders` (`kind = 'marketplace'`), its checkout's `paid_at`, `materials_order_claims` and `commerce_returns` (A4).

## 3. State machines

None.

## 4. API

### The storefront's reports (service only)

| Route | Auth | Purpose |
|---|---|---|
| `POST /internal/storefront/signals` | service, `storefront:signals` | `{ signals: [...] }`, at most 20: `listed` `{ productIds (≤ 60), search: boolean }`; `viewed` `{ variantId, quantity (≤ 100,000), city, shownOfferId | null }`; `carted` `{ variantId, offerId, quantity }`. One upsert per table per report. A listing counts the products the catalogue knows; a view counts for the variant's product, for the offer the page showed first when it sells the variant (`shown`), and for the offers core-api's buy box for the city and quantity leaves out only for want of stock (`stockout_views`, worked out only when an offer of the variant is short); a cart counts for the offer it names when that offer sells the variant. Unknown products, variants and mismatched offers count nothing. Answers 202 with what was counted |

### Seller Hub (org-scoped to the active seller organisation)

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/orgs/:orgId/insights?from=&to=` | `org:orders:read` | The period's counts: totals and the funnel; each day; each product it sold or offered (listed, searched, viewed, its offer shown, carted, ordered, units, cancelled, returned); orders by state and city; fulfilment (of the orders whose acceptance fell due, those accepted within the 24 hours; delivered by the promised date; cancelled unaccepted, by the seller, by the customer); lost sales (out-of-stock views, refused shoppers and units, per offer with its stock now); prices (each live offer against the lowest public offer of every other seller of the item in its city: on sale, from a seller still selling, at an open location; the number of other sellers, whether it is the cheapest) |
| `GET /v1/orgs/:orgId/insights/sales?from=&to=` | `org:money:read` | The period's money: gross sales (goods with GST), cancelled, refunded (claims accepted, refunded or settled; returns refunding, refunded or settled: under way or done), net; each day's, each product's (every product with orders) and each area's gross; the value of refused units at today's price before GST |

`from` and `to` are IST dates; both default to the week ending today, and a start alone runs a week from it but not past today. Errors: 422 `PERIOD_INVALID` (A6).

### Ops

No route: R1-46's dashboards read analytics events (kpis.md). `fromDomainEvent` maps `commerce.checkout.paid.v1` to `marketplace_checkout_paid` (`checkout_id`, `total_paise`), `commerce.seller_order.paid.v1` to `seller_order_paid` (`order_id`, `accept_by`), `.accepted.v1` to `seller_order_accepted` (`order_id`, `promised_date`), `.delivered.v1` to `seller_order_delivered` (`order_id`) and `.cancelled.v1` to `seller_order_cancelled` (`order_id`, `by`). `kpisOf`, the Athena twin and Metabase gain:
- **Marketplace conversion**: of the customers who viewed a product (`product_viewed`, consented), the share who paid a marketplace checkout in the same period;
- **Accepted on time**: of the seller orders whose acceptance fell due in the month (accepted, or cancelled by the system for want of it), the share accepted by their `accept_by` (an order cannot be accepted later: `ACCEPT_WINDOW_CLOSED`);
- **Delivered on time**: of the seller orders delivered, the share delivered (IST day) on or before the date promised at acceptance;
- **Cancelled unaccepted**: seller orders the system cancelled for want of acceptance, per 100 paid.

## 5. Events

None new. The mappings above read events Commerce already publishes.

## 6. Calls to other modules and providers

- **Storefront → core-api**: after the response (`after()`), never awaited by the page; its failures are dropped, as the consented events' are (storefront.md §7). A server action's redirect renders its page in the same response, so only the action's own cart is reported then; and a product page its own form brings the visitor back to with a notice (`cart`, `place`, `board`) is the same visit, not another view. The storefront fetches its service token from Identity (`/internal/service-token`) with the `web` client.
- **Commerce → Catalogue** through `CommercePorts`: variants (product, title, SKU) for the products and offers shown; products to check that reported ids exist.
- **Analytics**: the domain-event mappings and KPIs above; Workers' ingestion is unchanged.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| core-api or Identity down when the storefront reports | The counts for that page are lost; the page is unaffected (A3 counts are indicative, the orders are exact) |
| A crawler or link preview | Not counted (user agent) |
| A seller with no sales yet | Every section says so in words, with what the counts will show |
| A period longer than 92 days, or ending after today | 422 `PERIOD_INVALID`; Seller Hub's form refuses it first |
| A member opens the sales | 403; Seller Hub shows counts and says the owners see the money |
| A product the seller stopped selling | Still listed for the period it was ordered or offered in |

## 8. Tests

- **core-api** (`seller-analytics.test.ts`): a test week of signals and orders (paid, accepted late and on time, delivered before and after the promise, one cancelled unaccepted, one returned) for two sellers: each figure equals what the week's orders and signals hold; the other seller's numbers never appear (A1); a member refused the sales, another organisation refused both; the service route refused to users; stock-out views and refusals counted once per shopper, offer and day; the period rules. Unit tests for the period and the roll-ups.
- **analytics** (vitest): the new mappings and the four KPIs, duplicates counted once.
- **Storefront** (vitest): what each page reports, crawlers skipped, failures swallowed.
- **Seller Hub** (vitest): the period form, the funnel and the money for owners only.
- **Playwright** (`apps/web/e2e/insights.spec.ts`, beside the storefront's shopping helpers): a guest views a product the anchor seller sells, adds 3 boxes, signs in at checkout and pays; the seller's insights for today count the view, its offer shown, the cart and the order, and Seller Hub shows them to its owner with the money.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Where the seller's numbers come from | **core-api's own tables**: orders are read where they live, and the storefront's counts are kept there per day. The R0-10 warehouse (S3 and Athena, Metabase) answers Ops, not a page per request, and its per-customer events are consented only (SF9), which would undercount a seller's views |
| Q2 | Whether guests count | **Yes, as anonymous counts** (A3): no person is recorded, so consent does not apply to them; the privacy notice names it in R1-47's legal review (owner) |
| Q3 | What "conversion" is for a seller | **Orders over views where its offer was shown first**: the views it could have converted |
| Q4 | "Similar offers" for prices | **The same item (variant) in the same city**, live and on sale, compared before GST (the same GST rate applies); the lowest other price and how many others sell it |
| Q5 | Lost sales | **Out-of-stock views, and shoppers refused at checkout for want of stock** (A5), with units and, for owners, their value at today's price; days out of stock wait for a stock history (R2) |
| Q6 | "By area" | **The delivery state and city** of the orders; storefront counts carry no place (A3) |
| Q7 | Who sees what | **Members see counts, owners also the money** (A2) |
| Q8 | The default period | **The 7 days ending today**, with 28 and 90-day choices and any range up to 92 days |

## 10. Changes from draft v0.1

- **Carts count against the seller's offer only.** The buy box's form always names its offer, so the product table has no `carted` column; the funnel's "added to cart" is the seller's own.
- **Reports carry the variant, not the product.** core-api reads the product from the variant. The page names the offer it showed first (for the visitor's PIN code, which never travels); core-api credits it only when it sells the variant. Which offers lacked stock is core-api's own buy box for the city and quantity, without a PIN code (no carrier is asked), run only when an offer of the variant is short.
- **Acceptance on time is over the orders whose acceptance fell due** (accepted, or lapsed and cancelled), since core-api refuses an acceptance after the deadline; for Ops' KPI likewise.
- **Refunds under way include a claim Ops accepted** (its refund waits for Finance), as a return refunding does; R1-27's spend by project counts them the same way now.
- **Prices compare with what shoppers can see**: other sellers still selling, at open locations.
- **A report is written in one upsert per table**, and listed products the catalogue does not know are skipped (`productIds` on Commerce's ports). The KPI loader joins an order's steps across all events, as the Athena twins do.
- **Areas carry the GST state code** of the site (`29` for Karnataka), as orders keep it; Seller Hub names the state.
- **Ops' dashboards gain a fourth KPI**, seller orders never accepted per 100 paid, beside conversion and the two on-time rates (kpis.md §1).
- **The storefront's service client** is Identity's `web` (`storefront:signals`), seeded by `pnpm db:reset` into `web`'s environment as `WEB_CLIENT_ID` and `WEB_CLIENT_SECRET`. **Owner, once (AWS):** a `web` entry in the service secrets that `scripts/provision-service-clients.ts` rotates, and the two variables in `web`'s task definition.
- **The Playwright verify lives with the storefront's specs** (`apps/web/e2e/insights.spec.ts`) and opens Seller Hub by its URL with the seller's session.
- **Screens (Seller Hub).** "Insights" in the Selling group, after Overview (`/insights`): the period (7, 28 or 90 days ending today, or any dates up to 92 days, checked before core-api is asked); the headline figures (orders, units, conversion, and net sales with goods ordered, cancelled and refunded for owners); orders and product page views by day as an accessible chart with its table; the funnel from shelf to order; each product; prices against the lowest other seller of the item in its city, in words; sales lost to stock with the stock now; orders by state and city; acceptance and delivery on time. Members' pages never ask for the money and say the owners see it.
