# TD-01: procurement journey audit

Claude Code, 2026-11-07. Task TD-01 of [the procurement roadmap](procurement-roadmap.md) (plan Phase FD). Documentation only.

## 1. Scope, method and limits

| | |
|---|---|
| Commit audited | `56bce49867409ad7ea2048bbef306b78d8b687af` (main at branch point of `docs/TD-01-journey-audit`) |
| Method | Read source, schema, migrations, design docs, app pages and test names. Paths are from the repository root; `file:line` points at the anchor read. |
| Verified by reading code | Routes and their `config.auth`, callers in the four apps, table columns and checks, state machines, role-to-permission mapping, test file and case names. |
| Not done | No build, test, e2e or runtime run (owner rule: nothing runs on the laptop). Test files are listed as candidate coverage; none was executed. No interviews, no contractor, receiver, supplier or accountant workflow observed, no pilot. |
| Observed vs hypothesized | Everything below about **code** is observed. Everything about **users** (which categories, quantities, tools and failure costs matter) is **hypothesized**: no consented or redacted real purchase was available. §7's category choice is a recommendation to validate, not a finding. |

Path abbreviations: `C/` = `services/core-api/src/modules/commerce/`, `P/` = `services/payments/src/`, `T/` = `services/core-api/test/`.

## 2. The BOQ walk

One BOQ, as a contractor would take it today. The product has **two separate buying paths** that do not meet:

- **Shop path (web):** a signed-in *user* uploads a BOQ, carts it, optionally picks a verified business as buyer, and checks out as a marketplace checkout. No project, no approval.
- **Job path (Pro):** a contracted vendor's *owner* buys lines of a contracted project's **materials list** (not a BOQ) as a marketplace checkout carrying `project_id`.

A third, older path (R1-11 project materials orders, `kind = 'project'`) is the homeowner's own order from Ops' price list; it is not the contractor journey and is noted only where it shares tables.

### 2.1 Step table

