# Price variation and price watch — design (TP-07)

| | |
|---|---|
| **Status** | v1.0, 2026-11-26: designed on `feat/TP-07-price-variation` against the defaults in §7 and §10 (migration core-api `0222_price_watch`); light checks only, waits for the lane's batch gate |
| **Plan task** | TP-07 (`PRODUCT_PLAN.md` Phase FN, pain-point rank 8) |
| **Inputs** | `market-pain-points.md` C4 (TMT from ₹57,000 to ₹46,000 a tonne in three months of 2025; cement moved ₹30–35 a bag with the GST cut; "no escalation clause in a customer contract", "no price history or alert for a material"), D3 (dealers' price volatility), H4 (cost overruns); `materials-orders.md` (order lines, frozen prices, C2); `price-levels.md` (sellers' slabs; separate); `milestones.md` M7 and §5a (a change is a new contract version both sign; a Projects note, not in this tree); `rate-agreements.md` (agreed rates with suppliers); `platform-mode.md` §6 (a contract term ships off, `reviewFirst`) |
| **Deployable** | `services/core-api` module `commerce` (the price index from the platform's own orders, watches and alerts, the weekly sweep, and the price-variation term on a contracted project, beside the project's materials list, reading the project through Commerce's `project` port); `packages/kernel` (id prefixes); `packages/contracts`; `apps/web` (a product's price history and "watch the price", the account's price watch, the customer's variation term); Pro, the Projects product's app, not in this tree (the vendor proposes a term and reads the variation) |

---

## 1. Purpose and boundary

Steel and cement prices swing while a renovation's contract is fixed. A contractor either pads the
quote or loses money; a homeowner either overpays or meets a demand to "pay more for steel" with no
way to check it. TP-07 gives both sides the same figure, from the platform's own orders:

1. **A price index** per product variant and city: the median price paid per unit, before GST,
   week by week, from paid orders on the platform, shown only with enough orders and buyers that
   no single sale can be read back.
2. **Price watch**: a signed-in person watches a variant (from its product page, or a BOQ row's
   chosen product) and is alerted when its index moves by more than their threshold.
3. **A price-variation term**, optional, on a contracted project: named lines (steel, cement) with
   a base price, a quantity and a band (±5% by default). While the index stays inside the band the
   price is fixed; outside it, the variation (the part beyond the band's edge × the quantity) is
   worked out for both to see. It moves no money: the vendor raises it as a change request both
   sign (milestones.md M7).

**In this product.** The price index and price watch (1 and 2) are Materials'. The
price-variation term (3) is a link between the two products of the platform (E-D10 in
[editions.md](editions.md)): it needs a contracted project, which only the Projects product has.
Here its routes answer `FEATURE_OFF`, the project home and Pro pages of §7 are not part of this
product, and `commerce_price_terms` stays empty (E3). The parts on the term below are the design as
built for when the Projects product is added and the edition is Combined.

It does **not**: read public indices (a later adapter, §10 Q2); change any seller's prices or any
order (price levels and rate agreements stay as they are); touch quote comparison or the fair-price
band (TP-02); move money (a variation is paid only through a signed change); notify by SMS or
WhatsApp (alerts are in the app; a message channel is a later step).

| # | Invariant |
|---|---|
| W1 | An index point is the median of per-order unit prices (taxable value ÷ quantity, half-up to the paisa) of paid, not-cancelled orders in that ISO week (IST) for the variant in the city; it is shown only with at least `min_orders` orders from at least `min_buyers` buyers and `min_sellers` sellers; a withheld point carries no price |
| W2 | A watch is its owner's alone (another person's is 404); at most `max_watches` live per person; its baseline is the index when made (or the latest point since) |
| W3 | The sweep alerts once per move: when the latest shown point differs from the baseline by at least the threshold, one alert is written and the baseline becomes that point; a second run of the same week writes nothing (unique watch and week) |
| V1 | A term belongs to one contracted project and is proposed by its contracted vendor, agreed or declined by its customer; once agreed it is never edited (a new term replaces it, agreed again) |
| V2 | A line's variation is 0 while the index is within ±band of its base; outside, it is (index − nearest band edge) × quantity, signed: positive owed to the vendor, negative owed to the customer; never larger in size than (index − base) × quantity (property tests) |
| V3 | The term and its variation move no money; the switch is a contract term and ships **off** in both modes until the owner's lawyer reviews it (platform-mode.md M6) |

## 2. Data model (`core_api`, migration `0222_price_watch`)

