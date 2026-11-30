# Restock suggestions and draft purchases

**Status:** built (plan TD-22, 2026-11-19); waits for the batch gate. Source: the
[direct-procurement roadmap](procurement-roadmap.md) row TD-22 ("show sales window, stock,
reservations, open replenishments, lead time and safety-stock assumptions; handle returns,
seasonal/one-off projects and sparse history; buyer can edit a draft upstream order; never
silently purchase; deterministic calculation first") and the owner's decision of 2026-11-11 (product
plan §4, "Conditional rows decided": the deterministic calculation only, no AI forecasting; drafts
a person edits and places; switched on per supplier, off by default; every number a setting;
English first). It reads TD-08's supplier stock ([offers.md](offers.md) §3, §3.1: tracked on
hand, checkout holds, the append-only movement log) and TD-21's units on the way
([branch-transfers.md](branch-transfers.md)), and sits beside TD-18's statements and performance
([supplier-statements.md](supplier-statements.md)) in Seller Hub.

## 1. Purpose and boundary

A tile supplier sells about two boxes a day of grey 600 × 600 tiles from its Hosur Road warehouse.
Its distributor takes a week to deliver. Today 20 boxes are on the shelf, 4 of them held for
orders being paid for, and nothing is on the way. Seller Hub's low-stock alert fires only at a
fixed number the supplier typed once; nothing says "at this rate you run out in 8 days, a
delivery takes 7, order 40 now", and nothing remembers what was ordered.

TD-22 gives a supplier, per product at an address:

- a **suggestion**: how many units to order now, worked out from its own sales, stock, holds and
  what is already coming, by a fixed formula (§2 R3); and
- its **explanation**: every figure the number was computed from, and when nothing is suggested,
  why (enough stock, too little history, too few sales).

and a **draft purchase**: a list of products and units a person starts from the suggestions,
edits, and marks **placed** once they have ordered from their own supplier. Nothing is bought,
paid for, sent to anyone or moved in stock by this feature. A placed draft counts as "already
coming" in the next suggestion until the person closes it.