| # | Step | Routes (UI) | API (owner module) | Permission | State machine | Tests |
|---|---|---|---|---|---|---|
| 1 | BOQ intake | `apps/web/src/app/account/(signed-in)/boqs/new/page.tsx`, `components/account/boq-uploader.tsx`; browser reader `apps/web/src/lib/account/boq-file.ts` (first XLSX sheet or CSV/TSV text, 1 MB, 200 rows: `:11-13`, `:160`, `:200-213`) | `POST /v1/boqs` `C/routes-boqs.ts:212` (Idempotency-Key); also from template or board | `USER` (any signed-in user, `C/routes-boqs.ts:30`); owner = `customer_id` | `BOQ` `C/boq-rules.ts:18-22`: `review ⇄ carted → discarded` | `T/boq-rules.test.ts`, `T/boqs.test.ts` (ownership/limits `:863-927`), `apps/web/e2e/boqs.spec.ts` |
| 2 | Review and matching | `apps/web/src/app/account/(signed-in)/boqs/[id]/page.tsx`, actions `boqs/actions.ts:57-89` | `PUT /v1/boqs/:id/rows/:rowNo` (`:272`), `POST /v1/boqs/:id/assist` (AI, 30/h, `:292`); candidates `services/core-api/src/modules/catalogue/boq-candidates.ts` | `USER`, own BOQ else 404 | Row match status `matched/ambiguous/unmatched/left_out`, source `sku/rules/ai/buyer`, conversion `converted/as_given/unit_unclear` (`C/boq-rules.ts:10-15`) | `T/boqs.test.ts:478-640` (45/50 match, AI labelled until confirmed, fixes) |
| 3 | To cart | same page | `POST /v1/boqs/:id/cart` `C/routes-boqs.ts:311` → `C/boqs.ts:530` | `USER` | BOQ → `carted`; unconfirmed AI and `unit_unclear` rows skipped (`C/boqs.ts:543-552`) | `T/boqs.test.ts:641` |
| 4 | Buyer identity | `apps/web/src/app/cart/page.tsx` | `PUT /v1/cart/buyer` `C/routes-marketplace.ts:456`; `C/cart-buyer.ts:47-90` | `USER`; **any member** of a verified business may buy as it (`memberOrgIds`, `C/routes-marketplace.ts:241-244`) | none (stored choice, re-checked on read) | `T/commerce-trade.test.ts`, `apps/web/e2e/trade.spec.ts` |
| 5a | RFQ (optional) | `apps/web/src/app/account/(signed-in)/rfqs/{new,[id]}/page.tsx`; seller `apps/seller/src/app/(hub)/rfqs/[id]/page.tsx`; Ops `apps/ops/src/app/(shell)/queues/rfqs/` | `POST /v1/rfqs`, `PUT /v1/orgs/:orgId/rfqs/:id/bid`, `POST /v1/rfqs/:id/checkout` (`C/routes-rfqs.ts:226-425`) | buyer `USER`; seller `org:offers:manage`; Ops `commerce:read/manage` | `RFQ` `C/rfq-rules.ts:12-18` (`open → ordering → ordered`, `cancelled`, `expired`); `RFQ_BID` `:19-25` | `T/rfq-rules.test.ts`, `T/rfqs.test.ts` (16), `apps/web/e2e/rfqs.spec.ts` |
| 5b | Quote comparison | none for materials. `docs/design/quote-comparison.md` and `apps/web/e2e/quote-comparison.spec.ts` are **service-quote** comparison, not supplier offers. Offer choice per line is the buy box plus an explicit `offerId` (`C/routes-buy-box.ts:153`; alternatives `:86`) | `GET /v1/commerce/variants/:variantId/buy-box` | public | — | `T/offer-facts.test.ts`, `apps/web/e2e/alternatives.spec.ts` |
| 6 | Checkout | `apps/web/src/app/account/(signed-in)/checkout/page.tsx`; Pro `apps/pro/src/app/(app)/projects/[id]/materials/buy/{page,check/page}.tsx` | `POST /v1/checkouts` `C/routes-marketplace.ts:666`; Pro `POST /v1/orgs/:orgId/projects/:projectId/procurement/{preview,orders}` `C/routes-procurement.ts:197,227` | shop `USER` (+ owner for `trade_credit`); job `org:money:manage` (owners only, `C/routes-procurement.ts:27-32`; roles `services/identity/src/roles.ts:5-88`) and contracted project (`C/procurement.ts:100-103`) | `CHECKOUT` `C/checkout-rules.ts:46-50`: `pending_payment → paid | lapsed`; grouping one seller order per seller+origin (`consignmentKey` `:151`), samples apart (`:155`) | `T/commerce-marketplace.test.ts` (10), `T/commerce-checkout-rules.test.ts`, `T/procurement.test.ts` (6), `apps/web/e2e/checkout.spec.ts`, `apps/pro/e2e/procurement.spec.ts` |
| 7 | Stock hold | — | `C/stock.ts:337` reserve (offer row `FOR UPDATE` `:71-76`), `:428` expiry sweep | internal | `RESERVATION` `C/offer-rules.ts:45-49`: `held → released | sold` | `T/commerce-offers.test.ts:521` ("never oversell … last units at once"), `:547`; `T/commerce-marketplace.test.ts:297,340` |
| 8 | Payment | `apps/web/src/app/pay/mock/[orderRef]/page.tsx` (mock aggregator); `POST /v1/checkouts/:id/pay` `C/routes-marketplace.ts:790` | Payments: `/v1/payment-intents` `P/routes/holds.ts:96`, one split intent over one hold per seller order (`P/holds/intents.ts`); event consumer `C/checkouts.ts:1103` | `USER`; Payments service-to-service | `intentMachine` `P/holds/shared.ts:29` (`created → captured | expired`); `holdMachine` `:19` (`requested → held → releasing → released`, `held ⇄ refunding → refunded`, `void`) | `services/payments/test/split-intents.test.ts`, `intents.test.ts`, `T/commerce-payments.test.ts` |
| 9 | Seller acceptance | `apps/seller/src/app/(hub)/seller-orders/[id]/page.tsx`, `orders/page.tsx`, actions `(hub)/order-actions.ts:57-186` | `POST /v1/orgs/:orgId/seller-orders/:id/{accept,decline,cancel}` `C/routes-seller-orders.ts:150-170`; `C/seller-orders.ts:277,351`; unaccepted expiry `:407` (`commerce.accept_hours`) | `org:orders:manage` (owners; `org:orders:read` members) | `ORDER` `C/rules.ts:53-66`: `pending_payment → paid → confirmed → dispatched → delivered → released`; side `refunding/refunded/cancelled/claimed/returning` | `T/commerce-marketplace.test.ts:381` (24 h auto-cancel), `apps/seller/e2e/seller.spec.ts` |
| 10 | Invoice and dispatch | packing slip `apps/seller/src/app/(print)/seller-orders/[id]/packing-slip/page.tsx` | `…/invoice`, `…/dispatch`, `…/ready-for-pickup` (`C/routes-seller-orders.ts:171-195`); `C/work.ts:233` (invoice), `:582` (dispatch with e-way bill above threshold) | `org:orders:manage` | as row 9; shipment `SHIPMENT` `services/core-api/src/modules/logistics/rules.ts:21-31` | `T/commerce-work.test.ts` (28), `T/commerce-marketplace.test.ts:438`, `T/logistics*.test.ts` |
| 11 | Delivery and receipt | buyer `apps/web/src/app/account/(signed-in)/orders/[id]/page.tsx` | seller `…/deliver` (proof photos or carrier OTP, `received_by`) `C/work.ts:634`; buyer `POST /v1/checkouts/:id/orders/:orderId/received` `C/routes-marketplace.ts:835` → `C/work.ts:708` (sets `acknowledged_at`, whole order); pickup code `C/counter-pickups.ts` | seller `org:orders:manage` / `org:pickups:confirm`; buyer `USER` | `dispatched → delivered`; acknowledgement is a timestamp, not a state | `T/commerce-work.test.ts`, `T/pickup-rules.test.ts`, `T/logistics-pickup.test.ts` |
| 12 | Damage claim and return | buyer order page; seller `(hub)/returns/page.tsx`; Ops `marketplace/orders/[id]/page.tsx` | `POST …/claim` (`C/routes-marketplace.ts:853`, lines with quantities `C/rules.ts:185-188`), `…/return`, `…/return/withdraw` (`:872,891`); seller `return/received`, `return/replaced`; Ops `claim/resolve`, two-person reject (`C/claim-decisions.ts`) | buyer `USER`; seller `org:orders:manage`; Ops `commerce:claims:resolve` | claims `open/rejected/accepted/refunded/settled` (`C/rules.ts:68`); `RETURN` `C/checkout-rules.ts:78-90` (`requested → picked_up → received → refunding/replacing → … → settled`, `withdrawn`) | `T/commerce-marketplace-returns.test.ts` (7), `T/commerce-marketplace.test.ts:47`, `T/marketplace-operations.test.ts:436-470` |
| 13 | Release, refund, payout | seller `(hub)/payouts/page.tsx`; Pro `money/payouts/page.tsx`; Ops `finance/{holds,payouts}/`, `queues/reconciliation/page.tsx` | release 7 days after delivery (`C/rules.ts:88`, `C/work.ts:806`); refunds `P/routes/holds.ts:376-546`; payouts `P/releases/payouts.ts`; reconciliation `P/routes/reconciliation.ts:70-142` | Finance/Ops staff permissions | `refundMachine` `P/holds/shared.ts:35`; `payoutMachine` `P/releases/payouts.ts:37`; breaks `MISSING_IN_LEDGER/AMOUNT_DIFFERS/MISSING_IN_REPORT/PAYOUT_WAITING/…` (`P/reconciliation/reconciliation.ts:272-477`) | `services/payments/test/{releases,refunds,payout-retry,reconciliation,platform-refunds}.test.ts` |
| 14 | Invoices and statements | buyer `account/(signed-in)/trade/statement/page.tsx`; seller `(hub)/gst/page.tsx` | goods invoice per seller order `P/invoices/goods.ts` (supplier GSTIN must be the payee's, `:238`); credit notes `P/routes/invoices.ts:416`; trade statement `C/statements.ts`, `GET /v1/orgs/:orgId/trade-statement` `C/routes-trade.ts:265` | statement `org:money:read` | invoice is immutable record; no matching state | `services/payments/test/goods-invoices.test.ts`, `T/statement-rules.test.ts`, `T/customer-statement.test.ts` |
| 15 | Ops oversight | `apps/ops/src/app/(shell)/marketplace/orders/{page,[id]/page}.tsx`, `queues/materials-orders/`, `queues/rfqs/`, `commerce/offers/page.tsx` | `/admin/seller-orders`, `/admin/seller-orders/exceptions` (derived, `C/exceptions.ts:9-20`: `acceptance_due, late, delivery_failed, proof_pending, pickup_unconfirmed, returned_to_seller, damage, return_stuck`), notes, `/admin/checkouts/:id` (`C/routes-seller-orders.ts:228-390`) | `commerce:read/manage`, `commerce:claims:resolve` (staff) | exceptions are computed, not stored; only notes persist | `T/marketplace-operations.test.ts:373-510`, `apps/ops/e2e/marketplace.spec.ts`, `materials.spec.ts` |
| 16 | Pro's part | `apps/pro/src/app/(app)/projects/[id]/{materials,materials/buy,purchases}/page.tsx` | `GET …/procurement`, `GET …/purchases`, `GET /v1/orgs/:orgId/purchases` (spend) `C/routes-procurement.ts:146-326`; materials list `C/routes-list.ts` | `org:money:read/manage`; project must be `contracted` with this vendor (`C/materials-list.ts:32-56`) | `PROJECT` `services/core-api/src/modules/projects/rules.ts:17-27` | `T/procurement.test.ts`, `apps/pro/e2e/procurement.spec.ts` |

### 2.2 Where the BOQ's identity is lost

1. **Source position.** The browser knows each row's line (`boq-file.ts:55`) but `POST /v1/boqs` takes only `item, size, quantity, unit, room` (`C/routes-boqs.ts:48-55`). The file itself is not kept (`C/schema-boqs.ts:2`). Only the first sheet is read; "1,200" is read as twelve hundred without a review flag (`boq-file.ts:125`).
2. **Cart aggregation.** Rows of one variant become one cart line with the summed quantity (`C/boqs.ts:526-529, 569-575`); the cart line is unique per `(customer, variant)` (`C/schema-marketplace.ts:106`) and stores no row reference. Duplicate tile rows in two rooms merge here.
3. **Limits.** A BOQ may hold 200 rows by default (setting `commerce.boq.max_rows`, DB ceiling 1,000: `C/boq-rules.ts:25-30`, `C/schema-boqs.ts:30`) but a cart holds at most 50 lines (`C/checkout-rules.ts:22`; setting cannot exceed it, `C/settings.ts:261-265`). Overflow is reported per row as `CART_FULL`, not batched.
4. **Order lines.** `OrderLine` carries `listItemId` (job path only) but no BOQ reference (`C/rules.ts:141-156`). RFQ lines carry no BOQ reference either (`C/schema-rfqs.ts:56-70`). *(TD-02 freezes cart rows into `OrderLine.sources`; TD-03, 2026-11-10, keeps RFQ lines' rows in `commerce_rfq_line_sources` and freezes them too: [rfqs.md](rfqs.md) §10.)*
5. **Owner.** BOQs and RFQs belong to a user (`customer_id`), never to an organisation or project (`C/schema-boqs.ts:14`, `C/schema-rfqs.ts:25`). An RFQ checkout is always a personal purchase: `buyer: null` (`C/rfqs.ts:733`), so its invoices carry no business GSTIN.

### 2.3 Other journey facts a TD-02+ implementer needs

- **Quantities are integers in selling units** from the cart on (`commerce_cart_lines_quantity_ck`, `OrderLine.quantity`), in one of the GST UQC codes `NOS, PCS, BOX, BAG, ROL, SET, LTR, KGS, SQF, SQM, MTR` (`C/rules.ts:72-84`). The BOQ keeps the buyer's decimal (≤4 dp, `C/boq-rules.ts`) only until conversion.
- **Delivery is per seller order, all-or-nothing.** One `shipment_id`, one `dispatched_at`, one `delivered_at`, one `received_by` per order (`C/schema.ts:331-354`). No partial dispatch, no per-line accepted/rejected/short quantity. Damage is a separate claim with line quantities.
- **Delivery site** for a marketplace checkout must be one of the *user's own* addresses (`C/checkout-pricing.ts:173-178`). Identity has organisation addresses (`services/identity/src/routes-orgs.ts:378`) but checkout cannot use them. The job path uses the project's (homeowner's) address.
- **Who may spend for a business.** Shop path: any member of a verified business (`C/routes-marketplace.ts:241`); job path: owners only. There is no buyer-side approval anywhere; the approval engine (`services/core-api/src/modules/customise/approval-process.ts:18-80`, `APPROVAL` `approval-rules.ts:32-40`) is for staff decisions (`routes-approvals.ts:202` refuses non-staff).
- **Wanted-by** exists per seller order (`wanted_by`, `C/schema.ts:311`) and per job purchase (milestone start, `docs/design/procurement.md` V4); promises use working days and Logistics' holidays (`C/checkout-pricing.ts:422-458`).

## 3. TD-02 to TD-27 against the code

Present = meets the TD's core need; partial = a foundation that must be extended; absent = nothing found by searching the named modules.

| TD | Status | Evidence | Gap in one line |
|---|---|---|---|
| TD-02 BOQ provenance, PDF, matching, lineage | partial | `C/boq-rules.ts`, `C/boqs.ts`, `catalogue/boq-candidates.ts`, `apps/web/src/lib/account/boq-file.ts` | No sheet/row/raw text, no corrections history, first sheet only, no PDF, rows merged per variant in the cart, 200/50 limits not batched. |
| TD-03 BOQ-linked comparison, landed cost, validity | partial | RFQ per-line bids `C/rfqs.ts`, `validUntil` on bids `C/schema-rfqs.ts`; buy box and alternatives `C/buy-box.ts`, `C/alternatives.ts`; freight per consignment at checkout `C/checkout-pricing.ts` | No comparison of offers and bids per BOQ line with tax, allocated freight, MOQ, availability and promise; offers have no validity. |
| TD-04 Saved/shared purchasing, preparer handoff, reorder to new site | partial | shared carts `C/shared-carts.ts` (copy to taker, `T/shared-carts.test.ts`); reorders `C/reorders.ts` (`REORDER` `C/reorder-rules.ts:10`); job "order again" (`procurement.md` Q7) | No saved purchase revision, no preparer→buyer handoff without payment rights, no reorder to a different site/project; BOQ lineage lost in carts. |
| TD-05 Procurement approval, delegation, reapproval | absent | approval engine staff-only (`customise/routes-approvals.ts:202`); org roles fixed in code (`services/identity/src/roles.ts`) | No buyer-side process; any member can buy as the business on the shop path; RFQ checkout bypasses the business entirely. |
| TD-06 Supplier/origin grouping, numbered versioned POs | partial | grouping `C/checkout-rules.ts:150-169`; frozen checkout terms trigger `migrations/0053_procurement.sql`; seller order = per-seller commitment | No PO number, revisions, supplier acknowledgment of terms (accept is acceptance of a paid order), or amendment of outstanding quantities. |
| TD-07 Reservation concurrency, checkout recovery | partial | row locks `C/stock.ts:71-76`, idempotent refs `:81`, expiry `:428`; lapse `T/commerce-marketplace.test.ts:340`; oversell `T/commerce-offers.test.ts:521`; duplicate job purchase `T/procurement.test.ts:205` | Late payment after lapse, webhook replay/out-of-order and crash-between-steps recovery not shown by the tests read; partial seller rejection exists (24 h auto-cancel) but cross-service recovery unverified. |
| TD-08 Supplier verification, packs/variants, outlets, freshness, connector recovery | partial | party `PARTY` `network/store.ts:35-41`; category approval `network/category-rules.ts:15`; brands `network/supply-rules.ts:10-27`; locations `C/schema.ts:42-80`; offers unique per seller/variant/location `C/schema.ts` (`commerce_price_items_uq`, `_location_uq`); movements append-only `C/schema.ts:174-207`; seller API `sellerapi/routes-api.ts:128-294`; Tally preview/apply `sellerapi/schema.ts:115-135`; POS movements | No stock observed-at/source/last-sync; an older feed can overwrite newer stock (`/seller-api/v1/stock` sets absolute `onHand`, no Idempotency-Key, `routes-api.ts:202-217`); movement kinds lack receipt/damage/count with reason (`set/reserved/released/sold/restocked`). See §5. |
| TD-09 Supplier work queue, site logistics, exception ownership | partial | seller queue `C/rules.ts:107` (`SELLER_OPEN`), `accept_by`; Ops exceptions derived `C/exceptions.ts`; notes; delivery contact/floor/note `C/routes-procurement.ts:54-67` | No unloading/vehicle-access/hours facts, no assigned owner, due date, escalation or action history on exceptions. |
| TD-10 Partial dispatch, measured receipts, sample/spec approval, quality holds | absent (foundations only) | single shipment and delivery per order `C/schema.ts:331-354`; acknowledgement `C/work.ts:708`; claim lines `C/rules.ts:185` | No split shipment, no line receipt (accepted/damaged/rejected/short), no measurement profile, no inspection hold, no sample-to-spec approval. |
| TD-11 Returns, pickup, replacements, credit notes, refund recovery | partial (largest foundation) | `C/returns.ts`, `RETURN` `C/checkout-rules.ts:78-90`, replacement shipment, credit note per return, two-person reject `C/claim-decisions.ts`; `T/commerce-marketplace-returns.test.ts` | One return per order (`commerce_returns_order_uq`), so a second partial return is refused; no configurable supplier response deadline/escalation; refunded returns are not auto-restocked (restock only at `C/returns.ts:352` for an undone warranty replacement), which is the safe default. |
| TD-12 Payment/payout visibility, reconciliation exceptions | partial | holds/refunds/payouts machines `P/holds/shared.ts:19-42`, `P/releases/payouts.ts:37`; breaks `P/reconciliation/reconciliation.ts`; Ops finance pages; seller payouts page | No buyer-facing per-order payment/refund timeline joined to supplier payable state; breaks have status but no owner/age/next action beyond Finance queue. |
| TD-13 Buyer bank transfer for material orders | absent | `P/holds/intents.ts:290-292`: a customer's transfer pays one hold, not a checkout's shares; only a lender may pay shares (`C/payments.ts:293`) | Multi-seller checkout cannot be paid by buyer transfer; no buyer-order reference/expiry flow. |
| TD-14 Budgets and commitments | absent | spend = paid less refunds `C/procurement.ts:76`, `procurement.md` V5 | No budget, commitment or overspend authority. |
| TD-15 Three-way match, quote/invoice extraction | absent | invoices and credit notes exist (`P/invoices/goods.ts`, `P/routes/invoices.ts`); listing extraction AI `docs/design/listing-extraction.md` | No receipt to match against; no PO/receipt/invoice match or tolerance. |
| TD-16 Partial payments | absent | split intent = one payment funding several holds (`P/holds/intents.ts`), not instalments | Model decision pending (roadmap §3). |
| TD-17 Supplier-funded buyer credit | absent (adjacent) | POS credit book `pos/rules.ts:33` (`BILL_CREDIT`), `/v1/orgs/:orgId/pos/credit`; lender trade credit `C/checkouts.ts:377-453`, `docs/design/trade-credit.md` | Online supplier credit limits/terms absent; creditor decision pending. |
| TD-18 Supplier statements, distribution, performance | partial | buyer trade statement `C/statements.ts`; Payments party statements `P/routes/invoices.ts:983`; seller analytics `C/insights.ts`; brands/dealers/upstream `C/upstream.ts`, `network/supply.ts`; listing quality `apps/seller/src/app/(hub)/quality/page.tsx` | No supplier performance from original promises (on-time, in-full, response time); `scorecards` module is for service vendors. |
| TD-19 Vehicle suitability, pickup, handover proof | partial | vehicle class by weight bands only `logistics/schema.ts:88,142-158`; variant dims/weight `catalogue/schema.ts:124-160`; pickup code `C/counter-pickups.ts`, OTP `docs/design/pickup-otp.md` | No length/volume/unloading constraint, no review-required outcome. |
| TD-20 Substitutions, explanations, catalogue drafts, search | partial | spec-group alternatives `C/alternatives.ts`; BOQ AI assist labelled until confirmed; listing extraction drafts | No substitution approval tied to a BOQ line/spec; no offer/exception explanations. |
| TD-21 Branch transfers | absent | sellers have several locations (`commerce_locations`) but no transfer movement | Conditional. |
| TD-22 Restock suggestions, upstream drafts | partial | low-stock alert `C/schema.ts` (`low_stock_threshold`, `low_stock_alerted_at`); dealer upstream catalogue `C/upstream.ts`, `C/routes-supply.ts:59`; stockout misses `C/schema-insights.ts:47` | No suggestion calculation or draft upstream order. Conditional. |
| TD-23 Need-by scheduling, order-by, alerts | partial | `wanted_by`, `promised_date`, working days + holidays `C/checkout-pricing.ts:422-458`; milestone wanted-by in job path | No need-by per BOQ line, no order-by computation, no at-risk alerts. Since 2026-11-10 (TD-23 P0 slice, [need-by.md](need-by.md)): need-by per business BOQ row, order-by from lead times, risk and alerts; TD-06 order progress left. |
| TD-24 Consolidated transport | absent | one shipment per seller order | Conditional. |
| TD-25 Voice drafts, support assistance | absent (seam only) | speech-to-text for vendor quote voice notes `services/core-api/src/app.ts:302`, `media/purposes.ts:157` | Conditional. |
| TD-26 Contractor site inventory | absent | no buyer-side stock table; `commerce_stock_movements` is seller offer stock | New bounded model needed (§4.5). |
| TD-27 Existing suppliers, private quotes, rate agreements, call-offs | absent (adjacent) | supplier invites run seller → buyer (`docs/design/supplier-invites.md`, `growth/supplier-invites.ts`); RFQs are open to approved sellers | No buyer-invited supplier, private price, agreement or call-off. |

Counts: present 0, partial 15, absent 11 (TD-02 to TD-27, 26 rows). No row is "not assessed"; runtime behaviour of every row is not assessed.

## 4. Ownership decisions

Each is a **recommendation, owner to confirm** where it is a business choice.

**Owner's decision (2026-11-08):** all five recommendations below accepted: the buying organisation owns a contractor purchase, with distinct purchasing permissions; option B (procurement contexts); receipts by an organisation receiver role and site stock under a custodian role; invoices unchanged. All four §7.1 pilot categories accepted, the pilot's category set to be configurable rather than fixed in code.

### 4.1 Who owns a purchase (project/organisation)

| Today | Evidence |
|---|---|
| Every checkout, cart, BOQ and RFQ is a user's (`customer_id`). | `C/schema-marketplace.ts:91-112`, `C/schema-boqs.ts:14`, `C/schema-rfqs.ts:25` |
| A checkout may be *for* a verified business (`buyer_org_id` + frozen `buyer`), required when `project_id` is set. | `C/schema-marketplace.ts:124-127`, checks `commerce_checkouts_project_ck`, `_buyer_ck` |
| Any member may choose the business on the shop path; owners only on the job path and for trade credit. | `C/routes-marketplace.ts:241-252`, `C/routes-procurement.ts:27-32` |

**Recommendation (owner to confirm):** for contractor procurement the **purchasing organisation** (`buyer_org_id`) owns the commitment, the debt and the documents; the user is only the actor (preparer, approver, payer). Require `buyer_org_id` on every purchase that carries a procurement context; add a distinct buy permission (for example `org:purchases:place`, plus `org:purchases:prepare` and approval in TD-05) instead of "any member". A homeowner paying for their own purchase stays a personal checkout. Shared carts keep their current rule: the taker is the purchaser.

### 4.2 Standalone buying without a construction contract

| Option | For | Against (evidence) |
|---|---|---|
| A. Reuse `projects` | Existing site, milestones, list | A project is a homeowner's request: `customer_id`, `service_code`, `path`, `request` are required (`projects/schema.ts:37-60`); it reaches `contracted` only via quotes/contracts (`projects/rules.ts:17-27`); the job path requires `contracted` and the vendor match (`C/procurement.ts:102-103`, `C/materials-list.ts:36-55`). A fake contracted project would enter matching, milestone money, escrow, reviews and KPIs. |
| B. Thin procurement context | Owned by the buying organisation; can link to a project when one exists | New table and a checkout column |

**Recommendation (owner to confirm): B.** Add a `procurement_contexts` table (suggested columns: `id`, `buyer_org_id`, `name`, `kind` `standalone|project`, `project_id` nullable, `site_address_id` (an organisation address), `site_state_code`, `status` `open|closed`, `created_by`, `version`, timestamps). BOQs, RFQs, saved purchases and checkouts reference it. Reasons:

- `commerce_checkouts.project_id` is plain text with no foreign key (`migrations/0053_procurement.sql:1-3`) and is frozen by the terms trigger; a new `procurement_context_id` column can be added to that trigger the same way, and the job path can set both (V3 unchanged).
- The existing free-text `client_label`/`project_label` (trade-extras E1, `C/schema-marketplace.ts:129-130`) shows the need but carries no site, ownership or access control.
- Checkout must then accept an **organisation address** as the site (today `C/checkout-pricing.ts:173-178` accepts only the user's own). This is the one cross-cutting change TD-02/TD-04 must plan for.

Number the migration and ADR when TD-02 is claimed (latest migration today: `0169_network_licences.sql`).

### 4.3 Receipt ownership

Today the seller (or carrier) records delivery with proof and `received_by` (`C/work.ts:634`), and the buyer can only acknowledge the whole order (`C/work.ts:708`) or claim damaged lines. **Recommendation:** a goods receipt is the **buying organisation's** record, made by its authorised receiver at the context's site, per shipment and order line, stored in core-api Commerce beside `materials_orders` (new receipt and receipt-line tables, append-only with reversal). The seller's POD stays logistics evidence and never sets accepted quantities. Ops reads both. (Owner to confirm only the receiver role; the separation itself follows roadmap §3.)

### 4.4 Invoice ownership

Today the **seller issues** the goods tax invoice, one per seller order, held and numbered by Payments, naming the business buyer when there is one (`C/work.ts:233-256`; `P/invoices/goods.ts:238` requires the supplier GSTIN to be the payee's); credit notes follow cancellations, claims and returns. This is the marketplace (seller-as-supplier) model. **Recommendation:** keep it. A PO (TD-06) and a receipt (TD-10) are separate records; TD-15 matches Payments' invoices by hold to receipts. Supplier invoices captured for off-platform suppliers (TD-27) are evidence only, never re-issued. Platform resale stays a separate owner decision (roadmap §3).

### 4.5 Site stock owner vs seller inventory

Seller inventory is per offer and location (`commerce_price_items.stock_on_hand/stock_reserved`, movements append-only, `C/schema.ts:84-207`) and must stay the seller's. **Recommendation:** TD-26 builds a separate quantity ledger owned by the **buying organisation**, keyed by procurement context (site/store), variant and unit, fed only by accepted receipt lines; it never writes `commerce_price_items` and carries no valuation (Payments stays the money ledger). Custodian is a role at the site, not an owner (owner to confirm the custodian roles).

## 5. Existing sample, warranty, seller API/POS/Tally and stock flows

| Flow | Routes | Tables | Tests | Note for TD |
|---|---|---|---|---|
| Samples | `GET /v1/orgs/:orgId/samples`, `PUT /v1/orgs/:orgId/offers/:offerId/sample`, `GET /v1/commerce/variants/:variantId/samples` (`C/routes-samples.ts:86-125`); cart `PUT/DELETE /v1/cart/samples/:variantId` (`C/routes-marketplace.ts:553-581`); seller offer page `apps/seller/src/app/(hub)/offers/[offerId]/page.tsx:78` | `commerce_sample_offers`, `commerce_cart_samples`, `commerce_sample_refunds` (`C/schema-samples.ts`); `materials_orders.sample` | `T/sample-rules.test.ts`, `T/samples.test.ts` (23), `apps/web/e2e/samples.spec.ts` | Personal shop samples; explicitly not for job purchases (`docs/design/samples.md` §1). TD-10 needs an approval record linking a delivered sample to a BOQ line/spec revision. |
| Warranty | `/v1/warranties`, `/:id`, `/:id/documents` (`aftersales/routes.ts:143-171`); claims `/v1/orgs/:orgId/warranty-claims/*` (`routes-requests.ts:458-516`); warranty returns via `C/returns.ts:465` (`kind = 'warranty'`); Ops `/admin/warranties` | `aftersales_warranties`, `aftersales_service_requests`; `commerce_returns.kind` | `T/aftersales-warranties.test.ts`, `T/aftersales-requests.test.ts`, `apps/web/e2e/warranties.spec.ts` | Post-acceptance defects path for TD-10/11. `WARRANTY` `aftersales/rules.ts:18`. |
| Seller API | `/seller-api/v1/{me,offers,offers/:id,stock,prices,orders,orders/:id,orders/:id/accept}` (`sellerapi/routes-api.ts:128-294`), batch ≤100 (`api-rules.ts:10`); key scopes `sellerapi:*` (`packages/authz/src/permissions.ts`) | via `commerce_price_items`, movements `source = 'sync'` | `T/sellerapi.test.ts` (15), `T/sellerapi-rules.test.ts`, `apps/seller/e2e/integrations.spec.ts` | No idempotency key or observed-at on stock writes. |
| Webhooks | `/v1/orgs/:orgId/webhooks*`, deliveries and replay (`sellerapi/routes-hub.ts:90-283`) | `sellerapi_webhook_endpoints/_deliveries/_attempts` | as above | Delivery failure visibility exists for outbound events. |
| Tally | settings, export, imports, apply (`sellerapi/routes-hub.ts:312-439`); page `apps/seller/src/app/(hub)/integrations/tally/page.tsx` | `sellerapi_tally_settings`, `sellerapi_tally_imports` (`previewed → applied`, rows/results JSON) | `T/tally-rules.test.ts` (16), `T/tally-fixture.ts` | Mapping preview and per-row results exist; no "last successful sync" or conflict surface. |
| Offer file sync | `POST /v1/orgs/:orgId/offers/sync`, Ops `/admin/commerce/offers/sync` (`C/routes-offers.ts:173,372`) | offers, movements | `T/commerce-offers.test.ts` (16) | Same freshness gap. |
| POS | `/v1/orgs/:orgId/pos/*` (devices, blocks, catalogue, sync, bills, returns, credit, day-end, GST report; `pos/routes.ts:74-381`); pages `apps/seller/src/app/(hub)/pos/*`, `(pos)/pos/page.tsx` | `pos_settings, pos_devices, pos_series, pos_number_blocks, pos_bills, pos_returns` (`pos/schema.ts`); movements `source = 'pos'/'pos_return'` with ref | `T/pos.test.ts` (15), `T/pos-rules.test.ts`, `apps/seller/e2e/pos.spec.ts` | Offline device sync exists; its conflict handling is a model for TD-26 offline drafts. |
| Seller stock | `PUT /v1/orgs/:orgId/offers`, `GET …/offers/:offerId/movements` (`C/routes-offers.ts:150,195`); reservations `C/stock.ts` | `commerce_price_items`, `commerce_stock_reservations`, `commerce_stock_movements` (append-only trigger) | `T/commerce-offers.test.ts:521-547`, `T/commerce-offer-rules.test.ts` | `stock_reserved <= stock_on_hand` is a DB check, so a count cannot drop below reservations. Movement has no reason text. |
| Buyer site stock | — | — | — | Absent (TD-26). |

## 6. Roadmap leads and where the product stands

The roadmap's leads (roadmap §3 and §4) against this codebase at the audited commit; behaviour not run.

| Roadmap lead | In this product |
|---|---|
| Wallet/vault (§3 "Wallet/vault") | none (deferred, roadmap §3) |
| Buyer bank transfer (TD-13) | provider-verified credit only; a typed UTR is never settlement (roadmap §3) |
| Supplier credit (TD-17) | absent |
| PDF BOQ (TD-02) | first sheet XLSX/CSV only |
| Checkout reservations (TD-07) | present (`C/stock.ts`) |
| Transport selection/consolidation (TD-24) | absent |
| Restock suggestions, inventory adjust (TD-22, TD-08) | low-stock alert only; no reasoned adjustment |
| Outlets (TD-08) | `commerce_locations` |
| Upstream purchases (TD-22) | dealer upstream catalogue, ordering through the cart |
| Substitutions, voice (TD-20, TD-25) | alternatives; voice seam only |
| Vendor scorecards (TD-18) | absent for suppliers |
| POS offline order/return | POS module |

Goods receipts (GRN), partial payments, site inventory and rate agreements are new work (TD-10, TD-16, TD-26, TD-27).

## 7. Pilot categories, measurement support, smallest scope and fixtures

### 7.1 What the code supports today

| Measure | Support | Evidence |
|---|---|---|
| Count / pack | full: integer quantities in UQC units (`NOS, PCS, BOX, BAG, ROL, SET`) | `C/rules.ts:72-84` |
| Area → boxes/rolls | full for categories with `coverage_per_box`/`coverage_per_roll` (sqft/sqm), with tile wastage 10% (setting) | `catalogue/boq-candidates.ts:95-117`, `C/boq-rules.ts:45,336-362` |
| Litres → packs | full where pack litres are known; paint wastage 0 | same |
| Weight, length, volume | sell in `KGS`, `MTR`, `LTR` as integers only; variant net quantity `numeric(12,3)` in `g, kg, ml, l, mm, cm, m, m2, pcs` | `catalogue/rules.ts:30`, `catalogue/schema.ts:124-160` |
| Receiving measurement (gross/tare/net, tickets, lengths) | none | — |
| Lot/batch, shade/calibre, certificates | none on orders; BIS fields on products only | `catalogue/schema.ts:47-113` |
| Seeded categories | 12, interiors-led: tiles, laminates-veneers, plywood-boards, flooring, wallpaper, louvers-panels, sanitaryware, faucets, kitchen-hardware, lighting, paints, adhesives-tools | `catalogue/seeds.ts` |

**Recommended pilot categories (hypothesized, owner to confirm with pilot contractors):** tiles (box with coverage; also the shade/batch case), tile adhesive/grout and wall putty (bags, count), paints (litres to packs), plywood/laminates (sheets, count). They need only count/pack and the two existing conversions. **Out of pilot until TD-10 adds receiving profiles:** cement by weight verification, TMT steel (grade/diameter/length/weight basis), sand/aggregate (volume basis), pipes (length). Bagged cement can still be bought as `BAG` counts, with no weight check.

### 7.2 Smallest scope for TD-02 (after the §4.2 decision)

1. **Ownership columns:** `commerce_boq_imports` gains `buyer_org_id` (nullable for personal) and `procurement_context_id` (nullable); access by organisation permission when set.
2. **Provenance per row:** extend `BoqRow` with `source {sheet, line, page|null, cells}` and keep `rowNo` as the stable source ID; record corrections as an append-only history (or in the audit with before/after) instead of overwriting `item/quantity/unit`.
3. **Reader:** read every sheet (sheet name per row), flag ambiguous decimals (`1,200`, `1.200`) and merged headings for review instead of guessing (`boq-file.ts:125`); send `sheet/line` to the API.
4. **Source retention:** keep the uploaded file as media with an access-restricted purpose and retention, following `media/purposes.ts`.
5. **PDF:** reviewed draft rows via the existing AI PDF document part used by listing extraction (`docs/design/listing-extraction.md`; `packages/ai`), each with page and confidence; manual entry always available.
6. **Limits:** show the row limit and accept a large BOQ in resumable batches; cart in batches of ≤50 lines with a visible remainder instead of `CART_FULL` per row.
7. **Lineage:** add a cart-line source table (`cart_line_id, boq_id, row_no, quantity`) so merged rows keep their identities, and freeze `sources[]` into `OrderLine` at checkout. Show conversion detail (coverage, wastage, rounding) per row; `unit_unclear` keeps blocking.
8. **Tests to extend:** `T/boq-rules.test.ts`, `T/boqs.test.ts`, `apps/web/e2e/boqs.spec.ts`; new failure tests for duplicate rows in two rooms, ambiguous decimals, second sheet, 250-row BOQ, merged-row lineage through checkout.

**TD-02 groundwork, built** (Claude Code, 2026-11-07, branch `feat/TD-02-boq-lineage`, migration `0171_boq_lineage`; design in [boq.md](boq.md) B6–B9, §10):

- Items 2, 3, 6, 7 built in full: each row's `source` (sheet, line or page, cells as written) with `rowNo` as its stable id; corrections append-only in `commerce_boq_corrections` (before/after, actor, time); every sheet read; `1,200`, `1.200` and headings flagged for review and held out of the cart, core-api reading the written cell itself; uploads in resumable batches (`commerce.boq.batch_rows`) under the shown row limit; the cart in batches with a visible remainder instead of `CART_FULL` per row; `commerce_cart_sources` keeping merged rows apart, frozen into `OrderLine.sources` at checkout and shown to the buyer as `boqSources`; the conversion's working (coverage, wastage, exact count) per row; `unit_unclear` still blocks.
- Item 4 built: the file kept as Media `boq_source` (the buyer's alone, no staff read), its end set by `commerce.boq.source_retention_days` (365 days, two people to change).
- Item 5 built (2026-11-07, branch `feat/TD-02-pdf-drafts`): the buyer's own PDF read by the AI through the gateway's PDF document part (`boq_pdf_extract`, as listing extraction) into a new BOQ (`POST /v1/boqs/from-pdf`), every row a `pdf_draft` with its page and confidence, unmatched and out of the cart until the buyer accepts it as read, corrects it or leaves it out; the answer held to its schema and to B7's reader (`1,200` and words wait); refused when AI is off or the file is not the buyer's; typing or pasting the rows always available ([boq.md](boq.md) B9, §5.7).
- Item 8: the tests listed above, with the §7.4 fixtures generated in the tests (two sheets with a title row and a merged heading, `1,200` and `1.200`, a tile in two rooms, 250 rows).
- **Waits for the owner:** item 1 (ownership columns and organisation access, §4.1, §4.2). The new tables reach a BOQ by its id only, so adding `buyer_org_id` and `procurement_context_id` to `commerce_boq_imports` later needs no change to them. Also to confirm: keeping `.xlsx` files without a virus scan (boq.md Q6) and the retention period (Q7).

### 7.3 Smallest scope for TD-08

1. **Seller readiness view:** one read model over party status (`network/store.ts:35`), bank/GST verification, category approvals (`category-rules.ts:15`), brand authorisations and locations lacking a pickup contact; shown in Seller Hub onboarding. No new verification process.
2. **Stock freshness:** add `stock_observed_at`, `stock_source`, `stock_synced_at` to `commerce_price_items`; every stock write (edit, file sync, API, Tally, POS) carries an observation time and is refused (recorded, not applied) when older than the current one; category/source freshness limits as settings; buyer-side `confirmed/stale/confirmation required`.
3. **Idempotent connectors:** Idempotency-Key or per-item observation on `/seller-api/v1/stock` and `/prices`; per-connector last successful sync and last failure surfaced in Seller Hub integrations.
4. **Reasoned adjustments:** movement kinds `received`, `damaged`, `counted` with reason and actor (extend `commerce_stock_movements_ck`); the existing `stock_reserved <= stock_on_hand` check keeps reservations safe.
5. **Duplicate offers:** already prevented per seller/variant/location (unique indexes); add a duplicate-variant warning at listing proposal only if the pilot shows it.
6. **Tests to extend:** `T/commerce-offers.test.ts`, `T/sellerapi.test.ts`, `T/tally-rules.test.ts`, `T/pos.test.ts`, `apps/seller/e2e/integrations.spec.ts`; new failure tests for an old feed after a POS sale, a replayed API batch, a count below reserved, a stale offer at checkout.

**TD-08a, built 2026-11-07** (items 2 to 4 without the buyer side; `offers.md` §3.1, `seller-api.md` K6; migration `0170_stock_freshness`): `commerce_price_items` gained `stock_observed_at`, `stock_source` (`manual`, `file`, `api`, `tally`: the sources that count; a sale or a POS bill moves stock but confirms no count, so `pos` and `order` are not sources) and `stock_synced_at`, plus `stock_moved_at` (the last movement of on hand, a counter sale at its bill time). Every count (Seller Hub's save, the file sync, the seller API, Tally, a `counted` adjustment) carries its observation; one seen before the later of the two is recorded as a superseded movement and not applied (`stale_ignored`, or the file row's `stock_stale`), and an unrelated edit or a sale never refreshes the count's time. `/seller-api/v1/stock` and `/prices` take an `Idempotency-Key` (one effect per batch, its saves, run and answer in one transaction) and per-item `observedAt`; a Tally preview takes `observedAt`. `commerce_stock_syncs` records each seller's API, Tally, file and counter runs (`GET /v1/orgs/:orgId/stock/syncs`); the Seller Hub integrations display of it is TD-08b's. Movement kinds `received`, `damaged`, `counted` need a reason and an actor and record before and after (`POST /v1/orgs/:orgId/offers/:offerId/adjustments`, idempotent, 409 `STOCK_BELOW_RESERVED`): the manual correction path while a seller's system is down. Freshness limits are settings `commerce.stock.fresh_hours.{manual,file,api,tally}` (72, 48, 24, 48 hours; owner to confirm). Left for TD-08b: buyer-side confirmed/stale/confirmation required, the reconfirmation workflow, Seller Hub screens for adjustments and sync status, and the seller readiness view (item 1).

**TD-08b, built 2026-11-07** (item 1, item 2's buyer side and item 3's Seller Hub side; `seller-hub.md` §3.1, `offers.md` §3.1, `seller-api.md`, `storefront.md` §10a; no migration, no new setting): `GET /v1/orgs/:orgId/network/readiness` (`org:network:read`) reads the party's status, PAN/GST/registered address and payout account state, category approvals (approved, asked, refused with the note), brand claims and authorisations, and each pickup address with whether it is a permitted origin (open, with a pickup contact; its city is its coverage) and its offers on sale by stock freshness; `missing` names each item (`business_details`, `pan_unverified`, `gstin_unverified`, `registered_address`, `pickup_address`, `pickup_contact`, `category`, `application_unsent`, `application_refused`, `payout_account`, `payout_attention`, `stock_unconfirmed`) with the Seller Hub page that fixes it; Seller Hub's onboarding shows it as "Where you stand". The buy box's offers carry `stockFreshness` and `stockCountedOn` (the count's IST date; Ops' buy box the moment), and the seller's offers `stockFreshness`, judged on the server under `commerce.stock.fresh_hours.*`; the product page and compare page say "counted on <date>", "last counted on <date>; the seller confirms it when accepting your order" or "not counted online…", never the count and never as a reservation (cart, checkout and reservations unchanged). Seller Hub's offers list says each count ("Counted…", "Count again…", "Not counted yet") with a "To count again" figure and filter; its API keys and Tally pages show each connector's last clean run and last failure. Still open for TD-08: the reconfirmation workflow (a request with a deadline and expiry) (TD-08c below closes the Seller Hub form), and the owner's choice on a feed that always lags (`offers.md` §3.1).

**TD-08c, built 2026-11-07** (item 4's Seller Hub side, the roadmap's "accessible manual correction path when the external system is down, with reconciliation on recovery"; `offers.md` §3.1, `seller-hub.md` §4.2; no core-api, contract, migration or setting change): Seller Hub's offer page has "Adjust stock" for owners on tracked stock at a pickup address (received, damaged or lost, counted; units; a reason of 3–500 characters) and a one-tap "Confirm this count", also on each "Count again" row of the offers list (a `counted` adjustment of the on hand shown, reason "Confirmed as counted"). Every count is observed at the moment the page read the offer, so a sale, return or newer count since keeps it out (`stale_ignored`, said in words) rather than undoing it; a hold never changes on hand and a count below reserved is refused. Each form carries its own Idempotency-Key, so a double submit moves stock once. Reconciliation on recovery is TD-08a's ordering: the seller's connector counts observed after a manual correction apply, older ones are kept out. Tests: `apps/seller/test/adjustments.test.tsx`, `offers-page.test.tsx`; `apps/seller/e2e/seller.spec.ts` confirms a count and records units received. Still open for TD-08: the reconfirmation workflow and the owner's choice on a feed that always lags.

### 7.4 Fixture set

| Exists | Where |
|---|---|
| Customer, seller `ORG_B` with GSTIN, site address, project, tile and adhesive prices | `T/commerce-fixtures.ts:23-32` |
| Second seller, delivery contact | `T/marketplace-fixtures.ts:20-23` |
| Contracted job with milestones | `T/procurement-fixtures.ts:12-17` |
| Design-firm trade buyer | `T/trade-fixtures.ts:4-21` |
| 50-row BOQ catalogue and rows (putty, tiles…) | `T/boqs.test.ts:395-480` |
| Tally XML/CSV sample | `T/tally-fixture.ts` |
| Stack smoke seller (Kaveri), tiles and adhesive, two sellers | `scripts/smoke-materials.ts`, `scripts/smoke-marketplace.ts` |
| Staging seed: 12 categories, cities, stages, approval drafts, CRM leads; **no sellers, offers, BOQs or RFQs** | `services/core-api/src/seed-demo.ts`, `seed-catalogue.ts` |

| Needed (synthetic; real redacted documents not available) | For |
|---|---|
| Contractor organisation with owner, member-engineer, accountant; a second organisation for cross-org refusal | TD-01 ownership, TD-05 |
| Organisation site address and a standalone procurement context | §4.2 |
| BOQ files: two-sheet XLSX with title rows and merged headings; CSV with `1,200` and `1.200`; duplicate tile line in two rooms; `unit_unclear` rows; 250 rows; a text PDF and a scanned PDF | TD-02 |
| Three sellers in one city: verified, in review, missing bank; category approved/requested; two outlets, one without pickup contact | TD-08, TD-03 |
| Offers with tracked stock and live reservations; one stale offer; an API feed older than a POS sale; a Tally import with an unknown and a duplicate SKU | TD-08 |
| Tile, adhesive, paint and plywood variants with coverage, pack litres and shipping dims | TD-02/03 conversions, TD-19 |
