# Sponsored placement — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-25 (built in R3-05; see "Built" below) |
| **Plan task** | R3-05 |
| **Inputs** | R3 plan W5, §4, D32 (sellers only at first; per click; second price; at most 2 per page; minimum bid ₹2; monthly invoice deducted from payouts); R1 plan §5.9 (advertising rows); Consumer Protection (E-Commerce) Rules 2020 r.5(3)(e) and the CCPA's dark-pattern guidelines (disguised advertisement), ASCI code ch. I (an ad is recognisable as one); CGST Act s.31 and Rule 46 (the invoice), SAC 998365 (internet advertising space), 18% GST; `search.md` (the query), `payments-ledger.md` (releases, payouts, chart), `invoices-and-tax.md` (series), `seller-hub.md`, `compliance.md` K4 (the ranking page) |
| **Deployable** | `services/core-api` module `ads` (campaigns, bids, budgets, clicks, monthly statements; migrations 0128 and 0130); `services/search` (the auction and its sponsored slots); `services/payments` (the ad invoice, its recovery from payouts; migration 0028); `apps/web` (labelled slots, the click route, the ranking page); `apps/seller` (campaigns, ad invoices); `apps/ops` (review, suspend) |

---

## 1. Purpose and boundary

A seller pays to show a product it sells above the results of a search, a category page or a collection, labelled "Sponsored". It bids per click on **keywords** and **categories**; a page's slots go by a **second-price auction** among the bids that match the page, for products that clear a **relevance floor**. A click is charged once, within the campaign's **daily budget**; the month's counted clicks become {Brand}'s **tax invoice** to the seller (18% GST), which Payments **recovers from the seller's next payouts**.

It does **not**:
- change the order of the organic results, the buy box or reviews (search and Commerce, unchanged);
- let vendors advertise (D32: sellers only; vendors later);
- target a person, use personal data to choose an ad, or keep IP addresses (only a keyed hash for de-duplication, §2);
- give a seller a slot in the buy box: the click lands on the product page, where offers rank as always (D-R3-05-2).

