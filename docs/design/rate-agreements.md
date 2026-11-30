# A business's own suppliers, private quotations, rate agreements and call-offs

| | |
|---|---|
| **Status** | Built 2026-11-13 (plan TD-27, branch `feat/TD-27-rate-agreements`, migration `0181_rate_agreements`); waits for the lane's batch gate with TD-10 and TD-14 |
| **Plan task** | TD-27 ([product plan](../../PRODUCT_PLAN.md) §4; [roadmap](procurement-roadmap.md) TD-27 row) |
| **Inputs** | [TD-01 audit](procurement-journey-audit.md) (§3 row TD-27; §4 organisation-owned purchasing); [rfqs.md](rfqs.md) (R1–R12); [purchasing.md](purchasing.md) §7–§9 (P5, P6, P10–P20); [offers.md](offers.md) (offers, MRP O10, TD-08 readiness); [supplier-invites.md](supplier-invites.md) (the seller-led invite this mirrors the other way) |
| **Deployable** | `services/core-api` module `commerce`; `packages/contracts` (OpenAPI); `apps/web` (the buyer, en/hi/kn); `apps/seller` (Seller Hub, English) |

## 1. Purpose and boundary

A contractor already buys from a few dealers it trusts, at rates it negotiated. This brings those
relationships onto the platform without making them public: the business **invites its supplier**,
which joins with its own organisation; the business **asks it alone for a quote**; the two **agree
rates in versions** the supplier confirms; and the business **calls goods off** at those rates,
each call-off approved, priced, held, paid and issued as any purchase of the business.

Split for building (one branch, in order): **TD-27a** supplier links and private quotations (A1,
A2); **TD-27b** agreements and their versions (A3, A4); **TD-27c** call-offs (A5–A8).

It does **not**: send any message from {Brand} to a supplier (the business hands over the code
itself, as supplier-invites.md Q1 the other way); make an agreement-only offer that is hidden from
the public buy box (§7); reserve stock or credit for an agreement; amend a placed order's quantity
or price (purchasing.md §9.6); build budgets (TD-14), receipts (TD-10), invoice matching (TD-15) or
supplier credit (TD-17).