- **`commerce_price_watches`** (`pwt_`): `id`, `user_id`, `variant_id`, `city`, `threshold_bps`
  (100–5000), `baseline_paise` (null until a point is shown), `baseline_week`, `label` (the BOQ
  row or the person's own words, ≤ 120), `status` (`active` · `stopped`), `created_at`,
  `stopped_at`, `checked_at`. Unique (`user_id`, `variant_id`, `city`) where active.
- **`commerce_price_alerts`** (`pwa_`): `id`, `watch_id`, `user_id`, `week` (`YYYY-Www`),
  `from_paise`, `to_paise`, `change_bps` (signed), `created_at`, `read_at`. Unique (`watch_id`,
  `week`) (W3).
- **`commerce_price_terms`** (`ppt_`): `id`, `project_id`, `vendor_org_id`, `lines` (jsonb:
  `label`, `variantId`, `quantity`, `unit`, `basePaise`), `band_bps` (0–2000), `status`
  (`proposed` · `agreed` · `declined` · `withdrawn` · `replaced`), `proposed_by`, `proposed_at`,
  `decided_by`, `decided_at`. One `proposed` and one `agreed` per project (partial unique indexes).

## 3. Rules (pure)

`price-watch-rules.ts`: `unitPricePaise(line)`, `isoWeekIst(at)`, `indexPoints(observations,
limits)` (W1), `median` (half-up), `watchMove(baseline, latest, thresholdBps)` (W3).
`price-term-rules.ts`: `variationOf(line, indexPaise, bandBps)` (V2), `termProblems(lines, band)`.

## 4. API

| Route | Auth | What |
|---|---|---|
| `GET /v1/commerce/price-history?variantId=&city=&weeks=` | signed-in | Up to 104 weeks of points (W1) |
| `GET` · `POST /v1/price-watches` | signed-in | The person's watches with their latest point; watch `{ variantId, city, thresholdBps, label? }` (409 `WATCH_LIMIT`, `WATCH_EXISTS`) |
| `POST /v1/price-watches/:id/stop` | signed-in, own | Stops it |
| `GET /v1/price-watches/alerts` · `POST …/alerts/:id/read` | signed-in, own | Alerts, newest first |
| `GET /v1/projects/:id/price-term` · `POST …/price-term/agree` · `…/decline` | signed-in, the project's customer | The term with each line's index and variation (V2) |
| `GET` · `POST /v1/orgs/:orgId/projects/:id/price-term` · `POST …/withdraw` | `org:projects:read` · `org:projects:manage`, org-scoped, contracted vendor | Propose `{ lines, bandBps }` (409 `PRICE_TERMS_OFF`, `TERM_OPEN`; 422 `TERM_INVALID`) |

## 5. Events

None. Alerts are rows the app reads; nothing outside core-api acts on them.

## 6. Settings

| Key | Default | |
|---|---|---|
| `commerce.price_watch.enabled` | on (both modes) | Feature: index, watches, alerts |
| `commerce.price_watch.min_orders` · `min_buyers` · `min_sellers` | 3 · 2 · 2 | W1 |
| `commerce.price_watch.max_watches` | 50 | Per person |
| `commerce.price_watch.default_threshold_bps` | 500 | A new watch's threshold |
| `commerce.price_variation.enabled` | **off** (both modes, `reviewFirst`) | V3 |
| `commerce.price_variation.default_band_bps` | 500 | A new term's band |

## 7. Screens

- **Web** (en, hi, kn): the product page's "Price history" (the last points, or "not enough
  orders yet") and "Watch the price"; the account's **Price watch** page (watches, alerts, stop);
  the project home's **Price variation** (the term, each line's base, index, band and variation;
  agree or decline a proposed term).
- **Pro** (Projects only): the project's **Price variation** page: propose lines and band; read
  the variation.

## 8. Tests

Pure: index points (property: the median lies between the min and max; withheld below the sample
floors), `watchMove`, `variationOf` (properties of V2). Postgres: the index from paid orders and
withheld points; a watch, a sweep alert once per week, another person's watch 404; a term proposed,
agreed, its variation, refusals (not the vendor, not contracted, switched off). Web and Pro: the
forms' readers and the words in three languages.

## 9. Left, and for the owner

- Public indices (the steel ministry's JPC weekly prices, the wholesale price index) as an index
  source: an adapter per deployment, next version.
- A BOQ row is watched through its chosen product (the watch's label names the row); a "watch"
  link on the BOQ page itself is not built, nor an Ops view of the index.
- The product page links to the account's price watch (`/account/price-watch?variant=`), which shows
  the history and the watch form; the product page itself shows no chart.
- Messages for alerts (WhatsApp, SMS) through Comms.
- Turning a variation into the change request in one click (today the vendor proposes the change
  and cites the figure).

## 10. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| Q1 | What the index is | **The median paid unit price before GST, weekly, per variant and city**, from the platform's own orders: the plan says "from the platform's own orders"; a median resists one odd order; GST rates change by law (the 2025 cement cut) and would read as a price move |
| Q2 | Public indices | **Not built**; no reliable API, and the plan names the platform's data |
| Q3 | Privacy of a seller's prices | **Sample floors** (3 orders, 2 buyers, 2 sellers) so no point is one sale; the same idea as the market rates of the Projects product (K2) |
| Q4 | Who watches | **People, for themselves**; a business member's watch is their own. Business-wide watch lists wait for demand |
| Q5 | Alert channel | **In the app** (an alerts list); messages are a later step |
| Q6 | The variation's formula | **Beyond the band's edge × quantity** (the band is a fixed-price zone, the excess is shared out as a change), signed both ways so a fall in price benefits the customer |
| Q7 | Money | **None moves**: a variation is paid only through a change request both sign (M7) |
| Q9 | Which module keeps the term | **Commerce**, beside the project's materials list and orders: it already reads the project (customer, contracted vendor, state) through its `project` port and owns the index, so no new port between modules is needed |
| Q8 | Default | **Off** (`reviewFirst`) in both modes until the lawyer reviews the term (market-pain-points.md §8) |