| # | Invariant |
|---|---|
| A1 | A sponsored result is always labelled: Search answers sponsored results in their own list (`sponsored`), never among `hits`; the storefront renders each with the word "Sponsored" and `rel="sponsored"`. **Never more than 2 per page** (`MAX_SPONSORED`), counted in Search's auction and again where the storefront renders them |
| A2 | Only a seller advertises, only products it offers (its own offers name them), only after Ops approved the campaign; Ops may suspend one at once |
| A3 | Money in integer paise. A bid is at least ₹2 (`MIN_BID_PAISE` = 200) and at most ₹1,000; a daily budget at least the campaign's highest bid and at most ₹1,00,000 |
| A4 | Second price: the bids that match the page are ranked by bid, then relevance; each seller's best only (one slot per seller); the winner in slot *k* pays the bid ranked *k + 1*, at least ₹2 and never more than its own bid |
| A5 | Relevance floor: a sponsored product is a result the page's own query finds (its words, category and every filter), and with words its score is at least half the best organic result's (`RELEVANCE_FLOOR_BPS` = 5000) |
| A6 | A click is charged at most once per impression, and once per shopper per ad per IST day; bots (crawler agents or none), clicks the shopper did not navigate to from our pages, stale or forged tokens and shoppers past 20 charged clicks a day are logged and never charged; a campaign is charged at most 5 clicks a day from one network (an IPv4 /24, an IPv6 /48; D-R3-05-19). A shopper is the address the services believe (R1-52's trusted-proxy rule), never one the request names, and never the agent |
| A7 | **Spend never exceeds the day's budget**, under any number of concurrent clicks: a click is charged only by one conditional update of the campaign's day row (`spent + price ≤ budget`), which a CHECK also holds |
| A8 | The month's ad invoice for a seller is the sum of its counted clicks' prices (taxable) with 18% GST, once per seller and IST month; Payments issues it as {Brand}'s tax invoice |
| A9 | Recovery: each release of a seller's aggregator hold deducts the seller's open ad invoices, oldest first, up to the payout; the payout is the vendor's net less the deduction; an invoice's recoveries never exceed its total and sum to it once recovered; `ads_receivable` for the seller equals its open invoices' outstanding |

## 2. Data model

Migration `0128_ads` (core-api):

**`ads_campaigns`** — id `adc_…`; `seller_org_id`; `name` (3–80); `status` (§3); `offer_ids` text[] (1–20 of the seller's offers) and `product_ids` text[] (their products, resolved when saved); `daily_budget_paise` bigint; `starts_on`, `ends_on` (IST dates `YYYY-MM-DD`, end optional); `review_note`, `reviewed_by`, `reviewed_at`; `suspended_reason`; `version`; `created_by`, `created_at`, `updated_at`. Index `(seller_org_id, status)`, `(status)`. CHECK: status in the list, budget between the bounds, end on or after start, 1–20 offers.

**`ads_bids`** — id `adb_…`; `campaign_id`; `kind` (`keyword` | `category`); `target` (a keyword in its normal form: lower-case words of letters and digits joined by one space, 2–40 characters; or a category id `cat_…`); `bid_paise` bigint (A3). Unique `(campaign_id, kind, target)`. At most 20 keywords and 10 categories a campaign.

**`ads_campaign_days`** — `(campaign_id, day)` primary key, `day` the IST date; `budget_paise` (the budget in force for the day, taken from the campaign at its first click and raised or lowered with it, never below what is spent); `spent_paise`, `clicks`. CHECK `0 ≤ spent_paise ≤ budget_paise` (A7).

**`ads_clicks`** — id `adk_…`; `impression_id` (the token's random id); `campaign_id`, `bid_id`, `seller_org_id`, `product_id`; `placement` (`search` | `category` | `collection`); `day`; `outcome` (`counted` | `duplicate` | `bot` | `budget` | `inactive` | `stale` | `limit` | `network_limit` | `void`; the last two from migration 0130); `price_paise` (charged: the auction's price when counted, and kept when Ops voids it; 0 otherwise); `auction_paise` (the token's price); `visit_key` (HMAC of the shopper's address, an IPv6 one by its /64, with the campaign, product and day: never the address itself); `visitor_day_key` (the same without the campaign and product); `network_key` (0130: an HMAC of the shopper's network, an IPv4 /24 or an IPv6 /48, with the day; null on older rows); `impression_at`, `clicked_at`. A unique index on `impression_id` (one row per impression: its first click decides, a replay writes none) and a partial unique one on `visit_key` where counted (A6); index `(seller_org_id, day)` where counted, `(campaign_id, day)`, `(visitor_day_key)`, `(campaign_id, network_key)` where counted or void (0130).

**`ads_statements`** — id `adi_…`; `seller_org_id`; `month` (`YYYY-MM`, IST); `clicks`; `taxable_paise`, `gst_paise`, `total_paise`; `lines` jsonb (per campaign: id, name, clicks, taxable); `status` (`pending` → `issued`); `invoice_id`, `invoice_number` (Payments'); `issued_at`, `created_at`. Unique `(seller_org_id, month)`; CHECK total = taxable + GST, taxable > 0.

No personal data: the seller's organisation, product ids and keyed hashes only.

Migration `0028_ad_invoices` (payments):

**`ad_invoices`** — id `adv_…`; `statement_ref` (core-api's `adi_…`, unique: one per statement); `payee_ref` (the seller's organisation); `month`; `clicks`; `taxable_paise`, `gst_paise`, `total_paise`; `invoice_id` (the tax invoice); `entry_id` (its posting); `recovered_paise` (default 0); `status` (`open` | `recovered`); `created_at`, `updated_at`. CHECK `0 ≤ recovered ≤ total`, `total = taxable + gst`, `status = 'recovered'` exactly when recovered = total. Index `(payee_ref, status, created_at)`.

**`ad_recoveries`** — id `adx_…`; `ad_invoice_id`; `hold_id` (the release it came out of; its payout is the hold's); `amount_paise` > 0; `entry_id`; `created_at`. Unique `(ad_invoice_id, hold_id)`.

The ledger's chart **v3** adds `ads_receivable` (asset, payee parties) and `advertising_revenue` (revenue).

## 3. State machines

**Campaign** (`AD_CAMPAIGN`):

| From | To | Trigger | Who |
|---|---|---|---|
| draft | review | `submit` | the seller's owner (`org:offers:manage`) |
| review | active | `approve` | Ops (`ads:manage`), with a note |
| review | draft | `reject` | Ops, with a note the seller sees |
| active | paused | `pause` | the seller |
| paused | active | `resume` | the seller (no new review: its targets are frozen) |
| active, paused | suspended | `suspend` | Ops, with a reason |
| suspended | paused | `reinstate` | Ops; the seller resumes it |
| draft, review, active, paused, suspended | ended | `end` | the seller or Ops |

An approved campaign's offers and targets are frozen (D-R3-05-4): only its name, daily budget, bid amounts and end date change, and in draft everything does. Any other move is 409 `INVALID_TRANSITION`; a changed version is 409 `STALE`. A campaign **serves** while `active`, between its start and end (IST days), with its day's remaining budget at least ₹2.

**Click outcomes** are terminal: a click row never changes after it is written, except that Ops' void of a campaign's day turns its `counted` clicks `void` (§5).

**Statement**: `pending` (written with its lines) → `issued` (Payments answered). **Ad invoice** (Payments): `open` → `recovered`.

## 4. The auction (Search)

On the **first page** of `GET /v1/search/products` (search and category pages) and on `GET /v1/search/sponsored` (collections), when ads are on (`ADS_CLICK_KEY` set):

1. **Bids.** The live bids from core-api (`GET /internal/ads/live-bids`), held 15 seconds and kept through an outage for up to 5 minutes (then none: ads go, search stays).
2. **Matching.** A keyword bid matches a page with words when every word of the keyword is one of the page's words (both in normal form). A category bid matches a product under that category (its category path holds it), on any page that finds the product. Per campaign and product, its highest matching bid.
3. **Relevance floor (A5).** One query for the candidates with the page's own query and filters plus their ids, and one for the best organic score; a candidate the query does not find is out, and with words one scoring under half the best is out.
4. **Ranking and price (A4).** By bid, then score, then campaign id; each seller's best only; up to `MAX_SPONSORED` (2) winners; each pays the next bid in that order (the one ranked after it), at least ₹2, at most its own.
5. **Answer.** `sponsored`: each winner's hit (as `hits` show it) with `adToken`: `<payload>.<mac>`, base64url, the payload `{ v: 1, i: impression id, c: campaign, b: bid, s: seller, p: product, u: slug, k: price paise, t: issued ms, pl: placement }`, the MAC HMAC-SHA256 under `ADS_CLICK_KEY`, which core-api shares. On a collection the products already on the page are excluded (`exclude`).

Nothing about ads can fail a search: any error answers `sponsored: []`.

## 5. Clicks, budgets and invoices (core-api)

**A click** (`GET /api/ads/click` on the storefront, which redirects the shopper to the product at once and then sends `POST /internal/ads/clicks` with its service token, the shopper's agent, whether the shopper navigated to it — `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, `Sec-Fetch-User: ?1`, `Sec-Fetch-Site: same-origin`; a link typed in, bookmarked or opened from another app (`none`, which a page elsewhere can also cause) is not one — and the shopper's X-Forwarded-For as it came): the shopper's address is core-api's `request.ip`, the rightmost hop that is not a private one (R1-52); the route is limited to 30 a minute per shopper. The token is checked (MAC, version, ids, a price at least ₹2) or refused 422 `AD_TOKEN_INVALID` without a row. Then, in one transaction:
- the shopper's advisory lock (a hash of their day key): one shopper's clicks run one at a time, so the day's cap holds across campaigns;
- a replay of an impression already logged answers `duplicate` and writes nothing;
- `stale` when issued more than 30 minutes ago or in the future; `bot` when the agent is a crawler's or missing, or the shopper did not navigate to the click; `inactive` when the campaign does not serve now or the bid is gone;
- the day row is created if missing (budget from the campaign) and **locked**; under the lock `duplicate` if the impression or the visit key was charged (`counted`, or `void` since: §5's void), `limit` if the shopper has 20 charged clicks today, `network_limit` if the campaign has 5 charged clicks today from the shopper's network (`MAX_NETWORK_CLICKS_A_DAY`: the same address's /24, or /48 for IPv6, by its keyed hash);
- the charge is the token's price, capped at the bid's amount now; `UPDATE ads_campaign_days SET spent = spent + price, clicks = clicks + 1 WHERE … AND spent + price <= budget RETURNING` — no row: `budget`; one: `counted`;
- the click row is written with its outcome.

**A budget change** sets today's day row's budget to the new budget, or to what is spent when that is more; it writes the row when the day has none yet, so a click that read the campaign before the change never creates it with the old budget (D-R3-05-22). A change of bids keeps each kept target's bid (its id; its amount changed in place) and deletes only the targets dropped, so a token Search issued before the change is still charged, at most the bid now.

**Statements** find the due months' counted clicks by a range of days (`day ≥` the oldest month's first day and `<` the current month's), which the `(seller_org_id, day)` index serves.

**Monthly statements** (the job `ads.issueDue`, and Finance's `POST /admin/ads/statements/issue`, audited as the job or as the staff member who ran it): a month is due from the 4th IST day of the next (`STATEMENT_GRACE_DAYS` = 3, D-R3-05-20), so clicks still committing at its end and Ops' voids of its days land first; for each due month, each seller with counted clicks and no statement gets one, written under the seller's month lock (the one a void takes): taxable = Σ counted prices, GST = 18% of it rounded half up, its lines per campaign. Then Payments is asked to issue the invoice (`POST /v1/ad-invoices`, idempotent by the statement's id); on its answer the statement is `issued`. A statement Payments did not answer stays `pending` and is sent again by the next run.

**A disputed day** (Ops' `POST /admin/ads/campaigns/{id}/days/{day}/void`, with a reason; D-R3-05-21): under the seller's month lock and then the day row's lock, the campaign's counted clicks that day become `void` (keeping their price, for the record) and the day row's spend and clicks go back to zero; audited `ads.day.voided` with the actor, the day, the clicks, the amount and the reason. Refused 409 `AD_DAY_INVOICED` once the day's month has a statement (the invoice stands); 404 when the campaign had no clicks that day. Voided clicks are never invoiced, but they still count as charged for A6 and the caps: the same visit is a `duplicate`, and they keep their places under the shopper's 20 and the network's 5 that day, so a void gives the budget back without letting the same clicks be charged again.

## 6. The invoice and its recovery (Payments)

`POST /v1/ad-invoices` (`payments:invoice:issue`, service): checks the GST (18% of the taxable, half up), then in one transaction issues {Brand}'s tax invoice of kind `platform_fee` (its series; D-R3-05-6), SAC 998365, "Sponsored placement: N clicks in <month>", to the seller (its GSTIN from its payout account; place of supply its GSTIN's state, else {Brand}'s), and posts **Dr `ads_receivable` (seller) = total; Cr `advertising_revenue` = taxable; Cr `gst_output_fees_payable` = GST**. The same statement again answers the same invoice (200); different amounts are 409 `AD_INVOICE_EXISTS`.

**At release** of a seller's hold held by the aggregator (not an escrow-bank hold, D-R3-05-7), after the breakdown's postings: the seller's open ad invoices are locked oldest first and each takes `min(outstanding, what is left of the vendor's net)`; each is an `ad_recoveries` row and a posting **Dr `vendor_payable` (seller); Cr `ads_receivable` (seller)**; the payout is the net less the deductions (none when they take it all, and the hold is released at once). The release's replay answers the same payout.

`GET /v1/ad-invoices` (`payments:invoice:read`): by `payeeRef` or `statementRefs`, each with its recoveries.

## 7. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/{orgId}/ads/campaigns` | `org:orders:read`, org-scoped, people | The seller's campaigns with bids and today's spend and clicks |
| `POST /v1/orgs/{orgId}/ads/campaigns` | `org:offers:manage`, org-scoped, people | A draft; its offers must be the seller's own (`AD_CAMPAIGN_INVALID`, 422) |
| `PUT /v1/orgs/{orgId}/ads/campaigns/{id}` | `org:offers:manage` | As §3's freeze; `STALE` |
| `POST /v1/orgs/{orgId}/ads/campaigns/{id}/status` | `org:offers:manage` | `submit`, `pause`, `resume`, `end` |
| `GET /v1/orgs/{orgId}/ads/statements` | `org:money:read` | The seller's monthly ad invoices with what was recovered (Payments' answer; null when it is down) |
| `GET /admin/ads/campaigns` | `ads:read`, staff | By status (review first) |
| `POST /admin/ads/campaigns/{id}/review` | `ads:manage`, staff | `approve` or `reject` with a note |
| `POST /admin/ads/campaigns/{id}/status` | `ads:manage`, staff | `suspend` (reason), `reinstate`, `end` |
| `POST /admin/ads/campaigns/{id}/days/{day}/void` | `ads:manage`, staff | §5's void of a disputed day: `{ reason }` (3–500); answers the clicks voided and their amount; 409 `AD_DAY_INVOICED` once its month has a statement |
| `POST /admin/ads/statements/issue` | `ads:invoices:issue`, staff (Finance) | Runs §5's statements now |
| `GET /internal/ads/live-bids` | `catalogue:export`, service | §4's bids (Search's client holds it) |
| `POST /internal/ads/clicks` | `storefront:signals`, service, 30 a minute per shopper | §5 (the storefront's client holds it, with the shopper's X-Forwarded-For) |
| Search `GET /v1/search/products` | public | Gains `sponsored` (page 1) |
| Search `GET /v1/search/sponsored` | public, 240 a minute | The page's sponsored results only, with `exclude` |
| Payments `POST /v1/ad-invoices`, `GET /v1/ad-invoices` | service; service or staff | §6 |

Every route is rate limited and its input checked with zod. New permissions: `ads:read`, `ads:manage` (Ops), `ads:invoices:issue` (Finance). Every change is audited (`ads.campaign.*`, `ads.day.voided`, `ads.statement.written`, `ads.statement.issued`; Payments' `ad_invoice.issued`, `ad_invoice.recovered`).

## 8. Events

None published or consumed. Search reads live bids by polling (15 s), so a suspension or an exhausted budget stops serving within that; the click route refuses the charge at once (A7, `inactive`).

## 9. Failure modes

| Case | Behaviour |
|---|---|
| core-api down for Search's bids | The last bids for 5 minutes, then no sponsored results; search unaffected |
| OpenSearch refuses the candidate queries | No sponsored results on that page |
| A competitor rotating addresses within one network (a /24, a /48, a botnet's neighbours) | At most 5 of that campaign's clicks a day from one network are charged; the rest are `network_limit` (D-R3-05-19). What still gets through is disputed: Ops void the day (§5) |
| A seller disputing a day's clicks | Ops void that campaign's day before its month's statement (written from the 4th of the next month); after it, the invoice stands |
| A click committing at a month's last moment | The statement waits 3 days into the next month (D-R3-05-20), so it is counted where it belongs |
| Concurrent clicks on one campaign | Serialised by the day row's lock; each charged only while `spent + price ≤ budget` (A7) |
| The same click sent twice, or a page reloaded | `duplicate`, not charged; a replay of the same impression writes no second row |
| A shopper naming another address (a leftmost X-Forwarded-For) or rotating their agent | The same shopper: the address is the rightmost hop not ours, and the agent is not part of the key |
| A page elsewhere loading the click link (an image, a frame, a script) | Redirected as any click, logged `bot`, never charged |
| One shopper flooding the click route | Refused 429 by core-api past 30 a minute for that shopper, before a row or a lock; other shoppers' clicks unaffected |
| One shopper clicking two campaigns at once at the day's cap | Serialised by the shopper's advisory lock: one `counted`, the other `limit` |
| A seller changing its budget or bids while shoppers have its tokens | The bids keep their ids: those clicks are charged as usual, at most the bid now |
| A suspended or exhausted campaign still in Search's cache | Shown for up to 15 s; its clicks are `inactive` or `budget`, never charged |
| A forged or edited token | 422, no row |
| Payments down at the month's statement | The statement waits `pending`; the next run sends it again (idempotent) |
| A seller with open ad invoices but no releases | They stay open; Finance sees them (`GET /v1/ad-invoices`); post-v1: collect by payment link (Q2) |
| Two releases of one seller at once | The ad invoices' row locks serialise the deductions; neither takes more than is outstanding |

## 10. Tests

- `services/core-api/test/ads-rules.test.ts` (pure): keyword normal form; the token's MAC and its refusals; bot agents; the shopper's address (IPv4, mapped, IPv6 by /64); the state machine and the freeze; property tests: a statement's taxable is Σ counted prices and its GST 18% half up for any clicks; the budget's ledger of clicks never passes the budget in any order.
- `services/core-api/test/ads.test.ts` (Testcontainers): a seller's campaign from draft to review to active, another seller refused (403/404) and another's offers refused; Ops' review, suspension and reinstatement; live bids only of serving campaigns; clicks counted, de-duplicated by impression and by shopper and day, bots, clicks not navigated to, stale and forged tokens, the shopper's daily cap (also with a spoofed X-Forwarded-For and a rotated agent, and across two campaigns at once); at most 5 counted clicks a campaign a day from one IPv4 /24 or IPv6 /48; the shopper known by the trusted hop, never a spoofed leftmost one or the agent; replays writing no row; the per-shopper limit; a token issued before a budget change still charged; **50 concurrent clicks on one campaign never spend past its budget**, and the spend equals the counted clicks' prices; a budget lowered mid-day, also before the day's first click; the month's statement equals the counted clicks × prices, sent to Payments once, waiting when Payments is down, written only from the 4th of the next month, audited as the staff member or the job that ran it; Ops' void of a day (the clicks `void`, the day's spend back to zero, audited; refused once its month has a statement).
- `services/search/test/sponsored-rules.test.ts` (pure): matching, the floor, one per seller, at most 2, the second price with the ₹2 floor and the cap, a token core-api's test vector accepts.
- `services/search/test/sponsored.test.ts` (OpenSearch): sponsored results answer the page's own query and filters, never more than 2, only on page 1, with words only above the floor; bids unreadable give none.
- `services/payments/test/ad-invoices.test.ts` (Testcontainers): the invoice, its GST and posting; replay and conflict; recovery from two releases, oldest first, the payouts reduced exactly, the invoice recovered and `ads_receivable` back to 0; two releases of one seller at once serialised, neither taking more than is owed; an escrow hold's payout untouched; the day reconciles with the aggregator without a break; the trial balance at 0.
- `apps/web/test/sponsored.test.tsx`: at most 2 rendered, each labelled and `rel="sponsored"`, the click link; the click sent with the shopper's X-Forwarded-For and no address in its body; only the shopper's own navigation from our pages counted (`same-origin`, not `none`); the ranking page explains sponsored results.
- `apps/seller/e2e/ads.spec.ts` (stack with search): a seller writes a campaign in Seller Hub and sends it for review; Ops approves; a shopper's search shows at most 2 results, each labelled "Sponsored"; a click lands on the product and is charged; Ops suspends and the seller's result stops showing.

## 11. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Vendors' ads (pros in search) | Not in R3-05 (D32) |
| Q2 | A seller whose ad invoices are not covered by payouts within a month | Stays open; Finance follows up; collection by payment link post-v1 |
| Q3 | Quality score (bid × relevance) instead of bid order | Bid order with a relevance floor (D32's second price); a quality factor can come later without changing the invoice |
| Q4 | The ranking page's version: the sponsored section is new text | Added under the current version, under legal review with the rest; the owner bumps `policy.ranking.version` when it is reviewed |

## Decisions taken unattended

| # | Decision |
|---|---|
| D-R3-05-1 | The auction runs in Search, which has the query, its filters and its scores; core-api keeps the money (bids, budgets, clicks, statements). A shared key (`ADS_CLICK_KEY`) signs the click token, so a click names an impression Search really served at the price it set |
| D-R3-05-2 | The ad is a product the seller offers; the click lands on the product page, where the buy box ranks offers as always. Ads buy attention, never the buy box |
| D-R3-05-3 | Second price as the next bid in rank order (no increment), floored at ₹2 and capped at the winner's bid; one slot per seller; only the first page carries sponsored results |
| D-R3-05-4 | An approved campaign's targets are frozen (a change of products or keywords would need a new review); its money (budget, bids) and end date stay the seller's to change |
| D-R3-05-5 | De-duplication: once per impression and once per shopper per ad per IST day; shoppers keyed by an HMAC of their address (an IPv6 one by its /64), never stored as such, and never of the agent, which the client chooses (review, D-R3-05-13); at most 20 charged clicks a shopper a day |
| D-R3-05-6 | The ad invoice is {Brand}'s `platform_fee` invoice (its series, its PDF and GSTR-1 path) with SAC 998365 and its own text, rather than a new series |
| D-R3-05-7 | Recovery only from aggregator payouts; an escrow-bank hold's payout is never reduced (bank-escrow.md keeps that money the project's) |
| D-R3-05-8 | The constants of D32 (₹2, 2 per page, 18%) and the floor (50%), the cache (15 s) and the click rules are code constants, not register settings: changing them changes the published ranking page |
| D-R3-05-9 | Clicks reach core-api through the storefront's server under `storefront:signals` (the client it already has), and Search reads bids under `catalogue:export`: no new service clients |
| D-R3-05-10 | The storefront reads its sponsored results from `GET /v1/search/sponsored` for every view, uncached (`no-store`), apart from the cached result page: a token is one impression, so a cached one would be shared between shoppers and their clicks taken as duplicates. The products route still answers `sponsored` on page 1 for other callers |
| D-R3-05-11 | A curated collection (products Ops chose, no rule) shows no sponsored results: it names no category or words a relevance floor could hold to. A smart collection's rule does |
| D-R3-05-12 | A campaign's products are stored aligned with its offers when saved; the live bids keep only the products whose offer is on sale now (active and not taken down) |
| D-R3-05-13 | (Review.) The shopper's address is core-api's `request.ip` from the X-Forwarded-For the storefront forwards as it came (R1-52's trusted private hops: the rightmost hop not ours), never an address in the body or the leftmost hop, which the client writes. The key is the address alone (an IPv6 one by its /64), not the agent: a coarse agent family would still be the client's choice and multiply its tries. Shoppers behind one address (a carrier's NAT) share the cap; that errs toward charging less, never more |
| D-R3-05-14 | (Review.) A campaign's bids are upserted on `(campaign_id, kind, target)`: a kept target keeps its bid id and its amount changes in place; only dropped targets are deleted. A token issued before a budget or bid change is then still charged, at most the bid now, instead of being `inactive` and free |
| D-R3-05-15 | (Review.) The click route counts only the shopper's own top-level navigation from our pages (`Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, `Sec-Fetch-User: ?1`, `Sec-Fetch-Site: same-origin`; not `none` (security review, ADS-2), a link typed in or opened from another app, which a page elsewhere can also cause); anything else, and a browser that sends no Sec-Fetch headers, still lands on the product but is logged `bot` (no new outcome: it is a click no shopper made). The storefront sends `navigated` and core-api decides |
| D-R3-05-16 | (Review.) Flooding: core-api's click route is limited to 30 a minute per shopper (its limit counts `request.ip`, which is now the shopper's), so a flood is refused before it writes a row or takes a lock; the storefront has no limiter of its own (none exists in the app; every service limit already counts the visitor). An impression has one row: a replay answers `duplicate` and writes none (the impression's unique index covers every outcome, changed in R3-05's own migration 0128) |
| D-R3-05-17 | (Review.) The 20-a-day cap is checked under the shopper's transaction-scoped advisory lock (`pg_advisory_xact_lock` on a hash of the day key), taken before the campaign's day row, so two campaigns' clicks at once cannot both pass it; every click takes the two locks in that order |
| D-R3-05-18 | (Review.) The statement run finds due months by a range of days, not `substr(day, 1, 7)`, so the counted clicks' `(seller_org_id, day)` index serves it |
| D-R3-05-19 | (Security review, ADS-1.) A campaign is charged at most 5 clicks an IST day from one network (`MAX_NETWORK_CLICKS_A_DAY`, a code constant as D-R3-05-8's): the shopper's address (the one the per-shopper limits use) by its IPv4 /24 or IPv6 /48, kept only as an HMAC with the day (`network_key`, migration 0130) and counted under the campaign's day row lock. A competitor rotating addresses within one network drains at most that; clicks past it are `network_limit`, never charged. Shoppers behind one carrier's network share it: that errs toward charging less |
| D-R3-05-20 | (Security review, ADS-1, ADS-6.) A month's statement is written from the 4th IST day of the next (`STATEMENT_GRACE_DAYS` = 3), not on the 1st: clicks still committing at the month's end and Ops' voids of its days land before it is invoiced |
| D-R3-05-21 | (Security review, ADS-1.) Ops dispute clicks by voiding a campaign's day (`ads:manage`, with a reason), not single clicks: the day row's spend and clicks are reset with them, so the day stays equal to its counted clicks' prices (A7). A voided click keeps its price (the CHECK allows a price on `counted` and `void` only). The void and the statement run take one advisory lock per seller and month, so a void never lands under a written statement; once the month has one, voids are refused |
| D-R3-05-22 | (Security review, ADS-5.) A budget change upserts today's day row (`budget = greatest(spent, new)`) rather than updating it only when it exists: a click that read the campaign before the change finds the row (or waits for it) and never creates it with the old budget |

## Built

R3-05, 2026-10-25, on `feat/r3-05`:

- **core-api** module `ads` (`rules.ts`, `campaigns.ts`, `clicks.ts`, `statements.ts`, `routes.ts`, `payments.ts`), migration `0128_ads`; Commerce's offers list takes `ids`; the job `ads.statements.issueDue` in `server.ts`; `ADS_CLICK_KEY` in its config. Permissions `ads:read`, `ads:manage` (Ops), `ads:invoices:issue` (Finance) in `@platform/authz` and Identity's roles; id prefixes `adc`, `adb`, `adk`, `adi`, `adv`, `adx`.
- **Search** `sponsored-rules.ts` (the auction, the token) and `sponsored.ts` (bids held 15 s, the sponsor); `query.ts`'s relevance probe; `GET /v1/search/sponsored` (public, on the allow-list) and `sponsored` on the products route's first page; `ADS_CLICK_KEY` in its config.
- **Payments** `ads/ad-invoices.ts`, `routes/ad-invoices.ts`, the release's recovery (`releases.ts`), chart v4 (`ads_receivable`, `advertising_revenue`), migration `0028_ad_invoices`.
- **Storefront** labelled sponsored rows on search, category and smart collection pages (`components/storefront/sponsored.tsx`, `lib/storefront/sponsored.ts`), the click route `/api/ads/click`, and the ranking page's "Sponsored results" section.
- **Seller Hub** `/ads` (campaigns, bids, today's spend, ad invoices); **Ops** `/admin/ads` (review, suspend, reinstate, end).
- Tests as §10; the Playwright spec is `apps/seller/e2e/ads.spec.ts` (it needs the stack with search, and skips without it).
- Local stack: `pnpm db:reset` gives core-api and Search the same `ADS_CLICK_KEY`. In AWS the owner sets one secret for both.

Security review fixes, 2026-10-26, on `fix/r3-11-ads`: the per-network cap and `network_key` (migration `0130_ads_click_networks`, outcomes `network_limit` and `void`), the statements' grace days, Ops' void of a disputed day (`POST /admin/ads/campaigns/{id}/days/{day}/void`), the budget change's upsert of today's row, the statement run audited as its staff member, and the storefront counting `same-origin` navigation only (D-R3-05-15, D-R3-05-19 to D-R3-05-22).