| # | Invariant |
|---|---|
| A1 | **One identity, joined by the supplier.** A business (`org:purchases:place`) invites with a one-time 12-character code; a member of the supplier who manages its offers (`org:offers:manage`) joins with **its own organisation**, so no second account or organisation is made. A code is used once; a supplier is joined to a business once at a time (409 `SUPPLIER_ALREADY_LINKED`); a business is never its own supplier. The supplier is verified and made ready to sell as any seller (TD-08's readiness); the business sees whether it is `ready`. Either side ends the link; its agreements end and its open private quotes close with it. At most `commerce.suppliers.open_invites` invites wait. |
| A2 | **A private quotation is an RFQ asked of one supplier.** `privateSellerOrgId` on a business's RFQ (rfqs.md R12): only that supplier sees it (inbox, by id) and bids; another seller is told it does not exist, whatever its categories. Its bid is checked as any bid (its own offer on sale, category approval, serviceability, MRP). The business reads, compares, asks approval for and orders it as any of its RFQs. |
| A3 | **An agreement in versions.** Proposed by one who places, for a joined supplier; each version's terms are written once (a trigger refuses any change): lines by **offer** (fixed price before GST, a minimum per call-off, the units agreed over its life) or by **category** (a discount off the supplier's offer price then, a minimum), the **value** agreed over its life, a **minimum order**, the **sites** it covers (all, or named), **validity** (at most `commerce.rate_agreements.longest_days`), payment terms and a note, and the private **quote** it came from. The supplier confirms or rejects the version waiting; a new version withdraws one still waiting and leaves the one in force standing until confirmed (`basedOn`: 409 `AGREEMENT_CHANGED`). An offer line's price with GST and levies is never above the offer's MRP. Freight is quoted for each call-off, never agreed; GST is the product's rate then. |
| A4 | **Its standing is read against the day**: `proposed`, `not_yet`, `active`, `expired` or `ended`; no sweep. Its terms are read by its two parties only; another buyer, another seller and the public never reach them (404 by id, absent from every list, never read by the buy box, search or a storefront). |
| A5 | **The agreed price is the business's own.** A call-off line is priced at the version in force: the offer line's price, or the category offer's price less the discount (rounded down to the paisa). Only the agreement's business drafts and places call-offs on it; `GET …/compare` sets each agreed price beside the supplier's public price and the market's best other offer at the site, for the business only. |
| A6 | **A call-off is an ordinary purchase at the agreed rate.** Drafted (`org:purchases:prepare`) for an open site with an address, at each line's minimum, covered by the agreement; placed (`org:purchases:place`) as a checkout at `unitPricePaise` (as an accepted bid, rfqs.md R5): the business's approval policy checks it (subject `call_off`, purchasing.md P12), its stock is held, its freight and promise quoted, and its paid orders get purchase orders (P15). The supplier must be able to sell (409 `SELLER_INELIGIBLE`) and the business verified (422 `BUYER_NOT_VERIFIED`). A draft priced on an earlier version, or an agreement not in force today, is refused (409 `AGREEMENT_CHANGED`, `AGREEMENT_EXPIRED`, `AGREEMENT_NOT_OPEN`), as is asking approval for it. **Prices when placed (review M2, M3):** a category line is the offer's price at the call-off less the discount, read again when it is placed and again under the agreement's lock: a draft whose price moved is drafted again (409 `CALL_OFF_PRICE_CHANGED`), so neither the buyer nor an approval of the old amount passes a changed price. Every line's agreed price with GST and levies is held under the offer's MRP when proposed, confirmed (409 `AGREEMENT_ABOVE_MRP`), drafted and placed (`above_mrp`), as the MRP or the GST rate may move. One offer appears once in a call-off (`offer_twice`). |
| A7 | **Capacity used once, given back once.** Placing takes the agreement's row lock first and counts every call-off `placing` or `placed`, less lines given back: one that does not fit the units or value left is refused (409 `AGREEMENT_CAPACITY`, with `problem`), so two call-offs never take the same units. Units are counted by **what a line is** (its offer, or its category), not by its number, so a later version that renumbers or reorders its lines moves no units between them (review M1). A checkout that lapses unpaid makes its call-off a draft again; an order of it cancelled (by anyone, before or after acceptance) gives its lines back, once. |
| A8 | **Existing orders never change silently.** A new version, an expiry or an end changes no placed order or purchase order: their prices were frozen at checkout. Ending an agreement cancels its drafts (their approval requests stale) and leaves placed orders standing. |

## 2. Data model (`core_api`, migration `0181_rate_agreements`)

