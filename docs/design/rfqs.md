# RFQs for bulk quantities — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-21: built against the defaults in §9; v0.2 (plan TD-03, 2026-11-10): an RFQ made from a BOQ's rows, a business's RFQs, the bids compared row by row and a choice's landed cost (§10) |
| **Plan task** | R2-15; TD-03 (product plan) |
| **Inputs** | R2 plan §6 row R2-15; PRD §5 ("Request for quote for bulk/project quantities: suppliers bid, buyer accepts"), §8 (Seller Hub: "Receive bulk RFQs, bid, win"); `marketplace-orders.md` (R1-13: checkouts, split intents, seller orders, M1–M9); `offers.md` (R1-12: offers, stock); `seller-hub.md` (R1-30: approved categories, S2); `procurement.md` (a checkout from something other than the cart); `trade-accounts.md` (buyers) |
| **Deployable** | `services/core-api` module `commerce` (RFQs, bids, the RFQ's checkout; migration `0085_rfqs`); `packages/contracts` (events, links); `services/comms` (a bid received); `apps/web` (the buyer's RFQs), `apps/seller` (the RFQ inbox and bids), `apps/ops` (the RFQ view) |

---

## 1. Purpose and boundary

A buyer needing a bulk quantity (a builder's 2,000 boxes of tiles, a contractor's 300 bags of cement) **posts an RFQ**: lines naming a catalogue SKU, or describing the item in words within a category, each with a quantity; the site it goes to; the date it is wanted by. **Sellers approved for a line's category** (Seller Hub S2) see the RFQ in their inbox and **bid**: per line they answer, one of their **own offers** (which fixes the variant and where it ships from), a unit price before GST, the date they can deliver by, and how long the bid stands. The buyer **compares** the bids line by line and **accepts one bid per line** (or leaves a line out). Accepting opens an ordinary marketplace checkout at **the bid prices**, frozen in the seller orders like any price; the buyer pays it as any checkout, and the orders are fulfilled, released and returned as R1-13's.

It does **not**:
- negotiate (no counter-offers): a seller may change its bid until the RFQ is ordered, and the buyer chooses;
- price freight in the bid: Logistics quotes it at checkout, as for any order;
- take payment or deliver differently: the checkout and seller orders are R1-13's;
- notify every eligible seller of a new RFQ (Q5): sellers see it in their inbox.

