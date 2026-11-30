# Configuration inventory — the work list

| | |
|---|---|
| **Status** | v0.1, 2026-10-22: read-only survey of `main` at f0af4c6 plus the working tree of that day |
| **Owner's instruction** | 2026-10-22: core-api and the storefront customisable on GST, rates "and wherever things need customisation", with no development work for a company once the product is deployed to it, through a separate admin panel |
| **Design** | `configuration.md` (the settings module, the registry, the Settings console, the slices S1–S5 named in the last column here) |
| **Pattern** | `../SUITE_CONFIGURABLE_RATES_PROPOSAL.md` (D33): effective-dated rows, never edited in place, the document's date picks the row, a second person activates |

**In this product.** The survey was of the whole platform. The rows of the other product's module (`projects`, §6), app (Pro, §21) and features are dropped, and the counts in §1 are of the rows that remain.

Every business value found in code, build-time config, env or app copy. Line numbers are those of the day; a value that appears in several places has one row listing them.

**Columns.**
- **Kind:** S statutory (law or a government rule), C commercial (the company's choice), L locale or brand.
- **Today:** `code` (a literal), `env`, `brand` (`@brand/config`, build-time), `contracts` (`@platform/contracts`, code), or `DB` with the table when an admin can already change it.
- **Effect:** **Dated** when it lands on a money or tax document, a contract or a published policy (the document's date picks the value; D33); **Imm** when a change may apply when it is activated.
- **Key → slice:** the proposed registry key and the slice that converts it (`configuration.md` §10). `code` means it stays code, with the reason in §28.

---

## Contents

1. Summary and counts
2. core-api `pricing` (tax, fees, promotions, market rates)
3. core-api `gst`, `catalogue`
4. core-api `commerce`
5. core-api `logistics`
6. core-api `projects` (the other product's)
7. core-api `scheduling`
8. core-api `boards`, `templates`
9. core-api `network`
10. core-api `growth`, `ai`, `crm`
11. core-api `support`, `reviews`, `media`
12. core-api top level (`config.ts`, `server.ts`, `app.ts`)
13. `services/payments`
14. `services/comms`
15. `services/identity`
16. `services/search`, `services/workers`
17. `packages/brand-config`, `design-tokens`
18. `packages/contracts` (published policies), `kernel`, `templating`, `attribution`, `ai`
19. `apps/web`
20. `apps/ops`
21. `apps/pro` (the other product's)
22. `apps/seller`
23. `apps/cms`
24. `infra`
25. Already configurable (to reuse, not rebuild)
26. Defects found on the way
27. Duplicates that the settings remove
28. What stays code, and why

---

## 1. Summary and counts

Counted from the tables below (a row with S in Kind counts as statutory, even when partly commercial).

| Area | Rows | Statutory | Dated | In a DB or the CMS today |
|---|---|---|---|---|
| core-api pricing | 30 | 15 | 17 | 0 |
| core-api gst, catalogue | 14 | 7 | 2 | 1 |
| core-api commerce | 86 | 12 | 26 | 4 |
| core-api logistics | 14 | 2 | 3 | 2 |
| core-api scheduling | 13 | 0 | 0 | 2 |
| core-api boards, templates | 17 | 3 | 3 | 8 |
| core-api network | 15 | 7 | 2 | 2 |
| core-api growth, ai, crm | 28 | 1 | 2 | 6 |
| core-api support, reviews, media | 19 | 4 | 0 | 0 |
| core-api top level | 9 | 3 | 3 | 1 |
| payments | 30 | 14 | 15 | 0 |
| comms | 19 | 5 | 0 | 2 |
| identity | 13 | 3 | 1 | 1 |
| search, workers | 9 | 0 | 1 | 0 |
| packages | 20 | 6 | 3 | 0 |
| apps (web 31, ops 21, seller 15, cms 5) | 72 | 14 | 17 | 2 |
| infra | 4 | 1 | 0 | 3 |
| **Total** | **412** | **97** | **95** | **34** |

**What happens to them** (counted on the whole platform, before the products were separated): 274 become settings (S1 7 as the pilot, S2 34 tax and money, S3 190 limits, windows, timings and policies, S4 42 branding, cities and document text, S5 the first rule pack, which carries S2's statutory rows); 29 are already data or deployment config and stay; 173 stay code for the reasons in §28. About a third of the S3 and S4 rows are app copies of a service value (§27): once the service value is a setting and the app reads it, the copy is deleted.

**The thirteen that matter most** (money, tax or law; all hard-coded today):

| # | Value | Where | Why it matters |
|---|---|---|---|
| 1 | GST on the platform's own fees, 18% | `core-api/pricing/compute.ts:8` | On every commission and fee invoice; not in `tax_rates`, so a rate change needs a release |
| 2 | Allowed GST rates `[0, 5, 12, 18, 28]%` | `core-api/pricing/routes.ts:23`, `apps/ops/src/lib/pricing.ts:14` | **Blocks the 40% slab and the 3% / 0.25% rates in force since 22 Sept 2025**; 12% and 28% are gone for most goods |
| 3 | TDS 194-O 0.1%, 5% without PAN | `core-api/pricing/compute.ts:10-11` | Deducted from every payout; renumbered under the Income-tax Act 2025 from 1 April 2026 |
| 4 | GST TCS 0.5% (s.52) | `core-api/pricing/compute.ts:13` | Deducted from every seller payout |
| 5 | 194-O exemption ceiling ₹5 lakh | `core-api/pricing/compute.ts:15`, `payments/releases/breakdown.ts:7`, reason label `below_5_lakh_individual` | Two copies, and the amount is in an enum value |
| 6 | E-way bill threshold ₹50,000 | `core-api/pricing/eway.ts:6` | Blocks dispatch; states set their own intra-state limits (some ₹1 lakh) |
| 7 | Invoice issuer: legal name, GSTIN, address (no PAN, no CIN) | `packages/brand-config/src/brand.config.ts:8-12`, read by `payments/invoices/invoices.ts:42,184,340` | Printed on every tax invoice; the GSTIN decides intra- vs inter-state for fees |
| 8 | Invoice series `PREFIX/YYYY/NNNNNN`, prefixes CM/PF/SV/SP/CN | `payments/invoices/invoices.ts:26-32, 61, 71` | Rule 46 series; a deploying company has its own |
| 9 | Fee SAC `998599`, default service SAC `9954`, freight SAC `996812` | `payments/invoices/invoices.ts:22,24`, `core-api/logistics/rules.ts:71` | Decide the GST on fee, service and freight invoices ("pending the CA") |
| 10 | Freight margin | `core-api/config.ts:74` (env `FREIGHT_MARGIN_BPS`) | Money on freight invoices, changed by a restart, not dated or audited |
| 11 | Materials release and return window 7 days, claim window 48 h | `core-api/commerce/rules.ts:78,80`, `contracts/policies.ts` | When sellers are paid; a published refund policy |
| 12 | Seller acceptance 24 h | `core-api/commerce/checkout-rules.ts:29` | Unaccepted orders are cancelled and refunded |
| 13 | Grievance acknowledgement 48 h, resolution 30 days (24 h and 15 days since FG-02: IT Rules 2021 r.3(2)(a)) | `core-api/support/rules.ts:46-52`, `contracts/policies.ts` | Consumer Protection (E-Commerce) Rules 2020 r.4(5) |


---

## 2. core-api `pricing`

Base `services/core-api/src/modules/pricing/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| compute.ts:8, used :151, :240 | `GST_ON_FEES_BPS` 1800 | GST on commission and platform fee | S | code | Dated | GST rate row for the platform's fee SAC (`tax.gst.rate`, scope `code:<fee SAC>`) → S2 |
| compute.ts:10 | `TDS_194O_BPS` 10 (0.1%) | TDS on marketplace payouts | S | code | Dated | `tax.tds.ecommerce.rate_bps` → S2 |
| compute.ts:11 | `TDS_194O_NO_PAN_BPS` 500 (5%) | TDS without PAN (s.206AA) | S | code | Dated | `tax.tds.ecommerce.no_pan_rate_bps` → S2 |
| compute.ts:13 | `TCS_BPS` 50 (0.5%) | GST TCS u/s 52 | S | code | Dated | `tax.gst_tcs.rate_bps` → S2 |
| compute.ts:15, :227 | `TDS_EXEMPTION_CEILING_PAISE` ₹5,00,000 | 194-O exemption for individuals/HUFs per FY | S | code | Dated | `tax.tds.ecommerce.exemption_ceiling_paise` → S2 |
| compute.ts:193, :265; commerce/rules.ts:409; dto.ts:152,189 | reason `below_5_lakh_individual` | Exemption reason with the amount in its name | S | code | Dated | renamed `below_exemption_ceiling` (value read from the row) → S2 |
| compute.ts:230 | TDS minimum 1 paisa when due | TDS rounding | S | code | Dated | code (ADR-0003 rounding) |
| compute.ts:232 | TCS only on registered suppliers | Who bears TCS | S | code | Dated | code (an engine rule; D33 §3.8) |
| compute.ts:30-34 | CGST/SGST 50/50, odd paisa to CGST | Split by place of supply | S | code | Dated | code |
| compute.ts:132 | Unregistered supplier → `platform_9_5` | s.9(5) deemed supplier | S | code | Dated | code (which trades: `network_trades`, §9) |
| compute.ts:6 | `PRICING_VERSION` 1 | Formula version on snapshots | — | code | — | code |
| routes.ts:23, :141-144 | `GST_SLABS` 0/500/1200/1800/2800 | Rates staff may enter for an HSN/SAC | S | code | Dated | `tax.gst.allowed_rates_bps` (list) → S2 |
| routes.ts:18 | scope grammar default/category/service/party | Commission and fee scopes | C | code | — | code (dimensions of the register) |
| eway.ts:6, :11-12 | `EWAY_BILL_THRESHOLD_PAISE` ₹50,000, strictly above | When a consignment needs an e-way bill | S | code | Dated | `tax.eway.threshold_paise`, scope `default` or `state:<code>` → S2 |
| eway.ts:8 | 12-digit e-way bill number | Format | S | code | — | code |
| gst-states.ts:4-9 | 36 state/UT GST codes | Intra- vs inter-state | S | code | Dated | code (one list; §26 #5) |
| service.ts:60-61 | `notInPast` 60 s grace | Effective dates cannot be in the past | C | code | — | code (the register's rule) |
| service.ts:100-113 | missing commission → error | Fail closed | C | code | — | code (D33 §3.5) |
| service.ts:141-155 | HSN lookup 8 → 6 → 4 digits | Which GST row an HSN takes | S | code | Dated | code (the lookup) |
| service.ts:169 | no tier row → 0 discount | Trade discount default | C | code | Dated | code |
| promotion-rules.ts:13 | `MIN_PAY_PAISE` ₹1 | Least a customer pays per seller order after promotions | C | code | Dated | `promotions.min_pay_paise` → S3 |
| promotion-rules.ts:15; promotion-schema.ts:68 (CHECK) | `MAX_BENEFIT_BPS` 90% | Deepest percentage discount | C | code + CHECK | Imm | `promotions.max_benefit_bps` → S3 |
| promotion-rules.ts:16, :18-19 | coupon 4–20 A–Z0–9; reward code 12 of 31 chars | Code formats | C | code | — | code |
| promotion-rules.ts:186-189 | best automatic or first-order promotion + one coupon | Stacking | C | code | Dated | `promotions.stacking` (enum `best_plus_one_coupon`) → S3 |
| promotions.ts:68 | `RESERVATION_TTL_MS` 25 h | Unused coupon reservations released | C | code | Imm | derived from `checkout.payment_window_minutes` → S3 |
| routes-promotions.ts:26-28, :48-49 | per customer 1–100; total ≤ 10M; ≤ 50 scopes | Input bounds | C | code | — | code (hard bounds) |
| market-rate-rules.ts:33-38; market-rate-schema.ts:67 | bounds 10–1000, 3–100, 10–50%, 30–1825 d | Privacy floor whatever admins set | C | CHECK | — | code (registry `min`/`max`) |
| market-rate-rules.ts:50 | p25/p50/p75 | Band percentiles | C | code | Imm | code |
| market-rates.ts:26 | `MARKET_RATES_HOUR_IST` 02:00 | Nightly refresh | C | code | Imm | `pricing.market_rates.refresh_hour` → S3 |
| routes-rates.ts:11; routes-market-rates.ts:17 | free-text city 2–80 | Cities have no master list | L | code | — | uses `catalogue.cities` (S4) |

## 3. core-api `gst`, `catalogue`

Base `services/core-api/src/modules/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| gst/routes.ts:9; network/rules.ts:47 | GSTIN regex (two copies) | GSTIN format | S | code | — | code (one copy, §26 #5) |
| gst/routes.ts:17-19 | 20 lookups / minute / person | Paid provider calls | C | code | Imm | code (rate limit) |
| catalogue/rules.ts:26, :42 | HSN 4/6/8 digits; SAC `^99\d{4}$` | Formats | S | code | — | code |
| catalogue/rules.ts:28 | net-quantity units g, kg, ml, l, mm, cm, m, m2, pcs | Legal Metrology units | S | code | Imm | `catalogue.net_quantity_units` (list) → S3 |
| catalogue/rules.ts:36-38 | 14 work units (sqft … hour) | Quote, rate-card, package units | L | code | Imm | `catalogue.work_units` (list) → S3 |
| catalogue/rules.ts:31-34; dto.ts:47 | BIS certificate formats | Certificate validation | S | code | — | code (scheme per category is DB) |
| catalogue/rules.ts:246 | home country `IN` | Importer declaration | S | code | — | code |
| catalogue/rules.ts:43-48 | collection 60, depth 3, attributes 60, options 100, images 12, variants 100 | Catalogue limits | C | code | Imm | `catalogue.limits.*` → S3 |
| catalogue/rules.ts:349-395 | quality score: description 120, images 3, deductions | Listing quality score | C | code | Imm | `catalogue.quality.*` → S3 |
| catalogue/packages.ts:64, :408 | `QUOTE_VALID_DAYS` 15 | Package quote price hold | C | code | Dated | `catalogue.packages.quote_valid_days` → S3 |
| catalogue/package-pricing.ts:86-88 | package GST as registered, intra-state | Package customer price | S | code | Dated | code (defect candidate, §26 #8) |
| catalogue/collections.ts:22 | 3 placed collections | Storefront | C | code | Imm | `storefront.collections.max_placed` → S3 |
| catalogue/proposals.ts:39 | 8 photos | Seller proposals | C | code | Imm | `catalogue.proposals.max_photos` → S3 |
| catalogue/seeds.ts:17-266 | seed category tree, BIS IS 303 / IS 16102 | Starting catalogue | C/S | **DB** after seeding | Imm | already data |

## 4. core-api `commerce`

Base `services/core-api/src/modules/commerce/`.

### 4.1 Tax on orders

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| checkout-pricing.ts:189; rfqs.ts:323 | `ports.gstRateBps(hsn, at)` | GST per line | S | **DB** `tax_rates` | Dated | `tax.gst.rate` (moved onto the register) → S2 |
| checkout-pricing.ts:223; orders.ts:180 | `TAX_RATE_MISSING` stops a sale | Fail closed | S | code | — | code (D33 §3.5) |
| rules.ts:16, :308 | `EWAY_BILL_THRESHOLD_PAISE` (from pricing) | `ewayBillRequired` | S | code | Dated | `tax.eway.threshold_paise` → S2 |
| rules.ts:456-473 | 194-O / TCS from pricing | Seller payout deductions | S | code | Dated | §2 keys → S2 |
| rules.ts:458-459 | every seller `registered`, payee `seller` | No s.9(5) on goods | S | code | Dated | code (law: goods sellers must register) |
| checkout-rules.ts:33-36; work.ts:298-302 | `FREIGHT_FEE` SAC 996812, "Freight: delivery of the goods to the site" | Freight billed as the platform's fee | S/C | code | Dated | `invoice.freight.sac`, `invoice.freight.description` → S2 |
| rules.ts:62-74 | `PRICE_UNITS` NOS … MTR (UQC) | Units on lines and invoices | S | code | Dated | `tax.gst.uqc_units` (list) → S3 |
| routes-orders.ts:94, :99 | e-way 12 digits; vehicle `[A-Za-z0-9 -]{4,15}` | Formats | S | code | — | code |
| checkout-pricing.ts:132; locations.ts:104 | `gstStateCode()` | Place of supply | S | code | Dated | code |

### 4.2 Commission, release, refunds

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| work.ts:288-292; ports.ts:105 | `commissionBps(scopes, now)` | Commission per line | C | **DB** `pricing_rules` | Dated | `fees.commission.rate_bps` (moved onto the register) → S2 |
| rules.ts:496-500 | party → category → default | Which scope wins | C | code | Dated | code (register lookup order) |
| rules.ts:78; work.ts:639; checkout-rules.ts:317 | `RELEASE_AFTER_MS` 7 days after delivery | Seller paid; also the return window | C | code | Dated (saved as `releaseAt`) | `commerce.release.after_delivery_days` (policy `refunds`) → S3 |
| work.ts:52 | `OVERDUE_GRACE_MS` 15 min | Forced release grace | C | code | Imm | code (technical) |
| checkout-rules.ts:299 | freight refunded only when nothing is kept | Return refund of freight | C | code | Dated | `commerce.returns.refund_freight` (enum `when_all_returned`) → S3 |
| orders.ts:91-95; rules.ts:187 | customer keeps 1 paisa; promotion share back pro rata | Refund split | C | code | Dated | code (U4 formula) |
| checkout-pricing.ts:232-235 | no trade discount on samples or RFQ bids | Tier scope | C | code | Dated | `pricing.trade.applies_to` (list) → S3 |
| promotions.ts:60 | promotions never on samples | Eligibility | C | code | Dated | code (D12) |
| checkout-rules.ts:31, :327-337 | `REFUND_WORKING_DAYS` 7, Mon–Fri, no holidays | "Refund expected by" | C | code | Imm | `commerce.refunds.expected_working_days` → S3 |

### 4.3 Checkout, cart, stock

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| checkout-rules.ts:23; cart.ts:119 | `MAX_CART_LINES` 50 | Cart size | C | code | Imm | `commerce.cart.max_lines` → S3 |
| checkout-rules.ts:25; routes-marketplace.ts:59; schema-marketplace.ts:160 (CHECK) | `MAX_CART_CONSIGNMENTS` 10 | Consignments and pickup locations per checkout | C | code + CHECK | Imm | `commerce.cart.max_consignments` → S3 (CHECK to hard bound) |
| checkout-rules.ts:27; checkouts.ts:481 | `STOCK_HOLD_MINUTES` 35 | Stock held during payment | C | code | Imm | derived: payment window + 5 → S3 |
| offer-rules.ts:18-19 | hold default 30, max 120 min | Offer reservations | C | code | Imm | `commerce.stock.hold_default_minutes`, `…max_minutes` → S3 |
| rules.ts:82; CHECKs schema-marketplace.ts:89, schema.ts:220, schema-rfqs.ts:70 | `MAX_LINE_QUANTITY` 100,000 | Quantity per line | C | code + CHECK | Imm | `commerce.line.max_quantity` → S3 |
| checkout-rules.ts:39 | delivery modes platform / seller / pickup | Fulfilment options | C | code | Imm | `feature.delivery.<mode>` switches → S3 |
| checkout-rules.ts:213; checkout-pricing.ts:295-316 | samples carry no freight | Who pays sample shipping | C | code | Dated | `commerce.samples.free_delivery` → S3 |
| installation-rules.ts:5; installations.ts:261 | `MAX_INSTALLATIONS` 5 | Add-ons per checkout (< Payments' 20 shares) | C | code | Imm | `commerce.installations.max_per_checkout` → S3 |

### 4.4 Promise, cities, serviceability

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| offer-rules.ts:104; buy-box.ts:215 | `LISTING_CITY` `'Bengaluru'` | City for listing facts | C | code | Imm | `catalogue.home_city` → S4 |
| sample-rules.ts:16, :158-162 | `SAMPLE_NEXT_DAY_CITY` `'Bengaluru'`, 1 working day | Sample promise | C | code | Imm | `commerce.samples.next_day_cities` (list) → S4 |
| ports.ts:176-180; index.ts:236 | same city only, 0 transit | Fallback serviceability | C | code | Imm | code (wiring fallback) |
| checkout-pricing.ts:227-230 | city-wide offer delivers only in its city | Serviceability | C | code | Imm | code |
| offer-rules.ts:10, :12; schema.ts:103; logistics-port.ts:89 | lead days max 60, default 1 | Seller dispatch lead time | C | code | Imm | `commerce.offers.max_lead_days`, `…default_lead_days` → S3 |
| checkout-pricing.ts:291, :326 | working days skipping holidays | Promise date | C | **DB** `logistics_holidays` | Imm | already data |
| orders.ts:75, :578; seller-orders.ts:46, :283 | `MAX_PROMISE_DAYS` 60 | Latest seller promise | C | code | Imm | `commerce.orders.max_promise_days` → S3 |
| offer-rules.ts:106-107; buy-box.ts:145 | freight quotes 5 / 15 | Carrier quotes asked | C | code | Imm | code (technical) |

### 4.5 Buy box, alternatives

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| offer-rules.ts:14, :16 | 3 reviews before rating counts; neutral 3.0 | Ranking | C | code | Imm | `storefront.buy_box.min_rated_reviews`, `…neutral_rating` → S3 |
| offer-rules.ts:159-168 | landed price → price → days → rating → stock → id | Buy-box order | C | code | Imm | code (published ranking policy; changing it is a policy change) |
| offer-rules.ts:21 | 500 candidates | Offers considered | — | code | — | code |
| alternatives.ts:9-10 | 6 shown, ±10% band | Alternatives | C | code | Imm | `storefront.alternatives.count`, `…price_band_bps` → S3 |
| offer-rules.ts:9 | `MAX_STOCK` 10,000,000 | Stock entry bound | C | code | — | code (hard bound) |

### 4.6 Orders, claims

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| checkout-rules.ts:29, :321; checkouts.ts:308; seller-orders.ts:387 | `ACCEPT_WITHIN_MS` 24 h | Seller acceptance, then auto-cancel | C | code | Dated (saved as `acceptBy`) | `commerce.orders.accept_within_hours` → S3 |
| rules.ts:80, :105-114; work.ts:719 (text "48 hours") | `CLAIM_WINDOW_MS` 48 h | Damage claims after confirmed delivery | C | code | Dated | `commerce.claims.window_hours` (policy `refunds`) → S3 |
| rules.ts:83; routes-orders.ts:104,122; routes-marketplace.ts:131; returns.ts:402 | `MAX_PROOF_PHOTOS` 10 | Photos per proof, claim, return | C | code | Imm | `commerce.proof.max_photos` → S3 |
| seller-orders.ts:38-44 | `CANCELLABLE` (marketplace) | Who cancels when | C | code | Imm | code (state machine) |

### 4.7 Returns

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| checkout-rules.ts:311-318; returns.ts:392-396 (text "7 days") | return window = release, 7 days | Return eligibility | C (consumer law floor) | code | Dated | `commerce.returns.window_days` (≤ release; policy `refunds`) → S3 |
| checkout-rules.ts:51-57, :59 | 5 reasons; refund / replace | Return reasons and outcomes | C | code | Imm | `commerce.returns.reasons` (list) → S3 |
| returns.ts:376-385 | samples not returnable | Eligibility | C | code | Imm | `commerce.returns.samples_returnable` → S3 |
| returns.ts:388-390 | one return or claim per order | Eligibility | C | code | Imm | code |

### 4.8 Samples

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| sample-rules.ts:10; checkout-rules.ts:182 | `MAX_SAMPLES_PER_ORDER` 5 (D22) | Samples per checkout | C | code | Imm | `commerce.samples.max_per_order` → **S1 (pilot)** |
| sample-rules.ts:12-14; returns.ts:384; samples.ts:75 (text "90 days") | `SAMPLE_REFUND_WINDOW_DAYS` 90 | Fee refunded on a product order within this | C | code | Dated (`windowEndsAt`) | `commerce.samples.refund_window_days` → S3 |
| samples.ts:68 | expire 30 days after the window | Unconverted fees expire | C | code | Imm | `commerce.samples.expire_after_days` → S3 |
| sample-rules.ts:18, :137; routes-samples.ts:47; schema-samples.ts:53 (CHECK) | `SAMPLE_MAX_PRICE_PAISE` ₹5,000 | Highest sample price | C | code + CHECK | Imm | `commerce.samples.max_price_paise` → S3 |
| sample-rules.ts:19; routes-samples.ts:49 | `SAMPLE_MAX_STOCK` 100,000 | Sample stock | C | code | — | code (hard bound) |
| sample-rules.ts:21 | `PCS`, quantity 1 | Unit on sample invoices | S | code | Dated | code |
| sample-rules.ts:23 | 5 refund attempts | Retries before Ops | C | code | Imm | code (operations) |
| sample-rules.ts:68-76 | refund ≤ goods paid; seller's members excluded | Eligibility (S8, S9) | C | code | Dated | code |

### 4.9 Store pickup

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| pickup-rules.ts:27; routes-seller-orders.ts:193 | 6-digit code | Counter OTP | C | code | Imm | code (security) |
| pickup-rules.ts:47-63; counter-pickups.ts:116-175 (from logistics/pickup-rules.ts:56,58) | 5 attempts, 5 issues | Lock and reissue | C | code | Imm | code (security) |

### 4.10 Trade: reorders, statements, shared carts, RFQs

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| reorder-rules.ts:20-23; routes-trade.ts:121-381; schema-reorders.ts:36 (CHECK) | lines 50, every ≤ 12 weeks, day ≤ 28, live 20 | Reorder limits | C | code + CHECK | Imm | `commerce.reorders.max_live` → **S1 (pilot)**; the rest → S3 |
| reorder-rules.ts:26; reorders.ts:383; index.ts:363 | `REORDER_HOUR_IST` 08:00 | Daily reorder offer | C | code | Imm | `commerce.reorders.offer_hour` → **S1 (pilot)** |
| shared-carts.ts:14-18; schema-marketplace.ts:276 (CHECK) | link 14 days; 50 live; 100 lines; bought within 7 days | Shared carts | C | code + CHECK | Imm | `commerce.shared_carts.link_days` → **S1 (pilot)**; the rest → S3 |
| rfq-rules.ts:28; routes-rfqs.ts:54 | 50 lines | RFQ size | C | code | Imm | `commerce.rfqs.max_lines` → S3 |
| rfq-rules.ts:31, :65-69 | bids close after 14 days | RFQ window | C | code | Imm | `commerce.rfqs.bids_open_days` → S3 |
| rfq-rules.ts:33; rfqs.ts:552 | bid valid ≤ 60 days | Bid validity | C | code | Imm | `commerce.rfqs.max_bid_days` → S3 |
| rfqs.ts:80, :318 | ₹10 crore per unit | Highest bid | C | code | — | code (hard bound) |
| rfqs.ts:322-330 | bid ≤ MRP incl. GST | MRP law | S | code | Imm | code |
| statement-rules.ts:6-17 | calendar month, IST | Trade statement period | C | code | Dated | code |

### 4.11 Ops exceptions, catalogue tools, insights

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| exceptions.ts:28 | 4 h before acceptance deadline | Ops nudge | C | code | Imm | `ops.exceptions.acceptance_warning_hours` → S3 |
| exceptions.ts:30, :32 | returned shown 14 days; return stuck after 7 days | Board flags | C | code | Imm | `ops.exceptions.*` → S3 |
| exceptions.ts:34 | damaged, defective count as damage | Board classification | C | code | Imm | code |
| price-list.ts:15 | 500 items per upload | Price lists | C | code | Imm | `commerce.price_lists.max_items` → S3 |
| offer-csv.ts:32-33 | 500 rows / 256 KB | Seller CSV sync | C | code | — | code (technical) |
| price-list.ts:50-51 | scan 2000, picker 50 ("Wave 1 has a few anchor sellers") | City catalogue picker | C | code | Imm | `commerce.price_lists.picker_size` → S3 |
| boq-rules.ts:25, :27; boqs.ts:263; schema-boqs.ts:28 (CHECK) | 200 rows, 50 live | BOQ imports | C | code + CHECK | Imm | `commerce.boq.max_rows`, `…max_live` → S3 |
| boq-rules.ts:29-38 | match thresholds and weights | BOQ matcher tuning | C | code | Imm | code (engine parameters) |
| boq-rules.ts:40-41 | wastage tiles 10%, paint 0% | Default wastage | C | code | Imm | `commerce.boq.wastage_bps` (scope `category:<id>`) → S3 |
| boq-prompt.ts:27; boqs.ts:454 | AI quota 200/day, on/off | BOQ assist | C | **DB** `ai_purpose_settings` | Imm | already data |
| boq-prompt.ts:28-32 | "home-improvement … building-materials" | AI domain wording | C | code | Imm | code (versioned prompts, R2-01) |
| insights-rules.ts:6, :8 | period ≤ 92, default 7 days | Seller analytics | C | code | Imm | code |

### 4.12 Locale and document text

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| checkout-rules.ts:323; rules.ts:503; statement-rules.ts:7; statements.ts:56; insights-rules.ts:23; rfq-rules.ts:68; exceptions.ts:48 | IST offset, `+05:30`, `T18:30:00Z` | Every business date | L | code | Dated | code: one `Clock` helper set (§28) |
| statements.ts:53-55 | `formatInr` | Money display | L | code | — | code |
| offer-rules.ts:24 and 8 routes | PIN `^[1-9]\d{5}$` | PIN format | L | code | — | code |
| offer-dto.ts:68 and 3 routes | mobile `^[6-9]\d{9}$` | Phone format | L | code | — | code |
| orders.ts:213; work.ts:397; returns.ts:307 | credit-note reasons ("Order cancelled", …) | Text on GST credit notes | S | code | Dated | `invoice.credit_note.reasons.*` → S4 |
| orders.ts:68; returns.ts:242, :509; samples.ts:75 | refund reasons ("… within 90 days") | Refund text | C | code | Dated | interpolated from settings → S3 |
| statements.ts:78-91 | "Trade statement", footer note, CSS | Statement PDF | C | code | Dated | brand and document text → S4 |
| returns.ts:396, :440; work.ts:712-732; counter-pickups.ts:175 | "contact support", windows in the text | Customer messages | C | code | Imm | interpolated from settings → S3 |

## 5. core-api `logistics`

Base `services/core-api/src/modules/logistics/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| rules.ts:71 | `FREIGHT_SAC` 996812 | SAC on freight | S | code | Dated | `invoice.freight.sac` → S2 |
| rules.ts:73-79 | lead 1 default / 60 max; transit 30; items 50; sellers 10; quantity 100,000 | Quote bounds | C | code | Imm | lead days shared with §4.4; the rest code |
| rules.ts:81 | volumetric divisor 5000 | Chargeable weight | C | code | Dated | `logistics.freight.volumetric_divisor` → S3 |
| rules.ts:82 | weight slab 500 g | Chargeable weight | C | code | Dated | `logistics.freight.weight_slab_grams` → S3 |
| rules.ts:91-92 | Mon–Sat working week | Promise | C | code | Imm | `logistics.working_days` (list) → S3 |
| rules.ts:122 | pickup the next working day after ready | Promise | C | code | Imm | `logistics.pickup_after_ready_days` → S3 |
| settings.ts:21 | 200-day holiday horizon | Lookahead | — | code | — | code |
| pickup-rules.ts:17-20 | 2W ≤ 20 kg, 3W ≤ 500 kg | Vehicle booked | C | **DB** `logistics_vehicle_bands` | Imm | fold into register → S3 |
| pickup-rules.ts:22; schema.ts:140 (CHECK) | 3W ≤ 2 t | Band bound | C | CHECK | — | code (hard bound) |
| pickup-rules.ts:51 | kinds needing a pickup code | Which shipments | C | code | Imm | code |
| pickup-rules.ts:54-60 | 6 digits; 5 attempts; 5 issues; grace 1 day | Pickup OTP | C | code | Imm | code (security) |
| tracking.ts:34 | poll after 30 min | Carrier poll fallback | — | code | — | code |
| shipments.ts:117 | text "above ₹50,000" | Copy of the e-way threshold | S | code | — | interpolated → S2 |
| settings.ts (holidays); schema.ts:178 | national holiday list | Promise skips | C | **DB** `logistics_holidays` | Imm | already data (state lists: open question Q9 in the design) |

## 6. core-api `projects`

The other product's; its rows are not part of this product.

## 7. core-api `scheduling`

Base `services/core-api/src/modules/scheduling/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| rules.ts:26-37 | consult: 30 min, notice 2 h, horizon 14 d, cutoff 1 h, video | Consultation slots | C | code (+ `POLICY_FACTS`) | Imm (cutoff: policy) | `scheduling.types.consult.*` (cutoff policy `terms`) → S3 |
| rules.ts:38-49 | site visit: 60 min, buffer 30, notice 12 h, horizon 21 d, cutoff 4 h | Site visits | C | code (+ `POLICY_FACTS`) | Imm | `scheduling.types.site_visit.*` → S3 |
| rules.ts:64, :112, :187 | 30-minute grid | Slot step | C | code | Imm | code (grid of stored hours) |
| routes.ts:448, :489 | Ops lengths 30–480 | Bounds | C | code | — | code |
| dto.ts:22 | ≤ 21 days, default 7 | Slots per request | C | code | — | code |
| bookings.ts:73 | 3 upcoming consults | Anti-abuse | C | code | Imm | `scheduling.consult.max_upcoming` → S3 |
| bookings.ts:373-377 | cutoff text from `TYPES` | Copy | C | code | Imm | follows the setting |
| bookings.ts:553, :564 | 60-day upcoming window | Display | C | code | — | code |
| service.ts:24-27 | reminders 24 h and 1 h before | Reminder timing | C | code | Imm | `scheduling.reminders.lead_hours` (list) → S3 |
| meetings.ts:31-38 | titles "Video consultation"… + brand | Calendar titles | L | code + brand | Imm | → S4 |
| meetings.ts:44-45 | which bookings get Meet | Video links | C | code | Imm | `scheduling.types.<type>.video` → S3 |
| schema.ts:39-51; dto.ts:25-33 | working hours per resource | Calendars | C | **DB** `scheduling_hours` | Imm | already data |
| schema.ts (`scheduling_time_off`) | time off per resource, no platform holidays | Days off | C | **DB** | Imm | already data (platform list: reuse `logistics_holidays`, open question Q9) |

## 8. core-api `boards`, `templates`

Base `services/core-api/src/modules/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| boards/client-rules.ts:9, :66 | `SHARE_DAYS` 30 | Client-board link | C | code | Imm | `boards.client.link_days` → S3 |
| boards/rules.ts:5-6; service.ts:144, :401 | 20 boards, 60 items | Quotas | C | code | Imm | `boards.max_boards`, `boards.max_items` → S3 |
| boards/client-rules.ts:12; schema.ts:81 | 100,000 units | Item quantity | C | code | — | shared `commerce.line.max_quantity` |
| boards/client-rules.ts:16; schema.ts:49 | margin ≤ 100% | Designer margin cap | C | code | Imm | `boards.client.max_margin_bps` → S3 |
| boards/schema.ts:29-33 | margin 0, prices hidden | New board defaults | C | code | Imm | `boards.client.default_*` → S3 |
| boards/client-rules.ts:36-41 | round up to the rupee | Client prices | C | code | Imm | code |
| boards/client-rules.ts:26-33 | trade price without GST | Price shown | S | code | Imm | code |
| templates/seeds-documents.ts:191-227 | default plans 20/40/30/10 … | Service plans | C | **DB** templates | Dated | already data |
| templates/seeds-documents.ts:60-115 | contract clauses, "[Draft …]" | Contract text | S | **DB** templates | Dated | already data |
| templates/seeds-documents.ts:287-304 | macros "within one working day" | Support replies | C | **DB** templates | Imm | already data |
| templates/seeds.ts:45-52 | "expires in 5 minutes" | OTP message | C | **DB** (text) | Imm | variable from `identity.otp.ttl_minutes` → S3 |
| templates/seeds.ts:600, :615 | grievance 30 days, a day, 7 days | Support messages | S/C | **DB** (text) | Imm | variables from `support.deadlines.*` → S3 |
| templates/seeds.ts:764 | "expires in 7 days" | Invitation | C | **DB** (text) | Imm | variable from `identity.invites.ttl_days` → S3 |
| templates/seeds.ts:875-900 | starter BOQs | BOQs | C | **DB** templates | Imm | already data |
| templates/documents/checklist.ts:23 | 1 photo default, ≤ 20 | Checklist default | C | code | Imm | code |
| templates/types.ts:24 | 200 BOQ template rows | Mirror of commerce | C | code | Imm | shared `commerce.boq.max_rows` |
| templates (platform scope) | plan, contract, checklist, macro, message, BOQ templates | Content | C | **DB** `templates`, `/v1/platform/templates` | Dated | already data |

## 9. core-api `network`

Base `services/core-api/src/modules/network/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| rules.ts:29-44 | 14 R1 trades | Seed only | S | **DB** `network_trades` | Imm | already data |
| rules.ts:46-48 | PAN, GSTIN, PIN patterns | Formats | S/L | code | — | code |
| rules.ts:52-60 | PAN 4th letter by business type | Validation | S | code | — | code |
| rules.ts:62-69 | FY April–March, IST | Turnover declaration, 194-O | S | code | Dated | code (law) |
| rules.ts:134-141; service.ts:272 | sellers registered; unregistered vendors labour only, house-keeping trades only | GST registration policy | S | code | Imm | code (law; the trade list is data) |
| rules.ts:147-150 | address state = GSTIN state | Validation | S | code | — | code |
| rules.ts:291 | 5 warning reasons | Ops warnings | C | code | Imm | `network.warning_reasons` (list) → S3 |
| checks.ts:24 | `bgv-2026-10` | Consent notice version | S | code | Imm | code (DPDP notice; legal text) |
| checks.ts:26, :27, :30, :34 | valid 365 d; recheck 30 d; 3 a year; lost after 30 d | Background checks | C | code | Imm | `network.checks.*` → S3 |
| trade.ts:27 | "…90-day spend." | Audit text with the number | C | code | — | interpolated → S3 |
| trade.ts:54; routes.ts:164 | `SPEND_DAYS` 90 | Volume-tier spend window | C | code | Dated | `pricing.trade.volume_window_days` → S3 |
| trade.ts:152 | once per IST day | Tier sweep | C | code | Imm | code |
| profile.ts:12 | 24 portfolio items | Limit | C | code | Imm | `network.profiles.max_portfolio` → S3 |
| seller-hub.ts:126 | 500 upload rows | Bulk listing | C | code | — | code |
| service.ts:486; routes.ts:562 | a party's tier, second person | Tier change | C | **DB** `network_parties.trade_tier` | Imm | already data |

## 10. core-api `growth`, `ai`, `crm`

Base `services/core-api/src/modules/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| growth/rules.ts:53-63 | rewards ₹250/₹1,000, min orders ₹2,000/₹5,000, 250 pts, 1 pt per ₹100, ₹1 a point, 12 months, min 100 | Referral and points programme | C | **DB** `growth_settings` (versioned) | Imm (referrals pin the version) | fold into register (`growth.*`) → S3 |
| growth/rules.ts:21; service.ts:98 | claim window 7 days ("within 7 days") | Referral after sign-up | C | code | Imm | `growth.referrals.claim_window_days` → S3 |
| growth/rules.ts:23; service.ts:285, :675 | `COUPON_DAYS` 30 | Reward coupon validity | C | code | Imm | `growth.coupons.valid_days` → S3 |
| growth/rules.ts:25 | points pay ≤ 1/5 of goods | Points cap | C | code | Dated | `growth.points.max_share_bps` → S3 |
| growth/rules.ts:27-28 | 20 rewards in 30 days | Fraud review | C | code | Imm | `growth.referrals.review_after_rewards`, `…review_window_days` → S3 |
| growth/rules.ts:30-32 | 8 of 31 chars | Code format | C | code | — | code |
| growth/rules.ts:104 | per ₹100 unit | Earning unit | L | code | Dated | code (rate is the setting) |
| growth/service.ts:91 | 120-day restore watch | Coupon watch | C | code | Imm | code |
| growth/service.ts:281, :671 | "Referral reward", "Trade points (n)" | Coupon names | C | code | — | copy (S4 text) |
| growth/schema.ts:149-152 | earn 0–100, value 1–10,000 p, expiry 1–60 months | Bounds | C | CHECK | — | code (hard bounds) |
| packages/ai/src/providers/claude.ts:10-11 | model `claude-opus-5-5` | Model for every purpose | C | code | Imm | `ai.model` (scope `purpose:<p>`) → S3 |
| crm/ai-prompts.ts:32-34; support/ai-prompts.ts:81-83, :109-111 | effort, maxTokens, default quota | Purpose budgets | C | code (quota and switch: **DB**) | Imm | `ai.purposes.<p>.effort`, `…max_tokens` → S3 |
| crm/ai-prompts.ts:35-39; support/ai-prompts.ts:84-116 | "plain English", "home-improvement platform" | Prompt framing | C | code | Imm | code (versioned prompts) |
| ai/service.ts:125 | new purpose on by default | Default | C | DB row | Imm | already data |
| ai/schema.ts:40; routes.ts:183 | quota 0–100,000 | Bounds | C | code | — | code |
| ai/service.ts:21-23 | keep quota 35 d, calls 180 d, usage 7 d | Retention | C/S | code | Imm | `ai.retention.calls_days` → S3 |
| ai/service.ts:93; support/ai-prompts.ts:8-9; crm/service.ts:87; crm/ai-prompts.ts:24 | `+05:30`; 40 entries, 1000 chars | Day start; prompt size | L/C | code | — | code |
| ai (`ai_purpose_settings`) | on/off and daily quota per purpose | AI purposes | C | **DB** | Imm | already data; console links it |
| crm/rules.ts:101 | business hours 09:00–21:00 IST, every day | Lead SLA clock | C | code | Imm | `crm.business_hours` → S3 |
| crm/rules.ts:102; leads.ts:145 | first response 15 min | Lead SLA | C | code | Imm | `crm.first_response_minutes` → S3 |
| crm/rules.ts:77; leads.ts:427 | follow-up ≤ 90 days | Follow-ups | C | code | Imm | `crm.follow_up_max_days` → S3 |
| crm/rules.ts:48 | budget bands under ₹1 L … over ₹15 L | Qualification | C | code | Imm | `crm.budget_bands` (list) → S3 |
| crm/rules.ts:49-50, :5-13 | timelines, property types, lead sources | Picklists | C | code | Imm | `crm.timelines`, `crm.property_types`, `crm.lead_sources` → S3 |
| crm/rules.ts:157-173 | least-loaded agent | Lead routing | C | code (agents: **DB**) | Imm | code |
| crm/rules.ts:175-176 | `+91` masking | PII | L | code | — | code |
| crm/routes.ts:172 | 10 / minute | Public lead form | C | code | — | code (rate limit) |
| crm/routes.ts:544 | 20 cities per agent | Limit | C | code | — | code |
| crm (`crm_agents`, `crm_snippets`) | agents, cities, snippets | CRM | C | **DB** | Imm | already data |

## 11. core-api `support`, `reviews`, `media`

Base `services/core-api/src/modules/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| support/rules.ts:46-52 | question 24 h / 3 d; complaint, dispute 24 h / 7 d; grievance 48 h / 30 d | Ticket SLAs (stamped on each ticket) | S (grievance) / C | code (+ `POLICY_FACTS`) | Imm | `support.deadlines.<kind>.ack_hours`, `…resolve_days` (grievance: statutory floor, policy `terms`) → S3 |
| support/rules.ts:54 | reopen 7 days | Reopen window | C | code | Imm | `support.reopen_days` → S3 |
| support/rules.ts:56 | auto-close 7 days | Auto-close | C | code | Imm | `support.auto_close_days` → S3 |
| support/rules.ts:5, :8, :14 | ticket kinds, channels, teams | Taxonomy | C | code | Imm | code (kinds drive the machine); `support.teams` (list) → S3 |
| support/service.ts:302 | default team `support` | Routing | C | code | Imm | `support.default_team` → S3 |
| support/routes.ts:25, :27 | 30 / h, 120 / h | Anti-automation | C | code | — | code |
| reviews/rules.ts:28-34 | 5 reject reasons | Published moderation criteria | C/S | code | Imm | `reviews.reject_reasons` (list) → S3 |
| reviews/rules.ts:37-40 | body 2000, 6 photos, 20 on page | Limits | C | code | Imm | `reviews.max_photos` → S3; the rest code |
| (absent) | no review window after completion | Reviews any time | C | — | — | `reviews.window_days` (null = none) → S3 |
| reviews/schema.ts:47; support/schema.ts:64 | 1–5 scale | Ratings, CSAT | C | code + CHECK | — | code |
| reviews routes | 60 / h | Anti-automation | C | code | — | code |
| media/purposes.ts:91 | KYC retention 30 days | KYC documents (DPDP) | S | code | Imm | `privacy.retention.kyc_documents_days` → S3 |
| media/purposes.ts:26-111 | 10/15/20 MB per purpose | Upload sizes | C | code | Imm | code (infra limits; §28) |
| media/purposes.ts:131 | 300 files / 2 GB a day | Upload quota | C | code | Imm | code |
| media/purposes.ts:134 | unattached deleted after 14 days | Clean-up | C | code | Imm | code |
| media/purposes.ts:136 | 320 / 1280 px | Variants | — | code | — | code |
| media/routes.ts:13 | 60 / minute | Rate limit | — | code | — | code |
| support (grievance officer) | name and email | Shown on the site | S | brand | Imm | `brand.grievance_officer.*` → S4 |
| support/schema.ts | CSAT 1–5 | Scale | C | CHECK | — | code |

## 12. core-api top level

Base `services/core-api/src/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| config.ts:25 | `JOBS_INTERVAL_MS` 60 s | All 19 sweep loops | — | env | — | env (technical) |
| config.ts:74; server.ts:252; logistics/index.ts:76 | `FREIGHT_MARGIN_BPS` 0 | Margin on carrier freight | C | **env** (restart, no audit) | Dated | `fees.freight.margin_bps` → S2 |
| config.ts:31-76 | `*_PROVIDER` (verification, GST, lead ads, calls, video, e-sign, logistics, AI) | Unset turns a feature off | C | env | Imm | env (credentials); a business on/off is `feature.*` → S3 |
| config.ts:78 | `AI_AWS_REGION` ap-south-1 | Bedrock region | L | env | — | env |
| config.ts:53, :66 | `VIDEO_LINK_BASE_URL`, `ESIGN_LINK_BASE_URL` | Public URLs in links | C | env | — | env (domains are deployment) |
| app.ts:237-243 | 5 AI purposes | Which purposes exist | C | code | — | code |
| app.ts:398-400, :756-758 | individual or proprietorship → individual PAN | 194-O exemption eligibility | S | code | Dated | code (law) |
| app.ts:760 | sellers must be registered | Eligibility | S | code | Imm | code (law) |
| app.ts:1002-1003; seed-catalogue.ts:32 | packages priced from platform cards; freight SAC 18% seed | Package rates; freight GST | C/S | code / seed → **DB** | Dated | code; the seed becomes a pack row (S5) |

## 13. `services/payments`

Base `services/payments/src/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| invoices/invoices.ts:3, :42, :184, :340-348 | issuer name, GSTIN, address | Every invoice; `issuerGstin` stored | S | brand | Dated | `brand.legal.entity_name`, `…gstin`, `…address`, new `…pan`, `…cin` → S4 (read at the invoice date) |
| invoices/invoices.ts:42 | home state from GSTIN digits | Intra/inter-state on fee invoices | S | brand | Dated | derived from `brand.legal.gstin` → S4 |
| invoices/invoices.ts:22 | `FEE_SAC` 998599 ("pending the CA") | SAC on fee invoices | S | code | Dated | `invoice.fees.sac` → S2 |
| invoices/invoices.ts:24 | `DEFAULT_SERVICE_SAC` 9954 | Fallback SAC | S | code | Dated | `invoice.services.default_sac` → S2 |
| invoices/invoices.ts:26-32 | prefixes CM / PF / SV / SP / CN | Series per kind | C (Rule 46) | code | Dated (from a FY start) | `invoice.series.<kind>.prefix` → S2 |
| invoices/invoices.ts:61, :71 | `PREFIX/YYYY/NNNNNN`, per supplier GSTIN | Number layout (≤ 16 chars) | S | code (counter in `invoice_series`) | Dated | `invoice.series.pattern` → S2 |
| invoices/invoices.ts:33-39 | line texts ("Commission for marketplace facilitation", …) | Invoice wording | S/C | code | Dated | `invoice.text.*` → S4 |
| invoices/invoices.ts:390-405 | "Tax invoice", "Credit note", "Billed to", CSS | PDF layout | S/C | code | Dated | titles code (Rule 46); colours and logo → S4 |
| invoices/goods.ts:68-69 | "Goods supplied (invoice issued … on the supplier's behalf)" | Goods invoice text | S | code | Dated | `invoice.text.goods` → S4 |
| invoices/goods.ts:357 | "Credit note against …" | Credit-note text | C | code | Dated | code |
| releases/breakdown.ts:7, :11, :225 | ₹5 lakh ceiling, reason `below_5_lakh_individual` | 194-O check (second copy) | S | code | Dated | reads the breakdown's setting ref → S2 |
| releases/breakdown.ts:84-91 | FY April–March, IST | Series reset, FY totals | S | code | Dated | code (law) |
| invoices/reports.ts:34-49 | TDS quarters | Return periods | S | code | Dated | code (law; a change is a new form, D33 §3.7) |
| invoices/reports.ts:7, :21; releases/statement.ts:10; reconciliation.ts:32-51; invoices.ts:333 | IST offset ×5, `+05:30` | Report months, invoice dates | S | code | Dated | code (one helper, §28) |
| providers/razorpay.ts:245-453; routes/invoices.ts:11 | `'INR'` | Currency | L | code | — | code |
| providers/razorpay.ts:378 | `on_hold: false` | Transfers settle at once | C | code | Imm | code (provider contract) |
| config.ts:34-39; services.ts:29 | `INTENT_TTL_MINUTES` 30 (5–1440) | Unpaid checkout lapses | C | **env** (+ `POLICY_FACTS`) | Imm | `checkout.payment_window_minutes` (policy `terms`; core-api sends `expiresAt`) → S3 |
| config.ts:41-46; services.ts:31 | `BANK_TRANSFER_WINDOW_HOURS` 72 | Virtual-account window | C | **env** | Imm | `payments.bank_transfer.window_hours` → S3 |
| holds/capture.ts:180-290 | short or late credits refunded; excess refunded | Bank-transfer edge cases | C | code | Imm | code |
| holds/links.ts:16; routes/invoices.ts:423 | link ≤ 30 days, default 7 | Payment links | C | code | Imm | `payments.links.default_days`, `…max_days` → S3 |
| holds/intents.ts:80 | 20 shares (comment says ten) | Sellers per checkout | C | code | — | code (provider bound; §26 #6) |
| holds/refunds.ts:53-67; routes/holds.ts:379 | second approver on disputed refunds | Four eyes | C | code | Imm | code (control) |
| holds/refunds.ts:40 | 10 attempts | Refund retries | C | code | — | code |
| releases/payouts.ts:34 | 3 attempts | Payout retries | C | code | — | code |
| reconciliation.ts:29, :30 | grace 2 days, lookback 30 days | Reconciliation | C | code | Imm | `finance.reconciliation.grace_days`, `…lookback_days` → S3 |
| reconciliation.ts:34; jobs.ts:3 | 06:30 IST | Daily import | C | code | Imm | `finance.reconciliation.run_at` → S3 |
| reconciliation.ts:40 | payout pending 24 h → break | Finance break | C | code | Imm | `finance.reconciliation.payout_wait_hours` → S3 |
| retention.ts:13 | webhook bodies erased after 90 days | Bank details retention | S | code | Imm | `privacy.retention.webhook_payloads_days` → S3 |
| holds/flows.ts:33-209; ledger/chart.ts:17-97 | journal and account names, `CHART_VERSION` 2 | Ledger wording | S | code (versioned) | Dated | code (chart is versioned; GL mapping is open question Q11) |
| config.ts:26 | `PAYMENTS_PROVIDER` | Aggregator | C | env | — | env |

## 14. `services/comms`

Base `services/comms/src/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| server.ts:44 | From `Brand <no-reply@brand.example>` | Email sender | L | brand | Imm | `brand.email.from_name`, `…from_address` → S4 (address must be a verified SES identity) |
| server.ts:116, :126; app.ts:54, :71; dispatch.ts:136; notify.ts:94; routes.ts:37; send.ts:103 | `{{brand.name}}` | Brand in every template | L | brand | Imm | `brand.names.product` → S4 |
| server.ts:119 | deep-link domains | Links in messages | — | brand + env | — | env (deployment) |
| brand.config.ts:18 | `whatsapp.senderName` (unused) | WhatsApp sender | L | brand | Imm | `brand.whatsapp.sender_name` → S4 |
| routing.ts:1-2, :158-695 | ~70 event → template → recipients rows | Who gets what | C | code (`routing_rules` deferred, ADR-0013) | Imm | code for now; open question Q10 |
| routing.ts:12 | `'INR'` | Money variables | L | code | — | code |
| routing.ts:13-30 | purpose, status, booking labels | Message wording | C | code | Imm | code (copy) |
| config.ts:36, :53, :64 | finance, support, presales alert emails | Staff lists | C | **env** | Imm | `comms.lists.<list>` (emails) → S3 |
| dispatch.ts:20-21 | backoff 1m/5m/30m/2h, 5 attempts | Retries | — | code | — | code |
| dispatch.ts:290-292 | payload purged after 90 days | PII retention | S | code | Imm | `privacy.retention.message_payloads_days` → S3 |
| retention.ts:16 | inbox bodies 366 days | Retention | S | code | Imm | `privacy.retention.inbox_days` (≥ 366, DPDP floor) → S3 |
| inbox.ts:19, :229 | 24 h reply window | WhatsApp rule (Meta) | S (provider) | code | — | code |
| preferences.ts:12-17, :37-45 | marketing off, others on; one transactional channel | Default preferences | S/C | code (per user in DB) | Imm | code (consent defaults are law) |
| preferences.ts:9-10 | 4 categories, 4 channels | Preference grid | C | code | — | code |
| notify.ts:16, :121-125 | SMS before WhatsApp | Phone channel order | C | code | Imm | `comms.phone_channel_order` (list) → S3 |
| notify.ts:118-119 | staff lists email only | Staff channel | C | code | — | code |
| push.ts:72 | 24 h TTL | Push | — | code | — | code |
| config.ts:25-76 | email / SMS / WhatsApp / push providers; SES region | Providers | C | env | — | env |
| db/schema.ts:144-165; routes-messaging.ts:136-170 | DLT / WhatsApp template ids | Registered templates | S | **DB** `provider_templates` | Imm | already data; DLT PE-ID and header: `comms.sms.dlt_entity_id`, `comms.sms.header` → S4 |

## 15. `services/identity`

Base `services/identity/src/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| auth/challenges.ts:20-26 | OTP ttl 5 min, 5 attempts, resend 30 s, 5 per 15 min, 20 per IP-hour | OTP policy | C/security | code (IP limit env, not in prod) | Imm | code (security, §28); TTL feeds the template text |
| crypto.ts:67 | 6 digits | OTP length | security | code | — | code |
| auth/sessions.ts:18-21 | users 30 d idle / 180 d; staff 12 h / 24 h | Sessions | C/security | code | Imm | code (§28; open question Q8) |
| auth/contacts.ts:19 | step-up 10 min | Step-up | security | code | — | code |
| orgs/service.ts:18 | invite 7 days | Invitations | C | code | Imm | `identity.invites.ttl_days` (identity reads core-api) → S3 |
| orgs/service.ts:15 | self-serve kinds household, vendor, seller, trade_buyer | Who may sign up as what | C | code | Imm | `feature.signup.<kind>` → S3 |
| roles.ts:5-184 | org and staff roles with permissions | Roles | C | code (assignment in DB) | Imm | code (custom roles: open question Q8) |
| retention.ts:16 | 366 days | OTPs, sessions, access logs (DPDP r.8(3)) | S | code | Imm | `privacy.retention.access_logs_days` (≥ 366) → S3 |
| consents.ts:11-12; auth/otp.ts:26 | consent purposes; notice `2026-10-v1` | DPDP consents | S | code / contracts | Dated | code (privacy notice is legal text) |
| addresses.ts:12-16, :29; mask.ts:7; kernel contact.ts:11 | Indian states; PIN; `+91`, region IN | Addresses, phones | S/L | code | — | code (India only, §28) |
| routes-account.ts:37; routes.ts:70 | 30 / 60 per minute | OTP bursts | security | code | — | code |
| config.ts:32, :46, :47 | `OTP_SENDER`, `STAFF_EMAIL_DOMAINS`, `STAFF_SSO_REQUIRE_MFA` | Staff sign-in | security | env | — | env (deployment) |
| staff/sso.ts:39, :41 | 10 min, 60 s | Staff sign-in flow | — | code | — | code |

## 16. `services/search`, `services/workers`

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| search/src/offer-filters.ts:18-24 | price bands ₹0–500 … 50k+ | Storefront facets | C | code | Imm | `storefront.search.price_bands` (list) → S3 |
| search/src/offer-filters.ts:10 | dispatch within 1 / 3 / 7 days | Filter | C | code | Imm | `storefront.search.dispatch_windows` (list) → S3 |
| search/src/offer-filters.ts:6 | 5 sorts | Sort options | C | code | — | code |
| search/src/synonyms.ts:5-11 | ply/plywood, wp⇒waterproof … | Synonyms (on reindex) | C | code | Imm (reindex) | `search.synonyms` (list) → S3 |
| search/src/query.ts:27-29, :181-186 | fuzziness, minimum match, boosts | Relevance | C | code | — | code (engine tuning) |
| search/src/app.ts:21-24 | 240 / minute | Search limit | — | code | — | code |
| workers/src/app.ts:44 | 60 events / minute | Analytics ingest | — | code | — | code |
| workers/src/media.ts:29 | 320 / 1280 px | Variants | — | code | — | code |
| workers/src/pdf.ts:30-32 | A4, 16/14 mm | PDF page | C | code | Dated | code |

## 17. `packages/brand-config`, `packages/design-tokens`

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| brand-config/src/brand.config.ts:7 | names product, Seller Hub, Ops | Every title and message | L | brand (70+ importers) | Imm | `brand.names.*` → S4 |
| brand.config.ts:8-12 | legal entity, GSTIN, address | Footer, policies, invoices | S | brand | Dated | `brand.legal.*` → S4 |
| brand.config.ts:13-17 | email from, support address | Sender, support page | L | brand | Imm | `brand.email.*` → S4 |
| brand.config.ts:18 | WhatsApp sender | Sender | L | brand | Imm | `brand.whatsapp.sender_name` → S4 |
| brand.config.ts:19-22 | support phone, grievance officer | Site, policies (E-Commerce Rules r.4(4)) | S | brand | Imm | `brand.support.*`, `brand.grievance_officer.*` → S4 |
| brand.config.ts:23-48 | domains per environment | App URLs | — | brand | — | env (deployment; §28) |
| brand.config.ts:49-59 | colours, fonts | Token seeds | L | brand + `tokens:build` | Imm | `brand.theme.colors.*` → S4 (fonts: code, Q6) |
| brand.config.ts:60-65 | logo, mark, favicon, icon (unused) | Logos | L | brand | Imm | `brand.assets.*` (media ids) → S4 |
| brand-config/src/schema.ts:24, :34 | GSTIN regex, phone regex | Validation | S | code | — | moves into the registry's validators |
| design-tokens/src/build.ts:10-142 | OKLCH ramp, radius, space, motion | Visual scale | L | code | — | code (the ramp function becomes runtime, S4) |

## 18. `packages/contracts` (published policies), `kernel`, `templating`, `attribution`, `ai`

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| contracts/src/policies.ts:17-23 | `POLICIES` versions and dates | Policy version recorded with consents | S | contracts | Dated | `policy.<slug>.version` rows (bumped by policy-bound activations) → S3 |
| contracts/src/policies.ts:30-47 | `POLICY_FACTS`: payment 30 min; cutoffs 1/4/4 h; claim 48 h; release 7 d; grievance 48 h / 30 d | Published numbers, tested against services | S/C | contracts | Dated | each the policy-bound key named in §4–§13 → S3; `POLICY_FACTS` deleted |
| kernel/src/money.ts:5-24 | `'INR'` only | Currency on the wire | L | code | — | code |
| kernel/src/format.ts:12-41 | `formatInr`, lakh, crore | Money display | L | code | — | code |
| kernel/src/clock.ts:13-21 | IST, FY from 1 April | Dates and FY | S/L | code | — | code (the one helper) |
| kernel/src/contact.ts:11 | region IN | Phones | L | code | — | code |
| templating/src/index.ts:27-55 | money, date helpers: en-IN, Asia/Kolkata | Every message and document | L | code | — | code |
| analytics/src/index.ts:33 | Indian mobile regex | PII screening | — | code | — | code |
| attribution/src/index.ts:9 | `ATTRIBUTION_DAYS` 90 | Campaign credit (quoted in the privacy notice) | C | code | Imm | `marketing.attribution_days` → S3 |
| ai/src/providers/claude.ts:10-11 | model ids | AI model | C | code | Imm | `ai.model` → S3 |

## 19. `apps/web`

Base `apps/web/src/`. Most rows copy a service value; the fix is to read the setting through the public settings read (`configuration.md` §4) and delete the copy.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| lib/site.ts:6 (used page.tsx:80, sitemap.ts:43, estimate.ts:201, estimator-data.ts:18, storefront/data.ts:58) | `LAUNCH_CITY` Bengaluru | Default city | C | code | Imm | `catalogue.home_city` → S4 |
| lib/storefront/samples.ts:12 | `MAX_SAMPLES` 5 | Sample box (copy) | C | code | Imm | `commerce.samples.max_per_order` → **S1** |
| lib/storefront/samples.ts:14, :67-68 | Bengaluru; "next working day" | Sample promise | C | code | Imm | `commerce.samples.next_day_cities` → S4 |
| lib/account/bank-transfer.ts:10; messages.ts:133 | ₹1 lakh; "₹1 lakh or more" | Bank transfer (copy) | C | code | Imm | `payments.bank_transfer.min_paise` → S2 |
| lib/account/points.ts:12-15 | ≤ 1/5, 30 days, 1,000,000 | Redemption (copies) | C | code | Dated | `growth.*` → S3 |
| lib/account/referral-code.ts:8 | 7 days | Referral window (copy) | C | code | Imm | `growth.referrals.claim_window_days` → S3 |
| lib/account/support.ts:23 | 7 days | Reopen (copy) | C | code | Imm | `support.reopen_days` → S3 |
| lib/storefront/shared-carts.ts:32; app/c/[token]/not-found.tsx:14 | 14 days | Shared-cart link (copy) | C | code | Imm | `commerce.shared_carts.link_days` → **S1** |
| lib/storefront/boards.ts:8; client-boards.ts:24; b/[token]/not-found.tsx:14 | 90, 30 days | Board links | C | code | Imm | `boards.*` → S3 |
| lib/storefront/cart.ts:9, :11; place.ts:10 | 30 days; 20 guest lines; 30 days | Guest cart, place cookie | C | code | Imm | `storefront.guest_cart.*` → S3 |
| lib/storefront/alternatives.ts:23 | 7 days late | When alternatives show | C | code | Imm | `storefront.alternatives.late_days` → S3 |
| lib/storefront/search.ts:23, :384 | [1, 3, 7]; "Ships in N days" | Dispatch filter (copy) | C | code | Imm | `storefront.search.dispatch_windows` → S3 |
| lib/storefront/buy-box.ts:212 | "Delivered the same day" | Promise copy | C | code | Imm | copy (S3) |
| lib/storefront/calculators.ts:173-176 | wastage ≤ 30%, coats 2 / 4, joint 3 mm | Calculator defaults | C | code | Imm | `storefront.calculators.*` → S3 |
| lib/storefront/buy-box.ts:85-96 (cart/page.tsx:125-185, checkout/page.tsx:78, cart-view.ts:148, samples.ts:62) | `gstOn`, `goodsLine` | **GST computed in the app** | S | code | Dated | deleted: the server answers tax per line → S2 |
| lib/estimate.ts:185-186 | "GST at {rate}%" | Estimate copy | S | API rate | — | keep (rate from the API) |
| app/page.tsx:36-70 | "Released after 7 days", "last 10% held" | Home promises (copies) | C | code (hero from CMS) | Dated | interpolated from settings → S3 |
| app/page.tsx:98, :119, :221 | "Home renovation · Bengaluru", ₹ examples | Home copy | C | code | Imm | CMS `homepage` → S4 |
| components/site-chrome.tsx:8-38, :95 | nav, policy links, tagline, `TileMark` logo | Header, footer, logo | L | code | Imm | `brand.tagline`, `brand.assets.logo_*` → S4 |
| lib/pwa.ts:8, :17, :24-35 | `#f8f6f1`, description, `en-IN`, shortcuts | PWA manifest | L | code | Imm | `brand.theme.colors.paper`, `brand.description` → S4 |
| app/layout.tsx:71-82; lib/content.ts:41 (+3) | metadata, icons, `lang`, OG `en_IN` | SEO | L | brand + code | Imm | names → S4; locale code |
| lib/structured-data.ts:95, :114; storefront/structured-data.ts:36; lib/catalogue.ts:39-45 | `IN`, `INR` | JSON-LD, price format | L | code | — | code |
| components/lead-form.tsx:28; lib/leads.ts:10 | "within 15 minutes, 9 am to 9 pm" | Lead promise (copy) | C | code | Imm | `crm.first_response_minutes`, `crm.business_hours` → S3 |
| lib/account/messages.ts:138-223 | 4 h, 15 days, 48 h, ~30 min, 7-day return, 15 MB | Error and help copy | C | code | Dated | interpolated → S3 |
| components/account/* (booking-steps, job-view, materials-order-view, shop-order-view, order-sample, rfq-view, privacy-view); cart/page.tsx:348 | 15 days, 4 h, ₹50,000, 48 h, a working day, 90 days, 14 days, 30 days | UI copy repeating rules | S/C | code | Dated | interpolated → S2/S3 |
| lib/account/jobs.ts:80 | "held for you for 30 minutes" | Copy not reading `POLICY_FACTS` | C | code | — | `checkout.payment_window_minutes` → S3 |
| lib/account/trade.ts:109, :115; trade/page.tsx:265 | "within two working days" | Trade KYC turnaround | C | code | Imm | `network.kyc.turnaround_working_days` → S3 |
| lib/policies/{terms,privacy,refunds,ranking}.tsx (688 lines) | legal text; hard-coded: data in Mumbai / Hyderabad, retention 1 yr / 8 yrs / 90 d, 48 h / 30 d, 5–7 working days, first 60 days, 18+ | Policies | S | code | Dated | policy bodies to CMS with `{{settings.*}}` numbers → S4 |
| lib/account/forms.ts:6, :13 | 36 states; KA first | Address forms | L | code | — | `storefront.common_states` (list) → S4 |
| lib/account/session.ts:17 | 30 days | Session (copy) | C | code | — | code (§28) |
| lib/account/photo-upload.ts:14; materials.ts:31; forms.ts:59; reviews.ts:21; boq-file.ts:7-11; rfqs.ts:14-17; storefront/compare.ts:7; trade-extras.ts:27-34 | 15 MB; 100,000; photos; 200 rows; RFQ rows; compare 4; reorder limits | Limits copied from core-api | C | code | Imm | read from settings (S3); byte sizes code |

## 20. `apps/ops`

Base `apps/ops/src/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| lib/pricing.ts:14; admin/pricing/sections.tsx:186-189 | `GST_SLABS_BPS`, default 18% | GST form options | S | code | Dated | `tax.gst.allowed_rates_bps` → S2 |
| admin/pricing/sections.tsx:142 | "GST at 18% is added on top" | Copy | S | code | — | read from the fee SAC's rate → S2 |
| queues/materials-orders/[id]/sections.tsx:187-189; marketplace/orders/[id]/sections.tsx:324; admin/pricing/preview.tsx:90, :120; lib/tax.ts:63 | "TCS (0.5% …)", "exempt below ₹5 lakh" | Settlement labels | S | code | Dated | interpolated → S2 |
| lib/orders.ts:166, :205; queues/materials-orders/queue.tsx:99; action-forms.tsx:123; marketplace/orders/[id]/forms.tsx:134; lib/messages.ts:321-323 | "above ₹50,000" | E-way copy | S | code | Dated | interpolated → S2 |
| lib/pricing.ts:41, :61; finance.ts:202; orders.ts:239; dispatch.ts:175; crm-forms.ts:237; csv.ts:43 | `+05:30` | Parsing staff dates | L | code | — | code (one helper) |
| lib/slas.ts:20-100 | 9 SLAs mirrored by hand | Read-only `/admin/slas` | C | code | Dated | deleted: the page lists registry keys tagged `sla` → S3 |
| lib/dispatch.ts:58, :60 | 2 h, 24 h | Dispatch flags | C | code | Imm | `ops.dispatch.accept_flag_hours`, `…starts_soon_hours` → S3 |
| queues/reconciliation/page.tsx:15-16 | 72 h, 24 h at risk | Reconciliation SLA | C | code | Imm | `finance.reconciliation.sla_hours` → S3 |
| lib/crm.ts:144; crm/page.tsx:65; crm-forms.ts:53 | 5 min at risk; "15 minutes… 09:00 to 21:00"; 90 d | CRM SLA (copies) | C | code | Imm | `crm.*` → S3 |
| lib/growth.ts:57, :238, :358; admin/referrals/page.tsx:34, :68 | "20 or more in 30 days"; "at most a fifth"; 9,999 p | Referral copy and bound | C | code | Dated | `growth.*` → S3 |
| lib/promotions.ts:44-49; messages.ts:611-630 | 90%, 100, 10,000,000 | Promotion bounds (copies) | C | code | Imm | `promotions.*` → S3 |
| lib/plan.ts:11; plan-settings.ts:15-20 | 365; ≤ 50%, 1–20 | Plan bounds (copies) | C | code | — | read from the registry's bounds → S3 |
| lib/orders.ts:242; messages.ts:226, :319 | 60 days | Promise (copy) | C | code | Imm | `commerce.orders.max_promise_days` → S3 |
| lib/messages.ts:9 | "seller is paid 7 days on" | Release copy | C | code | — | interpolated → S3 |
| lib/crm.ts:108-113 | budget bands, timelines (copies 2–3) | Labels | C | code | Imm | `crm.*` lists → S3 |
| lib/price-list.ts:6-26; lib/materials.ts:4 | UQC units; 100,000 | Units, quantity (copies) | S | code | Imm | `tax.gst.uqc_units` → S3 |
| admin/rate-cards/page.tsx:109, :144; commerce/*; offers.ts:66; messages.ts:237 | placeholders Bengaluru, BLR-1 | Form hints | C | code | — | `catalogue.home_city` → S4 |
| admin/staff/role-editor.tsx:6 | 4 staff roles (copy) | Assignable roles | C | code | — | code (read from Identity) |
| app/manifest.ts:14; globals.css:847 (+20); layout.tsx:67 | `#f8f6f1`, `#c8693f`, `en-IN` | Ops theme | L | code | Imm | `brand.theme.*` → S4 |
| app/login/page.tsx:16 | demo "₹490 short" | Login illustration | — | code | — | code |
| api/uploads/route.ts:24 and 6 more | 10 MB, 20 photos | Limits | — | code | — | code |

## 21. `apps/pro`

The other product's; its rows are not part of this product.

## 22. `apps/seller`

Base `apps/seller/src/`.

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| app/(hub)/gst/page.tsx:214 | **"Collected at 1%"** (code uses 0.5%) | TCS explanation | S | code | Dated | `tax.gst_tcs.rate_bps` → S2 (defect §26 #2) |
| lib/format.ts:45-48 (quality.ts:77) | `withGst` | **GST maths in the app** (MRP check) | S | code | Dated | server answers the GST-inclusive price → S2 |
| lib/format.ts:12-64 | `rupees`, `IST`, `en-IN` (copy) | Display | L | code | — | code (use kernel) |
| lib/samples.ts:9; messages.ts:52-55; offers/[offerId]/page.tsx:264 | ₹5,000 | Sample cap (copy) | C | code | Imm | `commerce.samples.max_price_paise` → S3 |
| lib/samples.ts:51; offers/[offerId]/page.tsx:283 | "next working day in Bengaluru" | Promise copy | C | code | — | `commerce.samples.next_day_cities` → S4 |
| lib/quality.ts:47-55 | fast dispatch 3 d, 3 photos, bands 80 / 50 | Listing quality | C | code | Imm | `catalogue.quality.*` → S3 |
| lib/orders.ts:95; messages.ts:79; orders/page.tsx:47; insights/summary.tsx:187-217 | 2 h warning; 24 h accept; paid after 7 days | Acceptance copy | C | code | Dated | `commerce.orders.accept_within_hours` etc. → S3 |
| app/(hub)/returns/page.tsx:38; messages.ts:35 | "within 7 days of delivery" | Return copy | C | code | Dated | `commerce.returns.window_days` → S3 |
| lib/orders.ts:183, :227; messages.ts:82-84; components/order-panels.tsx:126 | ₹50,000 | E-way copy | S | code | Dated | `tax.eway.threshold_paise` → S2 |
| lib/money.ts:57-58 | "under ₹5 lakh (194-O)" | Exemption copy | S | code | Dated | `tax.tds.ecommerce.exemption_ceiling_paise` → S2 |
| lib/offers.ts:94-96; rfqs.ts:14-19; insights.ts:10-13 | 10M, 100,000, 60, 60, 7, ₹10 crore, periods | Seller limits (copies) | C | code | Imm | read from settings → S3 |
| lib/insights.ts:222-232; lib/gst-fill.ts:74 (also web) | state-code tables ×3 | GSTIN prefill | S | code | — | code (one list, §26 #5) |
| app/(hub)/onboarding/page.tsx:253; lib/onboarding.ts:110 | "two working days" | KYC copy | C | code | Imm | `network.kyc.turnaround_working_days` → S3 |
| app/layout.tsx:46; seller.css:8-16 | `#1f5c4a`, `#b4532a` | Seller theme | L | code | Imm | `brand.theme.*` → S4 |
| lib/session.ts:18; photo-upload.ts:33; bulk-upload.ts:33 | 30 d; 15 MB; 500 rows | Limits | — | code | — | code |

## 23. `apps/cms`

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| cms/src/build-config.ts:21 | 15 MB | Editor uploads | — | code | — | code |
| cms/src/build-config.ts:80, :91 | SEO title suffix with brand | SEO | L | brand | Imm | `brand.names.*` → S4 |
| cms/src/fields.ts:6 | 14 units (copy) | Cost-guide units | L | code | — | `catalogue.work_units` → S3 |
| cms/src/collections/pages.ts:37-38 | rooms, styles | Room and style taxonomy | C | code | Imm | code (CMS schema) |
| cms/src/collections/support.ts:62-92; pages.ts:105-214 | homepage, **cities**, **localities**, articles | Content | C | **CMS** (runtime) | Imm | already data (cities: source for `catalogue.cities`) |

## 24. `infra`

| Where | Value | Controls | Kind | Today | Effect | Key → slice |
|---|---|---|---|---|---|---|
| infra/terraform/envs/*/terraform.tfvars.example:3-9 | domain, mail domain, alarm and finance emails, staff domains | DNS, SES, SSO | — | tfvars | — | deployment config (stays) |
| infra/terraform/envs/prod/main.tf:26, :54 | `brand.example`, ap-south-1 | Domain, data residency (privacy text says Mumbai) | S | tf | — | deployment config |
| infra/terraform/modules/platform/main.tf:256-306 | OTP sender, Google SSO, MFA, SES, `no-reply@${mail_domain}` | Staff IdP, email | security | tf | — | deployment config; `brand.email.from_address` must be within `mail_domain` (S4 validation) |
| infra/local/mock-idp.json; docker-compose.yml:4 | local staff; project name | Local | — | — | — | — |

---

## 25. Already configurable (to reuse, not rebuild)

| Mechanism | Table | Routes, permission | Dated | Audited | Two-person | Plan |
|---|---|---|---|---|---|---|
| Commission, platform fee (scoped) | `pricing_rules` | `/admin/pricing/rules`, `pricing:read`/`pricing:manage` | Yes, append-only | Yes | No | Rows move onto the register keeping ids; routes kept as wrappers (S2) |
| GST per HSN/SAC | `tax_rates` | `/admin/pricing/tax-rates` | Yes | Yes | No | Same (S2); slabs from `tax.gst.allowed_rates_bps` |
| Trade tier discounts | `trade_tiers` | `/admin/pricing/trade-tiers` | Yes | Yes | No | Same (S2) |
| Volume rules | `pricing_trade_volume_rules` | `/admin/pricing/trade-volume-rules` | Yes | Yes | No | Same (S2); window from `pricing.trade.volume_window_days` |
| Rate cards and rates | `pricing_rate_cards`, `pricing_rates` | `/admin/pricing/rate-cards…`, org routes | Rates yes | Yes | No | **Stay** (per-owner price data, not settings); console links them |
| Promotions and coupons | `pricing_promotions`, `pricing_redemptions` | `/admin/pricing/promotions`, `promotions:manage` | Time windows | Yes | No | **Stay** (campaign data) |
| Market-rate settings | `pricing_market_rate_settings` | `PUT /admin/pricing/market-rates/settings` | No | Yes | No | Fold into register (S3) |
| Growth programme | `growth_settings` (versioned) | `/admin/growth/settings`, `growth:manage` | Versions pinned | Yes | No | Fold into register; referrals pin the row id (S3) |
| AI purposes | `ai_purpose_settings` | `/admin/ai/purposes`, `ai:manage` | No | Yes | No | **Stay** (per purpose, with usage); console links |
| Vehicle bands | `logistics_vehicle_bands` | `/admin/logistics/vehicle-bands` | No | Yes | No | Fold in (S3) |
| Holidays | `logistics_holidays` | `/admin/logistics/holidays/:date` | It is a calendar | Yes | No | **Stay** |
| Parcel defaults | `logistics_parcel_defaults` | `/admin/logistics/parcel-defaults` | No | Yes | No | **Stay** (per category data) |
| Trades and s.9(5) reading | `network_trades` | `/admin/network/trades`, `network:trades:classify` | **No** (changes who owes GST at once) | Yes | No | Stay; the classification gains `effective_from` (S2, open question Q12) |
| Working hours, time off | `scheduling_hours`, `scheduling_time_off` | org and admin routes | — | Yes | No | **Stay** |
| Templates (messages, plans, contracts, checklists, macros, BOQs) | `templates`, `template_versions` | `/v1/platform/templates` | Versions | Yes | Publish step | **Stay**; gain `{{settings.*}}` variables (S3) |
| CMS content (homepage, cities, localities, pages) | Payload | CMS admin | Drafts | Payload | — | **Stay**; policy bodies move here (S4) |
| DLT / WhatsApp template ids | `provider_templates` (comms) | `POST /admin/provider-templates` | — | Yes | — | **Stay** |
| Env business values | — | `INTENT_TTL_MINUTES`, `BANK_TRANSFER_WINDOW_HOURS`, `FREIGHT_MARGIN_BPS`, `*_ALERT_EMAILS` | No | No | No | Become settings (S2, S3) |

---

## 26. Defects found on the way

Fix in the slice named; none of these is changed by this survey.

| # | Defect | Where | Fix (slice) |
|---|---|---|---|
| 1 | Allowed GST rates are the pre-22 Sept 2025 slabs: 40%, 3% and 0.25% cannot be entered | `core-api/pricing/routes.ts:23`; `apps/ops/src/lib/pricing.ts:14` | `tax.gst.allowed_rates_bps` from the first pack, checked by a CA (S2) |
| 2 | Seller Hub says TCS is 1%; the code deducts 0.5% | `apps/seller/src/app/(hub)/gst/page.tsx:214` | Copy reads `tax.gst_tcs.rate_bps` (S2); a one-line fix can go first |
| 3 | GST is computed in the browser apps | `apps/web/src/lib/storefront/buy-box.ts:85-96`; `apps/seller/src/lib/format.ts:45-48` | Server answers tax per line (S2; D33 §6: the browser never computes tax) |
| 4 | Contract text has the 7-day auto-release written in at seed time; it will not follow a change | `templates/seeds-documents.ts:79` | Template variable (S3) |
| 5 | GST state codes in four tables and two GSTIN regexes | `pricing/gst-states.ts`, `identity/addresses.ts`, `{seller,web}/lib/gst-fill.ts:74`; `gst/routes.ts:9`, `network/rules.ts:47` | One list in `@platform/kernel` (S2, code). **Done by R3-14** (adaptability.md §4.1): the list is the statutory, dated setting `tax.gst.states` with its snapshot `@platform/contracts/gst-states`; a source scan (`packages/contracts/test/gst-states-source.test.ts`) refuses a new copy. The GSTIN pattern's copies are a format, not the list, and remain |
| 6 | `MAX_SHARES = 20` with a comment saying "ten sellers" | `payments/holds/intents.ts:80` | Comment (S3 tidy) |
| 7 | Intent TTL default in two places, kept equal to `POLICY_FACTS` by hand | `payments/config.ts:34-39`, `services.ts:29` | `checkout.payment_window_minutes`, sent as `expiresAt` (S3) |
| 8 | Package prices always computed as a registered, intra-state supply | `catalogue/package-pricing.ts:86-88` | Check with the CA; out of scope here |
| 9 | Privacy page hard-codes 48 h / 30 days while terms read `POLICY_FACTS` | `apps/web/src/lib/policies/privacy.tsx:177` | Settings in policy bodies (S4) |
| 10 | `brand.assets` and `brand.theme.fonts` are unused; logos are a CSS mark and static icons | `packages/brand-config/src/index.ts:13`; app layouts | Logos from `brand.assets.*` (S4) |
| 11 | Freight margin is an env var: changing it is a restart with no audit or date | `core-api/config.ts:74` | `fees.freight.margin_bps` (S2) |

## 27. Duplicates that the settings remove

| Value | Copies | Where |
|---|---|---|
| ₹50,000 e-way bill | 1 rule + 12 copy | pricing/eway.ts; logistics/shipments.ts; ops (6); seller (4); web (1) |
| 194-O ₹5 lakh | 2 rules + 5 copy | core-api compute.ts; payments breakdown.ts; ops (3); seller (1); reason enum |
| Sample cap 5, sample price ₹5,000 | 2 + 3 | core-api; web samples.ts; seller samples.ts, messages.ts, offers page |
| 7-day release / return | 2 rules + copy | commerce rules.ts; `POLICY_FACTS`; web, seller, ops copy |
| Budget bands ₹1–15 lakh | 2 | crm/rules.ts; ops crm.ts |
| Quantity max 100,000 | 4 CHECKs + app copies | commerce schema; web, ops, seller |
| SLAs | 9 mirrored | `apps/ops/src/lib/slas.ts` |
| IST offset | ~30 | kernel, core-api (12 files), payments (5), web, ops, seller |
| `en-IN` formatter | ~85 uses, 4 own `rupees()` | apps' `lib/format.ts`, templating |
| Brand primary colour | 1 outside brand-config | the seller layout |

## 28. What stays code, and why

D33 §6: "it does not make every constant configurable". These stay code, each with one definition:

| What | Why |
|---|---|
| Indian time zone, the April–March financial year, INR in paise, `en-IN` formatting, Indian PIN, phone, PAN, GSTIN and state formats | GST and TDS make the product India-only; a setting would invite an invalid combination. One definition each in `@platform/kernel` (the duplicates in §27 go). Open question Q5 if a non-Indian buyer appears |
| Rounding (half-up to the paisa), the CGST/SGST split, the s.9(5) and TCS applicability rules, the HSN lookup order, TDS quarters | Engines are code, their parameters are data (D33 §3.8); a new kind of calculation is a release |
| State machines (who may cancel, return or claim when), the two-person release rule | Control flow with tests and audit; their numbers are settings |
| Security values: OTP length, attempts, TTL; session lengths; step-up; pickup-code length and attempts; rate limits | A wrong value locks every user out or opens abuse; reviewed in code (ADR-0017). Open question Q8 |
| Upload byte limits, image variants, PDF page size, sweep intervals, retry and backoff schedules, batch and page sizes | Technical; tied to infra limits |
| Search relevance tuning, BOQ match weights, buy-box ordering | Engine tuning, changed with tests; buy-box order is a published ranking policy (a policy change is a review) |
| Domains, providers and credentials, staff IdP and MFA, SES identities, AWS region | Deployment config (env, Terraform), not business settings |
| Hard bounds (e.g. quantity ≤ 10,000,000, quota ≤ 100,000) | The registry's `min`/`max`; a setting may move within them, never past them; DB CHECKs move to these bounds |
| Privacy notice text, DPDP consent purposes, background-check notice | Legal text recorded with consents; a new version is a legal review |