- `commerce_supplier_links` (`csl_`): `buyer_org_id`, `seller_org_id` (null until joined), `code` (unique, kept), `label` (the business's name for it), `status` (`invited`, `active`, `withdrawn`, `ended`), who and when invited, accepted and ended (`ended_side`), `version`. One `active` link per business and supplier (partial unique index).
- `commerce_rate_agreements` (`rag_`): the two parties, `supplier_link_id`, `name`, `status` (`proposed`, `active`, `ended`), `version_in_force`, `latest_version`, who made and ended it, `version`.
- `commerce_rate_agreement_versions`: (`agreement_id`, `version`) key, `status` (`proposed`, `confirmed`, `rejected`, `withdrawn`, `superseded`), `terms` (A3), who proposed and decided, `decision_note`. A trigger keeps the terms as written.
- `commerce_call_offs` (`cof_`): the agreement and the version that priced it, the parties, `procurement_context_id`, `status` (`draft`, `placing`, `placed`, `cancelled`), `lines` (agreement line, offer, variant, units, agreed unit and amount, the order carrying it, `released`), `amount_paise`, `wanted_by`, `note`, `checkout_id`, who drafted and placed it.
- `commerce_checkouts.call_off_id`; `commerce_rfqs.private_seller_org_id` (only with a business); `commerce_purchase_approvals.subject_kind` takes `call_off`.

## 3. State machines

Link: `invited` → `active` (the supplier joins) · `withdrawn` (the business); `active` → `ended` (either). Agreement: `proposed` → `active` (a version confirmed) · `ended`; `active` → `ended`. Version: `proposed` → `confirmed` · `rejected` · `withdrawn`; `confirmed` → `superseded`. Call-off: `draft` → `placing` (its checkout opened) · `cancelled`; `placing` → `placed` (paid) · `draft` (lapsed). Every move is audited in its transaction with ids and counts, never terms or notes.

## 4. API

| Route | Auth (active organisation) | |
|---|---|---|
| `GET /v1/orgs/:orgId/suppliers` | `org:purchases:read` | The business's links: status, the code while invited, the supplier's name and `ready` |
| `POST …/suppliers` | `org:purchases:place` | `label`; 409 `SUPPLIER_INVITES_LIMIT` |
| `POST …/suppliers/:linkId/end` | `org:purchases:place` | Withdraw an invite or end a link (A1) |
| `POST …/suppliers/:linkId/quote-requests` | `org:purchases:prepare` | A2: `RfqBody` (the maker's own address, as every RFQ); Idempotency-Key; 409 `SUPPLIER_NOT_ACTIVE` |
| `GET /v1/orgs/:orgId/buyer-links` | `org:orders:read` (supplier) | Its buyers |
| `POST …/buyer-links/accept` | `org:offers:manage` (supplier) | `code`; 404 `INVITE_UNKNOWN`; 409 `SUPPLIER_ALREADY_LINKED`; 422 `SUPPLIER_OWN_BUSINESS` |
| `POST …/buyer-links/:linkId/end` | `org:offers:manage` (supplier) | |
| `GET`/`POST /v1/orgs/:orgId/rate-agreements` | read / `org:purchases:place` | List; propose (`supplierLinkId`, `name`, `terms`): 409 `AGREEMENT_LIMIT`, `SUPPLIER_NOT_ACTIVE`; 422 `RATE_TERMS_INVALID` with `problems` |
| `GET …/rate-agreements/:agreementId` | `org:purchases:read` | Versions, the one in force, standing, units and value used and left |
| `POST …/:agreementId/versions` | `org:purchases:place` | `basedOn`, `terms`: 409 `AGREEMENT_CHANGED`, `AGREEMENT_NOT_OPEN`, `AGREEMENT_VERSIONS_FULL` |
| `POST …/:agreementId/end` | `org:purchases:place` | A8 |
| `GET …/:agreementId/compare?contextId=` | `org:purchases:read` | A5 |
| `GET`/`POST …/:agreementId/call-offs` | read / `org:purchases:prepare` | Draft: `contextId`, `lines` (`lineNo`, `quantity`, `offerId` for a category line), `wantedBy`, `note`; 422 `CALL_OFF_INVALID` with each line's `problem`; 409 `AGREEMENT_CAPACITY`, `AGREEMENT_EXPIRED`, `AGREEMENT_NOT_OPEN`, `CALL_OFF_LIMIT` |
| `GET …/call-offs/:callOffId` | `org:purchases:read` | |
| `POST …/call-offs/:callOffId/approval` | `org:purchases:prepare` | P11's request for the draft as it would be placed |
| `POST …/call-offs/:callOffId/place` | `org:purchases:place` | `contact`, `floor`, `note`, `expectedPayPaise`; Idempotency-Key; answered as `POST /v1/checkouts` (A6, A7) |
| `POST …/call-offs/:callOffId/cancel` | `org:purchases:prepare` | A draft only (409 `CALL_OFF_NOT_DRAFT`) |
| `GET /v1/orgs/:orgId/supplier-agreements[/:agreementId]` | `org:orders:read` (supplier) | Its own agreements, the business named |
| `POST …/supplier-agreements/:agreementId/versions/:version/decision` | `org:offers:manage` | `confirm` or `reject`: 409 `AGREEMENT_CHANGED`, `AGREEMENT_EXPIRED` |
| `POST …/supplier-agreements/:agreementId/end` | `org:offers:manage` | |

Changed routes: `RfqDto` gains `privateSellerOrgId`; Seller Hub's `SellerRfqDto` gains `private`. Every write is limited per person (`commerce.rate_agreements.writes_per_hour`); switched off (`commerce.rate_agreements.enabled`), nothing new is invited, joined, proposed, confirmed or called off (409 `RATE_AGREEMENTS_OFF`) and what exists stays readable.

## 5. Settings

All Commerce's, in force once saved, each for the owner to confirm: `commerce.suppliers.open_invites` (20), `commerce.rate_agreements.enabled` (on), `.live_per_business` (100), `.lines_per_agreement` (100, at most 200), `.longest_days` (366), `.versions_per_agreement` (50), `.draft_call_offs` (50) and `.writes_per_hour` (60). The prices, minimums, units, value, sites and validity are each agreement's own.

## 6. Web

Buyer (English, Hindi, Kannada; Hindi and Kannada machine drafts): `/account/purchases/suppliers?for=<business>` lists the business's suppliers with the code to hand over while an invite waits, the invite form, and each joined supplier's links to ask for a quote and to propose an agreement; `/account/purchases/agreements?for=` lists the agreements; `/account/purchases/agreements/<id>` shows the version in force and every version, what is used and left of each line, the call-offs, the form that drafts one for a site, and for each draft the buttons that ask approval, place it (to the payment) or cancel it. A request for approval of a call-off is named as such on the approvals pages.

Supplier (Seller Hub, English): `/buyers` joins a business with its code and lists the businesses joined; `/agreements` lists its agreements and `/agreements/<id>` shows the terms with the buttons that confirm or reject the version waiting, and end it. A private quote shows as such in the RFQ inbox.

## 7. Left, and for the owner

- **Batch 10 review (2026-11-13):** a call-off line keeps `releasedQuantity`, the units its order's
  seller closed and will not send (goods-receiving.md R2), given back to the agreement exactly and
  once when the rest is closed (`restClosed`); a cancelled order still gives the whole line back
  (`released`). A shortage settled by a claim or a refund after delivery (TD-11) gives nothing
  back to the agreement. An order sent in parts is never cancelled whole by Ops (purchasing.md
  §10.6). A call-off is placed with its own approval only; a request of its own still in play
  ends with the placing; a confirmed version ends the requests of drafts priced on an earlier
  one; and a call-off whose checkout lapses after its agreement ended, or left the version that
  priced it, is cancelled rather than drafted again. **Owner to confirm (L3):** a receiver (TD-10)
  reads the business's agreed rates through `org:purchases:read`.

- **Notes from the review (2026-11-13):** Ops' `/admin/rfqs` lists every RFQ with its bids, private quotations included (staff with `commerce:read`, scoped to their cities): the owner to confirm that Ops may read a business's private prices. `compare` shows each seller's public list price, not the business's own trade-tier price on it, so the market may be a little cheaper for the business than shown.

- **Agreement-only offers** (the roadmap's "not shown publicly unless it chooses"): a supplier invited by a business is not listed anywhere by being joined, and nothing of the link, its quotes or its rates is public; but a call-off buys from one of the supplier's **offers on sale**, which, like every offer today, the public buy box shows at its own list price. An offer kept off the public storefront and sold through agreements only needs every public read (about twenty: buy box, search, compare, storefront, insights, ads, POS) to leave it out while checkout, stock and recovery accept it. **Owner to decide** whether to build it.
- **A quote's source document and reviewed extraction** (a dealer's PDF quote read into terms): terms are entered by hand (manual reviewed entry); `sourceBidId` names the private quote it came from. TD-20 brings document reading.
- **Not built:** the supplier proposing terms (it confirms or rejects; the business proposes); site/region scope by PIN code or state (sites are named); quantity bands with different prices; agreements per variant without an offer (an offer fixes the origin and unit); a message to the supplier that a version waits or to the business that it was decided (each sees it on its page); amending or partly cancelling a placed call-off (purchasing.md §9.6); Ops' view of agreements; Seller Hub in Hindi and Kannada; no e2e test on the new screens.
- **For the owner:** Q1 who proposes and ends an agreement (built: those who place, `org:purchases:place`; a purchaser drafts call-offs); Q2 should the supplier's member who joins or confirms be an owner only (built: `org:offers:manage`); Q3 a call-off's checkout is paid at the checkout (no trade credit or EMI): keep?; Q4 the defaults in §5.