| # | Invariant |
|---|---|
| R1 | An RFQ has 1–50 lines; each names a sellable variant (by SKU) or a description in a live category; quantities 1–100,000 (a checkout line's most) |
| R2 | A seller sees and bids on an RFQ only when it may sell in a line's category (S2) and is selling-eligible; it sees only its own bid, never another's |
| R3 | A bid line names one of the bidding seller's own offers on sale, of the line's variant (or, for a described line, in its category), and its location (or city) delivers to the RFQ's site; price above zero |
| R4 | One live bid per seller and RFQ; a bid changes only while the RFQ is open and the bid unexpired; an expired or withdrawn bid cannot be accepted (`BID_EXPIRED`, `BID_WITHDRAWN`) |
| R5 | The order's lines are priced at the accepted bids' unit prices (no trade-tier discount on top, no promotion); the rest (GST, freight, holds, invoices) is R1-13's |
| R6 | An RFQ is ordered at most once: one checkout at a time, and a paid one closes it; a lapsed checkout reopens it |

## 2. Data model (`core_api` schema, migration `0085_rfqs`)

**`commerce_rfqs`** (`rfq_…`): `customer_id`; the site (`address_id`, `city`, `pincode`, `site_state_code`, from Identity at posting); `wanted_by` (date); `note`; `closes_at` (bids taken until, Q2); `status` (§3); `checkout_id` (the open or paid checkout); `version`, timestamps. Index (`status`, `closes_at`).

**`commerce_rfq_lines`**: `rfq_id`, `line_no` (key together); `variant_id` (null for a described line), `category_id`, `description`, `quantity`, `unit` (the buyer's word, e.g. `boxes`).

**`commerce_rfq_bids`** (`rfb_…`): `rfq_id`, `seller_org_id`, `status` (§3), `valid_until`, `note`, `lines` (jsonb: `lineNo`, `offerId`, `variantId`, `unitPricePaise`, `deliveryBy`), `version`, timestamps; unique (`rfq_id`, `seller_org_id`).

**`commerce_checkouts.rfq_id`** (text null): the RFQ a checkout orders.

## 3. State machines

RFQ (`RFQ` in `rfq-rules.ts`):

| From → to | Trigger | Who |
|---|---|---|
| — → `open` | posted | buyer |
| `open` → `ordering` | the buyer accepts bids: their checkout is opened | buyer |
| `ordering` → `ordered` | that checkout is paid (`onHeld`) | event |
| `ordering` → `open` | that checkout lapses unpaid | event |
| `open` → `cancelled` | the buyer or Ops cancel | buyer, Ops |
| `open` → `expired` | the sweep, at `closes_at` | system |

Bid (`RFQ_BID`): — → `submitted` (seller) → `submitted` (changed) · `withdrawn` (seller) · `accepted` / `lost` (the RFQ ordered: bids with a chosen line accepted, the rest lost) · `expired` (the RFQ cancelled or expired). A bid past `valid_until` stays `submitted` but cannot be accepted.

Every transition audits in its transaction; invalid moves are 409 `INVALID_TRANSITION`.

## 4. API

Buyer (signed-in user):

| Route | |
|---|---|
| `POST /v1/rfqs` | `addressId`, `wantedBy`, `note`, `lines` (`sku` or `description` + `categoryId`, `quantity`, `unit`); `Idempotency-Key`; 422 `RFQ_INVALID`, `SKU_UNKNOWN` |
| `GET /v1/rfqs`, `GET /v1/rfqs/:id` | The buyer's RFQs; one with its lines and every bid (seller's name, per line its price before GST, delivery date; validity; expired or not) |
| `POST /v1/rfqs/:id/cancel` | Open RFQs only |
| `POST /v1/rfqs/:id/checkout` | `choices` (`lineNo`, `bidId`; at least one), `contact`, `expectedPayPaise`; `Idempotency-Key`; answers the payment as `POST /v1/checkouts` does; 409 `BID_EXPIRED`, `BID_WITHDRAWN`, `RFQ_NOT_OPEN`, `PRICE_CHANGED` |

Seller (org-scoped):

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/rfqs` | `org:orders:read` | Open RFQs it may bid on (R2), and those it bid on, with its bid's state |
| `GET /v1/orgs/:orgId/rfqs/:id` | `org:orders:read` | The lines (the site's city and pincode, never the buyer's name or address) and its own bid |
| `PUT /v1/orgs/:orgId/rfqs/:id/bid` | `org:offers:manage` | `validUntil`, `note`, `lines`; creates or replaces its bid (R3, R4); 422 `BID_INVALID` with each line's reason |
| `POST /v1/orgs/:orgId/rfqs/:id/bid/withdraw` | `org:offers:manage` | |

Ops: `GET /admin/rfqs?status=`, `GET /admin/rfqs/:id` (every bid) on `commerce:read`; `POST /admin/rfqs/:id/cancel` on `commerce:manage`. No new permissions.

## 5. Events

| Event | Data | Consumers |
|---|---|---|
| `commerce.rfq.bid_submitted.v1` | rfq, customer, seller | Comms `marketplace.rfq_bid` to the buyer: a seller bid on your RFQ |

Payments' and checkouts' events move the RFQ through the checkout's own hooks (`onHeld`, the lapse), in their transactions.

## 6. Money

The RFQ's checkout is R1-13's: the lines are the accepted bids' offers at the bid's unit price (R5), GST at the variant's rate, freight from Logistics per consignment, one split intent with a hold per seller order, released 7 days after delivery with commission as for the category. Stock is reserved from the offers at checkout as for the cart; a seller short of stock refuses it (`OUT_OF_STOCK`). No promotion and no trade tier apply.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A bid's offer is taken off sale or runs short after bidding | The checkout refuses (`CART_INVALID` with the line's problem, or `OUT_OF_STOCK`); the buyer chooses another bid |
| The bid expires while the buyer looks | Accepting refuses `BID_EXPIRED`; the seller may renew it while the RFQ is open |
| Two checkouts at once | The RFQ is locked and must be `open`: the second answers `RFQ_NOT_OPEN` |
| A seller changes or withdraws a chosen bid while the buyer's checkout is being opened | The commit re-checks the chosen bids under the RFQ's lock (which bids take too): a bid changed since it was priced answers 409 `BID_CHANGED`, a withdrawn or expired one as R4 |
| The checkout lapses | The RFQ goes back to `open`; the bids stand |
| A seller loses its category approval | It no longer sees the RFQ; its bid stays visible to the buyer until it expires or the RFQ closes |
| Payments down at checkout | 503, nothing written, as `POST /v1/checkouts` |

## 8. Tests

- Pure (`rfq-rules.test.ts`): the machines, line validation, the bid's checks.
- Integration (`rfqs.test.ts`): **the plan's verify** (RFQ → two sellers bid → one bid accepted per line → order at the bid prices → paid → delivered); an expired bid cannot be accepted; a seller sees only its own bid; category approval; a lapsed checkout reopens the RFQ; cancel and expiry; idempotent posting and checkout.
- Apps: web (`rfqs.test.tsx`), Seller Hub (`rfqs.test.ts`), Ops (`rfqs.test.ts`).
- Playwright (`apps/web/e2e/rfqs.spec.ts`): the plan's verify through the buyer's screens.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Who may post | **Any signed-in customer**; the RFQ's checkout is bought for them. **TD-03:** a business's BOQ makes a business's RFQ (§10.4), ordered for the business at the bid prices (R5 still takes no tier) |
| Q2 | How long bids are taken | **14 days** from posting, or until the wanted-by date if sooner (`closes_at`) |
| Q3 | Free-text lines | **Answered with one of the seller's offers in the line's category**, so the order is always for a catalogue variant; a seller with no such offer lists one first (or proposes the product, R1-30) |
| Q4 | Splitting a line between sellers | **No**: one bid per line; the buyer posts two lines to split |
| Q5 | Telling sellers of a new RFQ | **Their inbox** (Seller Hub, with a count); messages to sellers wait for notification preferences (R2-67) |
| Q6 | Minimum and maximum quantities | **The offer's minimum and maximum do not cap a bid line** (the seller bid for the quantity); stock still does |

## 10. From a BOQ, compared row by row (plan TD-03)

Built 2026-11-10 (branch `feat/TD-03-boq-comparison`, migration `0173_rfq_boq_lines`). Inputs: the [roadmap](procurement-roadmap.md) TD-03 row and its TD-03/TD-08 acceptance extension; the [TD-01 audit](procurement-journey-audit.md) §2.2 item 4 and §4 (owner's decisions 2026-11-08); [purchasing.md](purchasing.md) P1, P2; [boq.md](boq.md) B5, B8, B11.

| # | Invariant |
|---|---|
| R7 | **Rows into lines.** `POST /v1/boqs/:id/rfq` asks for the BOQ's matched rows (or those named) as SKU lines, rows of one product on one line whose quantity is their selling units together; each row is kept (`commerce_rfq_line_sources`: RFQ, line, BOQ, row, quantity, the cart sources' shape) and frozen into the order line as `sources` when the line is ordered, so a tile in two rooms stays two rows into the order. A row is asked for in one live RFQ (open or ordering) at most and never also carted: the cart skips it (`in_rfq`) and the BOQ shows it as `in_rfq` (B8's progress); a cancelled, expired or lapsed RFQ lets it go |
| R8 | **Nothing left out unseen.** A row not asked for says why: `left_out`, `unmatched`, held back as the cart holds it back (`unconfirmed`, `needs_review`, `unreviewed_draft`, `unit_unclear`), `ordered` (asked again only when named), `in_cart`, `in_rfq`, `above_maximum` (a product's rows past one line's quantity), `variant_unavailable`; products past the line limit (`commerce.rfqs.max_lines`) are the `remaining` rows for a later RFQ. The comparison lists every row of the BOQ, on a line or with its reason (`not_asked` when it could have been) |
| R9 | **Compared alone, no freight.** `GET /v1/rfqs/:id/comparison` prices each bid's answer to a line as checkout would price it alone: before GST, GST at the variant's rate by place of supply, any levy, the goods with them; with the bid's validity (expired or not), its delivery date, where it ships from, the offer's stock as last counted against the quantity (`in_stock`, `short`, `untracked`, never a reservation) with TD-08's freshness, and why checkout would refuse it now (`out_of_stock`, `offer_withdrawn`, …). Freight is never estimated per line |
| R10 | **Landed cost of a combination.** `POST /v1/rfqs/:id/quote` prices one bid per chosen line together for the site, exactly as the order would be (`CheckoutPricing.price`): each consignment's freight and its GST, quoted by Logistics for this combination, are shared among the consignment's lines by their value before GST, then a line's landed cost among its BOQ rows by their units, by the largest remainder in whole paise, so rows add up to their line and lines to the total. Nothing is reserved or written. `payPaise` is what ordering it now costs |
| R11 | **Validity enforced, changes looked at again.** An expired or withdrawn bid is refused by the quote as by ordering (`BID_EXPIRED`, `BID_WITHDRAWN`); the seller may renew it while the RFQ is open. Ordering may name each bid's `bidVersion` as compared and the `expectedPayPaise` shown: a bid changed since is 409 `BID_CHANGED`, another total 409 `PRICE_CHANGED`, and nothing is taken |
| R12 | **Who owns it (P1, P2).** An RFQ made from a BOQ is owned as the BOQ is: a person's, or the business's (`buyer_org_id`, with the BOQ's site, `procurement_context_id`; a closed site takes no new RFQ). Only those who prepare the BOQ make it (404 otherwise). The business's members read it, its comparison and quote with `org:purchases:read` (`GET /v1/rfqs?orgId=`); those who prepare cancel it; anyone else is told it does not exist (404). **Ordering a business's RFQ** is for an owner (`org:purchases:prepare` and `org:money:manage`, 403 otherwise) and buys for the business, which must be verified for trade buying (422 `BUYER_NOT_VERIFIED`); its rows count as ordered for the business (B11). The site is the address the RFQ was posted with: its maker's own, also when an owner orders what a purchaser made, so the order's site is looked up as the maker's (`siteOwnerOf`, `rfqSiteOwner`), for the carrier's booking, returns and the order's views |

### 10.1 Routes

| Route | Auth | |
|---|---|---|
| `POST /v1/boqs/:id/rfq` | those who prepare the BOQ (B11) | `addressId`, `wantedBy`, `note`, optionally `rowNos`; `Idempotency-Key`; `{rfq, skipped, remaining}`. 409 `NOTHING_TO_ASK` (with the reasons), `BOQ_CHANGED` (the BOQ moved between the check and the write, asked again under its lock, which the cart's add takes too); 422 `RFQ_INVALID`, `SITE_NOT_FOUND`, `CONTEXT_INVALID` |
| `GET /v1/rfqs/:id/comparison` | the RFQ's readers (R12) | R8, R9 |
| `POST /v1/rfqs/:id/quote` | the RFQ's readers | `choices` (`lineNo`, `bidId`); R10, R11: `{ready, problems, lines, consignments, totals, payPaise}` |
| `GET /v1/rfqs?orgId=` | the business's members (403 otherwise) | its RFQs |
| `POST /v1/rfqs/:id/checkout` | R12 | `choices[].bidVersion` and `expectedPayPaise` optional (R11) |

`RfqDto` gains `buyerOrgId`, `procurementContextId`, `boqId` and each line's `sources`; bids carry their `version`. Sellers' and Ops' views are otherwise unchanged: sellers never see the BOQ rows (as B8 keeps `boqSources` from them). The audit row `commerce.rfq.posted` names the BOQ, owner, site and rows.

### 10.2 Screens (web)

The BOQ's page offers "Ask sellers to bid" (site, date, note) while a matched row is free, and for a business's BOQ links its requests (`/account/rfqs?for=`). The request's page shows each bid with its goods with GST, stock and origin, a bid checkout would refuse not offered; the rows each item asks for; "See the landed cost" for the choice (`?pick=`), with each item's freight share, landed cost and per unit, each BOQ row's part, each seller's freight and promised date, the totals and an order form carrying the bids' versions and the amount shown; and the BOQ's rows not asked for, with why. Every string in English, Hindi and Kannada.

### 10.3 Owner to confirm

- **Freight shared by value** (before GST) within a consignment, not by weight or volume (R10). Conservative and exact; a weight basis needs every variant's shipping weight.
- **Who orders a business's RFQ:** members who place its purchases (`org:purchases:place`, owners; TD-04, [purchasing.md](purchasing.md) P5) until TD-05 (approval); a purchaser prepares and compares but does not order (R12).
- **The site** is the poster's own address, as for every RFQ; a business's site has an address and a cart's checkout may deliver to it since TD-04 ([purchasing.md](purchasing.md) P6); an RFQ's site is still the poster's own.

### 10.4 Left for later (TD-03 remainder)

- **Catalogue offers beside the bids** in one comparison (the buy box's offers per SKU line, at their own prices, MOQ and tier), and choosing an offer instead of a bid for a line: an RFQ order takes bids only (R5).
- **Described lines from unmatched rows** (a row with no product asked for in words within a category): unmatched rows are listed with their reason instead.
- **Supplier reconfirmation of stale stock** with a deadline (the TD-08 extension's workflow); stale counts are shown, never assumed.
- **Excluded unloading charges** and site-access facts in the comparison (TD-09 captures them first).
- **Business RFQs typed in** (`POST /v1/rfqs` with `orgId`): a business's RFQ comes from its BOQ only.
- **Pilot categories** (purchasing.md P4): TD-03 limits nothing by category, so no setting was added.

**Private quotations (TD-27, 2026-11-13):** a business's RFQ may be asked of one supplier it
joined (`privateSellerOrgId`): only that supplier sees it and bids, whatever other sellers'
categories; everything else here holds. See [rate-agreements.md](rate-agreements.md) A2.