It does **not**: forecast with AI or any learned model; place an order with anyone (the person
orders by phone, their own purchase order, or the marketplace's upstream catalogue,
[supply-chain.md](supply-chain.md) S9, as before); change stock (goods that arrive are recorded
with TD-08's "received" adjustment as before); change the low-stock alert (offers.md O7).

**What was already there** (verified 2026-11-19 on `feat/TD-18-supplier-statements` `9eb36606`):
tracked on hand and checkout holds per offer; the movement log with `sold` (checkout and counter
sales) and `restocked` (returns and cancelled orders) movements, each with its time; a per-offer
low-stock threshold and alert; TD-21's transfers in transit; a dealer's upstream catalogue. There
was **no** suggestion path: no route, table or screen computed a quantity to order, and nothing
recorded an order placed with an outside supplier.

| # | Invariant |
|---|---|
| RS1 | A suggestion is a pure function of the figures shown with it: the same figures and settings always give the same number, and the explanation carries every one of them |
| RS2 | Nothing is ever purchased, sent or moved in stock: a draft is a record; placing it changes only its state |
| RS3 | Nothing is suggested for a product without the least history its supplier's settings ask for |
| RS4 | A supplier sees only its own offers, sales and drafts; another's draft or offer is absent (404) |
| RS5 | A draft keeps, per line, the figures it was suggested from, as they were when the line was added |
| RS6 | Off by default: until switched on for a supplier nothing is suggested and no draft is started |

## 2. Decisions

| # | Decision |
|---|---|
| R1 | **Per offer.** A suggestion is for one of the supplier's offers with tracked stock (a product at an address, or its city-wide row): that is where on hand, holds and movements are kept. Untracked offers have no figures and are left out. |
| R2 | **Sales are the movement log's.** Units sold in the window are the offer's `sold` movements (marketplace checkouts and counter sales alike); units back on the shelf are its `restocked` movements (returns, cancelled orders, counter returns). **Net sales = sold − returned**, never below 0. Transfers, counts, receipts and damage are not sales. Days are India's (Asia/Kolkata). |
| R3 | **The formula** (whole units, integer arithmetic, rounding up). With `days` the days counted (the window, or the offer's history when shorter, less a one-off day, R5), `net` the net sales over them, `lead` the lead time, `safety` the safety days and `cover` the cover days: **safety stock** = ⌈net × safety ÷ days⌉; **reorder point** = ⌈net × lead ÷ days⌉ + safety stock; **order up to** = ⌈net × (lead + cover) ÷ days⌉ + safety stock; **position** = on hand − held + coming; **suggested** = order up to − position when position ≤ reorder point, else 0. |
| R4 | **Coming (open replenishments).** Units of TD-21 transfers in transit to this offer, plus this offer's units on the supplier's **placed** drafts placed within `placed_counts_days`. Units on drafts not yet placed are shown ("on a draft") and not counted, so the person sees a product is already being drafted. |
| R5 | **One-off days.** When one day's sales are more than `one_off_share_pct` of the window's (a project's bulk order), that day is left out of the rate: its units and the day itself. The explanation names the day and its units. Units that came back in the window are set against the left-out day's units first, so a project's order returned or cancelled on a later day does not wipe out the everyday sales (review, 2026-11-19). 100 never leaves a day out. |
| R6 | **Too little to go on.** Nothing is suggested, and the explanation says which, when the offer's history (days since its first stock movement) is under `min_history_days` (`no_history`), when no unit sold in the window (`no_sales`), or when it sold on fewer than `min_sale_days` different days (`sparse`). |
| R7 | **Seasons.** No seasonal factor is applied (that would be a forecast). The explanation shows the net sales of the window before this one beside this window's, so a person sees a rise or fall and edits the draft; the window's length is the supplier's setting. |
| R8 | **A draft.** A person starts a draft from chosen offers and units (the page offers each suggestion's number). core-api works the suggestion out again at that moment and keeps it and its figures on the line (RS5) beside the person's units. While `draft` its units, lines (removal only), supplier name, reference and note may be edited, under its `version` (409 `RESTOCK_DRAFT_CHANGED`). 1 to 200 lines, one per offer. |
| R9 | **Placed, closed, discarded.** `draft` → `placed` (the person ordered it themselves; optional reference: their PO number) → `closed` (the goods came or the order is done; it stops counting as coming). A `draft` or `placed` one may be `discarded` (a mistake or a cancelled order). No step moves stock or money or tells anyone. A step on a draft moved on answers 409 `RESTOCK_DRAFT_DONE`. |
| R10 | **The switch.** `commerce.restock.enabled`, per supplier (`party:<seller org id>`), **off by default**. Off: the suggestions route answers `enabled: false` with none, and no draft is started (409 `RESTOCK_OFF`); drafts already started may still be edited, placed, closed or discarded. |
| R11 | **Who.** Reading suggestions and drafts: `org:orders:read`. Starting, editing and moving a draft: `org:offers:manage` (owners in Seller Hub), as every other stock decision of the seller. Writes are limited per person and hour. |
| R12 | **Bounds.** The supplier's first 500 tracked offers are weighed, each answered with its product's title, SKU and address code, and `truncated` says when it has more. A supplier has at most `open_drafts_max` drafts open (not yet closed or discarded; 409 `RESTOCK_DRAFTS_FULL`), fewer than the 100 listed, so every open draft can be seen and finished. Starting a draft takes an `Idempotency-Key`, so a double submit starts one. Seller Hub ticks at most the first 200 suggestions, a draft's most. |

## 3. Data (`core_api`, migration `0196_restock_drafts`)

`commerce_restock_drafts` (`rsd_`): `seller_org_id`, `status` (`draft`, `placed`, `closed`,
`discarded`), `supplier_name` (≤ 120), `reference` (≤ 60), `note` (≤ 500), `lines` (jsonb, 1 to
200: `offerId`, `variantId`, the product's `title`, `sku` and `locationCode` as named then,
`quantity`, `verdict`, `suggested`, `basis`: the explanation's figures),
`created_by`/`_at`, `placed_by`/`_at`, `closed_by`/`_at`, `discarded_by`/`_at`, `version`,
`updated_at`. Checks: the states, the lengths, each step's who and when together. An index by
seller, state and creation.

No column holds a person's details: the actors are ids; the supplier name, reference and note are
the business's words (as a transfer's, branch-transfers.md §3).

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/restock/suggestions?locationId=` | `org:orders:read` | The supplier's settings in force and, when on, each tracked offer's suggestion with its explanation, those to order first |
| `GET /v1/orgs/:orgId/restock/drafts` | `org:orders:read` | Its latest 100 drafts, open ones first |
| `POST /v1/orgs/:orgId/restock/drafts` | `org:offers:manage`, Idempotency-Key | R8: `lines` (`offerId`, `quantity`), `supplierName?`, `reference?`, `note?` → 201. 409 `RESTOCK_OFF`, `RESTOCK_DRAFTS_FULL`, `STOCK_UNTRACKED`; 422 `RESTOCK_DRAFT_INVALID`; 404 another seller's offer |
| `PUT …/restock/drafts/:draftId` | `org:offers:manage` | R8: `version`, `lines` (`offerId`, `quantity`; a line left out is removed), `supplierName?`, `reference?`, `note?`. 409 `RESTOCK_DRAFT_DONE`, `RESTOCK_DRAFT_CHANGED`; 422 `RESTOCK_DRAFT_INVALID` |
| `POST …/restock/drafts/:draftId/place` | `org:offers:manage` | R9: `reference?`. 409 `RESTOCK_DRAFT_DONE` |
| `POST …/restock/drafts/:draftId/close` | `org:offers:manage` | R9. 409 `RESTOCK_DRAFT_DONE` |
| `POST …/restock/drafts/:draftId/discard` | `org:offers:manage` | R9. 409 `RESTOCK_DRAFT_DONE` |

Another seller's draft is 404. Audited: `commerce.restock_draft.started`, `.edited`, `.placed`,
`.closed`, `.discarded`, with ids and counts, never the words. No events are published.

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.restock.enabled` | off | default, `party:<seller org>` | R10: the feature's switch per supplier |
| `commerce.restock.window_days` | 30 (7 to 365) | default, `party:<seller org>` | R2: the sales window |
| `commerce.restock.lead_time_days` | 7 (0 to 180) | default, `party:<seller org>` | R3: days from ordering to goods on the shelf |
| `commerce.restock.safety_days` | 7 (0 to 90) | default, `party:<seller org>` | R3: safety stock, as days of sales |
| `commerce.restock.cover_days` | 14 (1 to 180) | default, `party:<seller org>` | R3: days of sales one order should cover after it arrives |
| `commerce.restock.min_history_days` | 14 (0 to 365) | default, `party:<seller org>` | R6: the least history before anything is suggested |
| `commerce.restock.min_sale_days` | 3 (1 to 90) | default, `party:<seller org>` | R6: the fewest different days with a sale |
| `commerce.restock.one_off_share_pct` | 50 (10 to 100; 100 never) | default, `party:<seller org>` | R5 |
| `commerce.restock.placed_counts_days` | 30 (1 to 180) | default, `party:<seller org>` | R4: how long a placed draft counts as coming |
| `commerce.restock.open_drafts_max` | 20 (1 to 100) | default, `party:<seller org>` | R12: drafts a supplier may have open |
| `commerce.restock.writes_per_hour` | 120 (5 to 10,000) | default | R11 |

## 6. Screens (Seller Hub, English)

**Restock** (`/restock`, in the index under Selling). With the switch off: a line saying so and
how to ask for it, and any drafts already there. On: the assumptions in force (window, lead time,
safety, cover, least history) in a line; **To order**: each product to order with its suggested
units, days of stock left, and its explanation in words ("Sold 62 and 2 came back in 30 days: 2 a
day. 20 on hand, 4 held, 0 coming. A delivery takes 7 days, 7 days kept as safety, an order
covers 14 days: order up to 56"); owners tick products, change the units and **Start a draft**.
**Not suggested**: the other tracked products, each with why (enough stock, too little history,
no sales, too few days with sales). **Drafts**: each with its lines, the suggested units beside
the person's, supplier, reference and note; owners edit units and words, **Mark as placed**,
**Close** or **Discard**. Every draft says that nothing is ordered for the supplier by the
platform.

## 7. Left, and for the owner

1. **Every default in §5**, and the formula itself (R3): a reorder point with an order-up-to
   level, safety stock as days of sales. Owner to confirm, or to ask for safety stock as a fixed
   number of units per product instead.
2. **Lead time per product or per upstream supplier.** One lead time per supplier of ours (a
   setting) for now; per-product values need a field on the offer. Owner to say whether suppliers
   need it.
3. **Seasons and festivals** (R7): no factor is applied; the previous window is shown. A
   same-period-last-year comparison needs a year of history. Owner to say whether to add it later.
4. **Ordering on the marketplace.** A draft is not turned into a cart of the dealer's upstream
   catalogue (supply-chain.md S9); the person orders there, by phone or on their own PO, then marks
   the draft placed. Filling the cart from a draft (still paid for by the person) is left. Owner to
   say whether suppliers who buy upstream on the platform want it.
5. **Pack sizes and minimum order quantities** of the upstream supplier are not known, so units
   are not rounded up to a pack; the person edits the draft.
6. **Receipts are not linked.** Goods that arrive are recorded with the "received" adjustment;
   the person closes the draft. Receiving against a draft (with shortfalls) is left.
7. **A day is the movement's recorded time**, so a counter sale synced later counts on the day it
   reached us, not the day it was billed.
8. **Marking placed takes no version:** an owner can mark placed a draft a colleague has just
   edited, and unsaved changes on the page are not placed with it (the form says to save first).
   A second click on place, close or discard answers "already done" although the first worked.
9. **A draft's stored figures are read back through today's contract:** a figure added to the
   explanation later must be optional, or drafts already kept would no longer be listed.
10. **Finer points of the rate:** the fewest days with a sale counts a one-off day before it is
    left out; history is counted in whole days; the window is 30 × 24 hours, which can touch 31
    India days. Reads are not rate limited (as branch transfers' are not).
11. **Not built:** Ops' view of a supplier's suggestions and drafts; the seller API's endpoints;
   export of a draft as a file; alerts ("3 products to order"); an e2e test.

## 8. Tests

- `services/core-api/test/restock-rules.test.ts` (pure): the formula on the worked example;
  returns netted, never below 0; held units and units coming; too little history, no sales, sparse
  sales; a one-off day left out and named, and 100 never; history shorter than the window; lead,
  safety and cover of 0; a later return of a one-off order; a property test (the suggestion is 0 or brings the position exactly to
  the order-up-to level, and more stock never suggests more); a draft's states; a draft's input
  checks (lines, units, duplicates, words).
- `services/core-api/test/restock.test.ts` (Postgres): off by default and per supplier; a
  suggestion from real sales and a return with every figure; a hold and a transfer in transit
  counted; this window apart from the one before and from what is older; days counted as
  India's; a placed draft no longer counted after its days; the open-drafts limit; the
  supplier's own settings change the number; a draft started once per key, with each
  line's figures kept; edited under its version; placed, counted as coming, closed, discarded; no
  step changes stock or writes a movement; another seller's offer and draft absent, a member reads
  but cannot write. Sales in these tests are counter sales and returns; a marketplace
  checkout's `sold` and a cancellation's `restocked` are the same movement kinds and are not
  driven through a checkout here.
- `apps/seller/test/restock.test.tsx`: the forms read into core-api's bodies; the explanation in
  words; the page switched off, on with suggestions and drafts, and for a member; the actions and
  core-api's refusals in the page's words.
