# Purchasing ownership: a business's purchases and sites

**Status:** built for BOQs (plan TD-02 item 1, 2026-11-08), RFQs made from them (TD-03,
2026-11-10, [rfqs.md](rfqs.md) §10), and saved purchases, a site's address and a checkout for a
site (TD-04, 2026-11-11, §7; built, waits for its gate), approval before a purchase is placed
(TD-05, 2026-11-11, §8; built, waits for its gate), purchase orders (TD-06, 2026-11-12, §9;
built, waits for its gate), and budgets per site and category with their commitments and
overspends (TD-14, 2026-11-13, §10; built, waits for its gate). Source of the decisions: the
[TD-01 audit](procurement-journey-audit.md) §4, accepted by the owner on 2026-11-08.

## 1. Purpose and boundary

A contractor or design firm buys materials as a business, for sites. Today every cart, BOQ and RFQ
is a person's. This document says who owns a business's purchases, who may prepare them, and how
they are grouped by site, without making a fake project for a site the platform has no contract
for. Money, invoices and stock keep their owners: Payments' ledger, the seller's invoice (audit §4.4)
and the seller's inventory (§4.5).

## 2. Decisions

| # | Decision |
|---|---|
| P1 | **The buying organisation owns its purchases.** A business's BOQ (and, with TD-03 to TD-05, its RFQs, saved purchases and checkouts) belongs to the business; the member is only the actor. Members of the session's **active organisation** act for it, with permissions, not membership alone: `org:purchases:read` (owners, members, purchasers) and `org:purchases:prepare` (owners and the **purchaser** role, for `vendor` and `trade_buyer` businesses; no money, no team). Placing an order and approving it come with TD-04 and TD-05; until then a business's RFQ is ordered for it by an owner (`org:money:manage`, TD-03, owner to confirm). A person buying for themselves stays a personal purchase. |
| P2 | **Procurement contexts, not fake projects.** A business's site or job is a `commerce_procurement_contexts` row: its name, `standalone` or `project` (then naming a project the business is contracted for), `open` or `closed`. One open context per name in a business (case-insensitive); at most 200 open at once; a closed one keeps what was bought for it and takes nothing new. A context is never a project: it enters no matching, milestone money, escrow, reviews or KPIs. Its site address, and checkout taking an organisation address as the site, come with TD-04. |
| P3 | **Roles still to build** (owner's decision, 2026-11-08): goods receipts are the buying organisation's records, made by a **receiver** role at the site (TD-10); site stock is a buyer-owned ledger kept by a **custodian** role (TD-26). |
| P4 | **Pilot categories are configurable** (owner, 2026-11-08): tiles, bagged adhesive/grout/putty, paints and plywood/laminates to start, held as a setting, not fixed in code, when the first feature that limits by category needs it (TD-03). |

## 3. Data model (`core_api`, migration `0172_procurement_contexts`)

- `commerce_procurement_contexts`: `id` (`pcx_`), `buyer_org_id`, `name` (1–80), `kind`, `project_id` (only for `project`), `status`, `created_by`, `version`, timestamps.
- `commerce_boq_imports.buyer_org_id` (null: a personal BOQ) and `.procurement_context_id` (only with a business), with partial indexes.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/procurement-contexts` | `org:purchases:read`, active organisation | Its contexts, open first, newest first (at most 500) |
| `POST /v1/orgs/:orgId/procurement-contexts` | `org:purchases:prepare` | `name`, optionally `projectId`. 422 `CONTEXT_INVALID`; 409 `CONTEXT_NAME_TAKEN`, `CONTEXT_LIMIT` |
| `PATCH /v1/orgs/:orgId/procurement-contexts/:contextId` | `org:purchases:prepare` | `name` and/or `status`; reopening counts against the limit |

BOQ routes: [boq.md](boq.md) §4 and B11. Every change is audited (`commerce.procurement_context.opened`, `.changed`).

## 5. Known and left for TD-04 (review, 2026-11-08)

- **Rows bought outside the business.** A business's BOQ counts a row as ordered when an order **for the business** bought it. A member who carts it and checks out as themselves leaves the row open for another member to buy again. TD-04 requires the business as the buyer of a purchase that carries its BOQ or site.
- **A row in one member's cart** stays theirs (`in_other_cart` for everyone else) until they check out or remove it, or the BOQ is discarded. TD-04's preparer handoff gives the business a way to take it over.
- **The web switches the session's business** when a business's BOQs are opened (as the trade account does), so another tab then works as that business too. core-api looks at a refused session once more past its cache (`refreshPrincipal`), so a switch is seen at once.
- The web's role lists (who reads, who prepares) repeat Identity's roles; a role change updates both.

The first two items above are closed by TD-04 (§7, P5 and P9).

## 6. Open questions

- Q1: may a member see who made each of the business's BOQs by name? (The BOQ keeps the maker's id; a name needs Identity.)
- Q2: should a business's BOQ file be downloadable by its other members? Today it stays its uploader's in Media.

## 7. Saved purchases, handoff and buying again for a site (TD-04, 2026-11-11)

Built to the [roadmap](procurement-roadmap.md)'s TD-04 criteria at the smallest scope that
meets them, on the cart, lineage, context and buy-box code already there. Nothing here holds stock,
reserves a price or charges: the order is still the checkout's.

### 7.1 Decisions

| # | Decision |
|---|---|
| P5 | **Preparing is not placing.** `org:purchases:place` is a permission of its own, held by owners only; the purchaser role prepares (BOQs, sites, the cart, a saved purchase) and never places. A cart that carries rows of a business's BOQ, or is delivered to its site, is bought for that business (422 `BUYER_ORG_REQUIRED`) by a member whose active organisation it is with that permission (403 `PLACE_NOT_ALLOWED`); asked before anything is priced or held. Ordering a business's RFQ needs the same permission (it was `org:money:manage`). A cart with no such row and no site is bought as before, also for a business by any member of it (trade-accounts.md T1): **owner to confirm** whether every purchase for a business should need the permission. |
| P6 | **A site has an address, and a checkout may deliver to it.** `commerce_procurement_contexts.site_address_id` is one of the business's own addresses in Identity (`/internal/addresses/resolve` with the organisation as owner), checked when set and each time it is used. `POST /v1/checkouts` takes `procurementContextId` instead of `addressId`: the business's open site with an address (422 `CONTEXT_INVALID`, `SITE_ADDRESS_REQUIRED`); the checkout keeps the site (`commerce_checkouts.procurement_context_id`, one of its frozen terms) and the address; freight, tax and the promise are the site's; an installation ticked in the cart is refused with it (422 `INSTALLATION_NOT_AT_SITE`: its quick job is at one of the customer's own addresses). `GET /v1/cart?contextId=` prices the cart for it. The seller's shipment and view read the business's address. |
| P7 | **A saved purchase is revisions of a preparer's cart.** `commerce_saved_purchases` (the head: business, site, state, latest revision, preparer) and `commerce_saved_purchase_revisions` (each save's lines, written once). States: `saved` → `handed` → `taken` or `returned`; a new revision brings it back to `saved`, so a handoff stands for one revision; `withdrawn` ends it. Only its preparer revises it and hands it on; taking and returning need `org:purchases:place`; its preparer or a placer withdraws it. Every step names the revision the member saw (409 `PURCHASE_CHANGED` on an older one; `PURCHASE_NOT_HANDED` when it is not waiting). The handoff is to the business's placers, not a named person; the taker is checked from their own session. The preparer's cart is never changed by saving. |
| P8 | **Prices are read, never kept to charge.** A line keeps its product, units, the seller chosen and the BOQ rows it carries; its `unitPaise` is the site's price when saved, only to show whether it moved. Reading or taking a purchase asks the buy box for each line at the site (the site's address when it has one, else the city saved with it): the seller chosen while its offer can serve, else the winner (said), else the reason (`not_serviceable`, `out_of_stock`, `not_offered`, …). **Buying again**: a purchase made from a paid checkout of the business (`fromCheckoutId`) for a site with an address takes the order's products and units only, one line per product, samples left out; nothing of the old order's prices, freight or tax is copied. |
| P9 | **A take moves the rows.** Taking sets the taker's cart to buy for the business and puts each line on it at the offer standing now, with its BOQ rows: the rows leave the preparer's cart line (which loses their units) under the purchase's lock, then the BOQs' and the two carts' locks, in that order (as a BOQ's own add takes them). A row bought, asked for in a live RFQ, on a third member's cart, changed or left out since stays out with its units (`ordered`, `in_rfq`, `in_other_cart`, `row_changed`, `boq_gone`); a line no offer can serve, or the cart refuses, is skipped and named. Nothing taken at all refuses (409 `NOTHING_TO_TAKE`) and changes nothing. The take carries an Idempotency-Key; the rows then freeze into the order lines at checkout as before (boq.md B8). **A take and a checkout never buy a row twice** (review, 2026-11-11): a checkout asks again, under the buyer's cart lock, that each BOQ row it freezes is still on that cart (409 `CART_LINEAGE_INVALID`); a take holds the two carts' locks before it reads where a row is, and a row frozen into a checkout of the business that waits for payment stays on the cart buying it (`in_other_cart`). |

Shared carts are unchanged (shared-carts.md): the recipient of a link is the purchaser, for
themselves or a business they choose; a shared cart carries no BOQ rows and is no handoff.

### 7.2 Data (`core_api`, migration `0175_saved_purchases`)

- `commerce_saved_purchases` (`spu_`): `buyer_org_id`, `procurement_context_id`, `name` (1–80), `origin` (`cart`, `reorder`), `origin_checkout_id`, `city`, `pincode`, `status`, `revision`, `prepared_by`, `handed_at`, `decided_by`, `decided_at`, `return_note`, `version`, timestamps.
- `commerce_saved_purchase_revisions`: `purchase_id`, `revision`, `lines` (1–200: `variantId`, `quantity`, `offerId`, `unitPaise`, `sources`), `note`, `saved_by`, `saved_at`.
- `commerce_procurement_contexts.site_address_id`; `commerce_checkouts.procurement_context_id` (only with `buyer_org_id`; in `commerce_checkout_terms_frozen`).

### 7.3 API

| Route | Auth (active organisation) | |
|---|---|---|
| `GET /v1/orgs/:orgId/saved-purchases` | `org:purchases:read` | The business's purchases, latest change first |
| `POST /v1/orgs/:orgId/saved-purchases` | `org:purchases:prepare` | The caller's cart, or `fromCheckoutId`, for `contextId` or `city`; Idempotency-Key |
| `GET …/:purchaseId` | `org:purchases:read` | Latest revision, edits since the one before, each line at the site now, each row's problem |
| `POST …/:purchaseId/revisions` | `org:purchases:prepare`, its preparer | The cart again as the next revision |
| `POST …/:purchaseId/handoff` | `org:purchases:prepare`, its preparer | |
| `POST …/:purchaseId/take` | `org:purchases:place` | Into the caller's cart; Idempotency-Key |
| `POST …/:purchaseId/return` | `org:purchases:place` | With a note |
| `POST …/:purchaseId/withdraw` | `org:purchases:prepare`, its preparer or a placer | |
| `PATCH /v1/orgs/:orgId/procurement-contexts/:contextId` | `org:purchases:prepare` | now also `siteAddressId` (null clears); `POST` takes it too |

Every route is organisation-scoped, so another business's purchase is never reached; each change
is audited (`commerce.saved_purchase.saved`, `.handed`, `.returned`, `.taken`, `.withdrawn`) with
ids and counts, never a name or a note.

### 7.4 Settings

`commerce.purchases.max_live` (50: saved, handed or returned purchases a business keeps at once)
and `commerce.purchases.max_lines` (50, at most 200: lines in one), both Commerce's, in force once
saved. `commerce.purchases.reads_per_hour` (300): one person's reads, saves, revisions and takes
of saved purchases an hour, read at each request; each asks the buy box for every line.

### 7.5 Web

`/account/purchases?for=<business>` (linked from the business's BOQs page): the list, the form
that saves the cart, and the one that buys an earlier order again for a site;
`/account/purchases/<id>`: the edits, each line's price when saved and now, sellers that changed,
lines and rows that cannot come and why, and the steps open to the member. The sites panel gives
each site its address. English, Hindi and Kannada.

**The checkout for a site** (`/account/checkout?site=<site>`): the site's name and the business's
address, read-only, in place of the member's address book; the cart, its EMI options and its
store pickup priced for the site (`contextId`); the order placed with `procurementContextId`, the
business made the session's first. It is reached from a purchase just taken ("Check out for this
site"), and from the checkout's first step, which lists the business's open sites with an address
above the member's own addresses when the cart is bought for a business the member places for
and the session is already that business's (as it is after a take). The member's own address
stays a choice, as the API allows it.

### 7.6 Left

- **TD-05:** approval before a take or a checkout, delegated limits, reapproval when a revision,
  price, seller or site changes; a requester approving their own purchase. Built: §8.
- **TD-06:** supplier and origin grouping reviewed before confirmation, numbered purchase orders.
  Built: §9.
- **Not built in TD-04:** the cart does not remember the site a purchase was taken for (the
  site travels in the checkout's link, so a member who goes by the cart chooses it again in the
  checkout's first step); an RFQ's
  site is still the poster's own address; a job's context has no address of its own unless the
  business gives it one; no message tells placers that a purchase waits (they see it in the list);
  a taken purchase does not link to the checkout that bought it.

### 7.7 For the owner

- Q3: owners only place. Should another role (a buyer who is not an owner) hold `org:purchases:place`?
- Q4: should every purchase for a business need the permission, not only those carrying its BOQ rows or site (P5)?
- Q5: should a handoff name one buyer, rather than any member who places?
- Q6: should a job's context deliver to the project's (the customer's) address without the business keeping it as its own?
- Q7: a take makes the taker's whole cart the business's, lines already in it included. Refuse a take into a cart that is not empty instead?

## 8. Approval before a purchase is placed (TD-05, 2026-11-11)

Built to the [roadmap](procurement-roadmap.md)'s TD-05 criteria at the smallest scope that
meets them, on TD-04's saved purchases and their revisions. A business with no policy, or with it
switched off, buys exactly as §7 says: every existing path is unchanged for it.

**The staff approval engine is not the base.** `customise/approval-*` (adaptability.md §6.2) puts
staff approvers, named by staff permission or staff id, in front of a coded staff transition, under
one deployment-wide policy per process that two staff activate; it has no business scope, no
member approvers and no per-business policy (the roadmap asked to verify its actors and scope; the
[audit](procurement-journey-audit.md) found it staff-only). A buyer's approval reuses its
request digest (`approvalStamp`) and its vocabulary (a request is for one stamp; a changed record
makes it stale), and keeps its own two small tables.

### 8.1 Decisions

| # | Decision |
|---|---|
| P10 | **A policy per business, in versions.** `commerce_purchase_policies` keeps each save as a row (the highest version is in force; saved on the version seen). It says: `enabled` (the switch); `approvalFromPaise` (a purchase whose goods before GST come to less needs none; `0` asks for all); `selfApproval` (default no); `priceToleranceBps` (default 0); and `approvers`: members besides the owners, each with `limitPaise` (null: any amount) and `contextIds` (their sites; null: every site, and purchases for none). **Owners approve by role** (`org:purchases:approve`, a new permission, owners only), without a limit, and keep the policy. Every approver named is an active member, every site the business's. |
| P11 | **A request is for one exact placement and holds nothing.** `commerce_purchase_approvals` (`pap_`): its subject (a saved purchase at one revision, or an RFQ's chosen bids), the placement asked for (site, PIN code or city, how it is paid, and each product's seller, units and amount before GST), its digest, who asked, and when it stops standing (`commerce.approvals.expiry_days` after it is asked, approved or not: no sweep, the state is read against the clock). States: `pending` → `approved` or `rejected`; `withdrawn` by the one who asked or an owner; `stale`; `expired`; `used` by the one checkout it lets through, and `approved` again only if that checkout lapses unpaid (`stale` instead when its subject was asked for again, or its saved purchase was saved again or withdrawn, while the checkout waited). One request in play for a subject: asking again for the same thing answers it (a retry writes nothing), asking for something else makes the earlier one stale. No stock is reserved, no price kept, no intent opened, at any point before the checkout. |
| P12 | **One check, at every path that places a business's purchase.** `purchaseApprovals.check(business, placement)` is asked (a) by the take of a saved purchase, for that purchase's revision, and (b) inside `checkouts.prepareFrom`, which every checkout goes through: the cart's `POST /v1/checkouts` (so a scheduled reorder's cart, a shared cart taken for the business, and an order bought again and taken), an RFQ's order, and a job's materials purchase. It runs on what was just priced, before any stock is held, promotion reserved or intent opened. It answers null when the policy asks for nothing at this amount; otherwise it needs an approval that is `approved`, in time, and for exactly this (P13), **by a member who may still approve it**: Identity is asked afresh for the business's active members and roles, and the policy in force now is read (an owner still an owner; a named member still named, within their limit and sites; not the requester unless the policy now allows it). The checkout then uses the approval up under its row lock in its own transaction, so one approval never places two orders. 409 `PURCHASE_APPROVAL_REQUIRED`, `_PENDING`, `_STALE` (with `reason`), `_REVOKED`; Identity silent: 503 (it fails closed). |
| P13 | **Stale means the placement changed.** An approval covers a placement only when: the site is the same (the same site of the business at the same PIN code; without a PIN code, the same city); it is paid the same way (at checkout, or from trade credit); the products are the same, each from the same sellers, for the same units; and no product's amount is more than `priceToleranceBps` above what was approved (default: any rise). A lower amount is the same purchase (the business's tier and a seller's discount lower the checkout's amounts below the list prices an approval of a saved purchase is asked at). A saved purchase saved again, or withdrawn, makes its requests stale at once. The policy's later versions do not make an approval stale by themselves; they are what it is checked against. |

**What is approved is the goods before GST**, net of the seller's and the tier's discounts. Freight,
GST, an installation and what {Brand}'s promotions give are the checkout's and are not part of the
amount, the band or a limit.

### 8.2 Data (`core_api`, migration `0176_purchase_approvals`)

- `commerce_purchase_policies`: `buyer_org_id`, `version` (primary key together), `body`, `saved_by`, `saved_at`.
- `commerce_purchase_approvals` (`pap_`): `buyer_org_id`, `subject_kind` (`saved_purchase`, `rfq`), `subject_id`, `subject_revision`, `stamp`, `snapshot`, `amount_paise`, `procurement_context_id`, `policy_version` (foreign key to the policy's version), `status`, `requested_by`, `requested_at`, `note`, `expires_at`, `decided_by`, `decided_at`, `decided_as` (`owner`, `delegate`), `decision_note`, `used_checkout_id`, `used_at`, `version`, `updated_at`. One live request a subject (partial unique index).

### 8.3 API

| Route | Auth (active organisation) | |
|---|---|---|
| `GET /v1/orgs/:orgId/purchase-policy` | `org:purchases:read` | The policy in force (version 0: none); the members to name, only for one who keeps it |
| `PUT /v1/orgs/:orgId/purchase-policy` | `org:purchases:approve` | The next version, on the version seen. 409 `PURCHASE_POLICY_CHANGED`; 422 `PURCHASE_POLICY_INVALID` |
| `GET /v1/orgs/:orgId/purchase-approvals` | `org:purchases:read` | The business's requests, latest first, each with whether the reader may decide it |
| `GET …/:approvalId` | `org:purchases:read` | One, with its lines (product, seller, units, amount) |
| `POST /v1/orgs/:orgId/saved-purchases/:purchaseId/approval` | `org:purchases:prepare`; its preparer or a placer | Asks for the revision seen, at the site's offers now, paid as said. 409 `PURCHASE_APPROVAL_NOT_NEEDED`, `PURCHASE_APPROVAL_LIMIT`, `PURCHASE_CHANGED`, `PURCHASE_NOT_OPEN`; 422 `PURCHASE_NOT_BUYABLE`, `SITE_ADDRESS_REQUIRED` |
| `POST /v1/rfqs/:id/approval` | a session that prepares the RFQ's business's purchases | Asks for an order of the bids chosen (`choices`, as the order takes them) |
| `POST …/purchase-approvals/:approvalId/decision` | `org:purchases:read`, then the policy | `approve` or `reject`. 403 `PURCHASE_APPROVAL_OWN_REQUEST`, `_NOT_YOURS`, `_OTHER_SITE`, `_OVER_LIMIT`; 409 `_EXPIRED`, `_DECIDED` |
| `POST …/purchase-approvals/:approvalId/withdraw` | `org:purchases:prepare`; the one who asked, or an owner | |

Every route is the active organisation's (or, for an RFQ, by the session's access to it), so another
business's request is never reached. Each change is audited (`commerce.purchase_policy.saved`,
`commerce.purchase_approval.requested`, `.approved`, `.rejected`, `.withdrawn`, `.stale`, `.expired`,
`.used`) with ids, amounts and counts, never a note. Unchanged routes that now may answer the
approval codes: `POST …/saved-purchases/:id/take`, `POST /v1/checkouts`, `POST /v1/rfqs/:id/checkout`,
and a job's materials purchase in Pro (procurement.md §4).

### 8.4 Settings

`commerce.approvals.expiry_days` (7), `commerce.approvals.max_open` (50 requests waiting a
business), `commerce.approvals.max_approvers` (20 members a policy names, at most 100) and
`commerce.approvals.decisions_per_hour` (120: one person's requests, decisions, withdrawals and
policy saves an hour), all Commerce's, in force once saved. The amount, the tolerance, the limits
and self-approval are each business's own, in its policy.

### 8.5 Web

`/account/purchases/policy?for=<business>`: the policy in words for every member; for an owner the
form (rupees and percent as written). `/account/purchases/approvals?for=<business>`: the requests,
those the member may decide marked; `/account/purchases/approvals/<id>`: what it is for, its
decision, and the forms to approve, reject or withdraw. A saved purchase's page shows where its
revision's approval stands and the form that asks for one (how it will be paid, a note). The
checkout says why an order was refused, from the error's code. English, Hindi, Kannada.

### 8.6 Left

- **TD-06:** numbered purchase orders, supplier and origin grouping, acknowledgement; an amended
  or cancelled order asking for approval again. Built: §9 (the approval: P20).
- **TD-14:** budgets, commitments and overspend; two approvals competing for one budget. Built:
  §10.
- **TD-27** (2026-11-13): a call-off against a rate agreement is a subject of its own
  (`call_off`), asked for as it would be placed and checked by P12 like any checkout
  ([rate-agreements.md](rate-agreements.md) A6).
- **Not built in TD-05:** approval by category (a line's category is known, but no rule reads it);
  more than one approver or stage for a purchase; a named approver or a deadline per request; ~~a
  message to approvers that a request waits, or to the requester that it was decided~~ (built,
  FG-10: the business's owners and the member who asked, [handoff-notifications.md](handoff-notifications.md) H4); a request for a job's materials purchase in Pro (it is refused above the policy's
  amount, with nothing yet to ask through); a web form that asks for approval of an RFQ's order
  (the route exists); the approver's and requester's names on the pages (ids are kept; the policy
  form shows names).

### 8.7 For the owner

- Q8: owners approve by role, without a limit. Should an owner have a limit too, or should a
  second role (a manager who is not an owner) approve by role?
- Q9: one approval is enough for any amount. Should large purchases need two approvers?
- Q10: the amount is the goods before GST, without freight. Should the band and the limits read
  the whole payable amount instead?
- Q11: a lower price is not a change; a higher one is, beyond the tolerance. Should a price that
  fell also ask for approval again?
- Q12: fewer units are a change (any change in units is). Should buying less than approved pass?
- Q13: a job's materials purchase (Pro) is checked like any purchase for the business, and has
  no request form yet. Exempt it, or build its request?
- Q14: with a policy on, **every** purchase for the business is checked, also a plain cart with
  no BOQ row and no site, which any member may still buy for the business (Q4). Keep that?

## 9. Purchase orders: each supplier's commitment, numbered, versioned, acknowledged (TD-06, 2026-11-12)

Built to the [roadmap](procurement-roadmap.md)'s TD-06 criteria at the smallest scope that
meets them, on the checkout and the seller order already there. A business that buys nothing for
itself, and every personal order, is unchanged: a personal order has no purchase order.

**A purchase order is the buyer's record, not a second order.** One seller order
(`materials_orders`, one per supplier and origin of a checkout) still moves the goods and the
money: its stock, its hold, its shipment, its refund. The seller's tax invoice and credit note are
Payments' documents, numbered in the seller's series. A receipt of goods is TD-10's. The purchase
order is the business's own numbered statement of what it ordered from one supplier, on which
terms, and it names each of the others by reference without being any of them.

### 9.1 Decisions

| # | Decision |
|---|---|
| P14 | **Each supplier and origin is its own commitment, shown before the order is confirmed.** The cart's consignments (one per seller and location, Q2 of marketplace-orders.md) each say where they ship from (`origin`: the location's city and PIN code; null for a city-wide offer its seller delivers itself) and what the buyer commits to that supplier (`totals`: the goods before GST, their GST, the freight and its GST, the total: what its seller order will state). The checkout shows them for a business's purchase. `commerce.purchase_orders.enabled` (default on) switches purchase orders for orders placed from then on. |
| P15 | **A draft with the checkout, issued when its order is paid.** In the checkout's transaction each seller order of a business's checkout gets a draft (`cpo_`) keeping what is read only then: the supplier as Network named it (legal name, GSTIN, registered address, GST state) and each product's pack as the catalogue gave it, with the approval the checkout used (P12). The order's payment issues it: its number (P16) and revision 1, which states both parties as their documents name them, the origin and who carries, the site (city, PIN code, state, the business's site), the date wanted and the date promised, every line (product and specification, HSN, the unit the price is per, quantity, pack, rate, taxable amount, GST rate and amount, total, sample or not), the freight with its GST, the totals, how it was paid, and the approval. A checkout that lapses unpaid deletes its drafts; nobody is ever shown a draft. A revision and an acknowledgment are written once: a database trigger refuses any update or delete. |
| P16 | **Numbered in the business's own series.** `commerce.purchase_orders.number_format` (default `PO/{fy}/{seq}`: `PO/2627/00001`) with `{seq}` padded to `commerce.purchase_orders.number_digits`; with `{fy}` the series starts again each financial year. The next number is taken under the series' row lock at payment, so two orders paid at once never share one and a lapsed checkout leaves no gap. A number is unique within the business; another business has its own `00001`. |
| P17 | **The supplier acknowledges a revision's terms.** By saying so (`POST …/seller-orders/:id/purchase-order/acknowledge`, on the revision it read), by its own member accepting the order (the revision in force is acknowledged with it), or by ending the order itself. Each acknowledgment keeps who, when and how, once per revision. Ops accepting for a seller acknowledge nothing. A later revision is not acknowledged until the supplier does so again (`awaitsAcknowledgment`). Acknowledging is not accepting: the order's acceptance, with its deadline, stays the order's. |
| P18 | **Mapped, by reference, to what moves.** A purchase order names its checkout and its fulfilment (seller) order, and shows that order's state, shipment, dispatch and delivery times, the seller's invoice number and credit note. `progress` reads the two together in five words: `issued`, `acknowledged`, `dispatched`, `delivered`, `cancelled`. A business's BOQ row bought by a paid order names its purchase order, that progress and the delivery date promised (`order` on the row; TD-23's hand-off, [need-by.md](need-by.md) §7). The other way, an order placed without a date wanted takes the earliest need-by date, from today on, of the business's BOQ rows it buys, so the supplier is shown it and revision 1 states it. |
| P19 | **Amended and cancelled only while nothing is dispatched; neither moves money by itself.** An amendment (`org:purchases:place`, on the revision seen) changes the date wanted (today or later) and the buyer's terms and instructions (1,000 characters), writes the next revision with the fields it changed, and puts the date on the fulfilment order. **Quantities, prices, products, the supplier and the site are not amended:** the buyer cancels and orders again, which prices, reserves and is approved afresh. A cancellation is the order's own (`sellerOrders.cancel`, as the customer): every quantity, its stock back, what its hold holds refunded to source, the seller's credit note if it was invoiced; the purchase order then ends with a revision saying who ended it and why. Every cancellation of the order, by the buyer, the supplier, Ops or the system, writes that revision. At most `commerce.purchase_orders.max_revisions` (50) revisions by amendment; a cancellation is always written. |
| P20 | **Approval again (TD-05's hand-off).** An approval is for one placement (P11, P13) and is used up by the checkout it lets through; the purchase order keeps its id. An amendment cannot change anything an approval covers (the site, how it is paid, the products, their sellers, units and amounts), so it asks for none, and is still only for those who place the business's orders. A cancelled purchase order does not free its approval: buying the goods again is a new placement, checked against the policy in force then, and needs a new approval (409 `PURCHASE_APPROVAL_REQUIRED`). When amendments of quantity or price are built, they change the placement and must go through P12's check before they are written. |

**Who sees what.** The buyer's members read the purchase order with the business's own site's
address and the approval; the supplier reads the same terms without either (the delivery address
it needs is on its order, as before). A member is named only to their own side: who amended or
cancelled, and who acknowledged, are ids the other side is not sent.

### 9.2 Data (`core_api`, migration `0177_purchase_orders`)

- `commerce_purchase_orders` (`cpo_`): `buyer_org_id`, `seller_org_id`, `order_id` (unique; foreign key to `materials_orders`), `checkout_id`, `number` (unique per business; null while a draft), `status` (`draft`, `issued`, `cancelled`), `revision` (the one in force; 0 for a draft), `acknowledged_revision`, `placement` (the supplier and the packs kept at placement), `approval_id`, `issued_at`, `cancelled_at`, `version`, timestamps.
- `commerce_purchase_order_revisions`: (`purchase_order_id`, `revision`) primary key, `kind` (`issued`, `amended`, `cancelled`; revision 1 is `issued`), `body` (the terms, at most 256 KB), `changed` (an amendment's fields), `created_by` (null: the system), `created_at`. Written once (trigger).
- `commerce_purchase_order_acknowledgments`: (`purchase_order_id`, `revision`) primary key, foreign key to the revision, `acknowledged_by`, `via` (`accept`, `acknowledge`, `cancel`), `acknowledged_at`. Written once (the same trigger).
- `commerce_purchase_order_series`: (`buyer_org_id`, `period`) primary key (`period`: the financial year, or empty for one running series), `next_number`.

No existing table changes. An order's `wanted_by` is written by P18's need-by date and P19's amendment.

### 9.3 API

| Route | Auth (active organisation) | |
|---|---|---|
| `GET /v1/cart` (unchanged route) | | Each consignment's `origin` and `totals` (P14) |
| `GET /v1/orgs/:orgId/purchase-orders` | `org:purchases:read` | The business's purchase orders, the latest issued first (200 at most), or one checkout's (`checkoutId`) |
| `GET …/purchase-orders/:purchaseOrderId` | `org:purchases:read` | One: the terms of the revision in force, or of `revision`; every revision with its acknowledgment; the fulfilment mapping; whether it is still `outstanding` |
| `POST …/purchase-orders/:purchaseOrderId/amend` | `org:purchases:place` | `revision` (seen), `wantedBy`, `termsNote`. 409 `PURCHASE_ORDER_CHANGED`, `_NOT_OPEN`, `_DISPATCHED`, `_REVISIONS_FULL`; 422 `DATE_INVALID`, `PURCHASE_ORDER_UNCHANGED`. A repeat by the same member returns the revision it wrote |
| `POST …/purchase-orders/:purchaseOrderId/cancel` | `org:purchases:place` | `revision` (seen), `reason` (3 to 500 characters). 409 `PURCHASE_ORDER_CHANGED`, `ORDER_NOT_CANCELLABLE`, `ORDER_DISPATCHED`. One already cancelled is returned as it is |
| `GET /v1/orgs/:orgId/orders/search` | `org:purchases:read` | The business's seller orders, the latest placed first, a page at a time (`limit` 25, 100 at most; `cursor` from the page before, `next` null on the last). Filters: `siteId`, `status` (one or several, comma-separated), `createdFrom`/`createdTo` and `expectedFrom`/`expectedTo` (days, inclusive; expected is the supplier's promise, else the date wanted), `supplierOrgId`, `categoryId`, `variantId`, `material` (part of a line's description or SKU), `q` (part of the purchase order's number, or an order's id). Each row: the order, its purchase order's number, site, supplier, status, line count, total, dates and why its payout is held (`invoice_mismatch` with the blocking findings, or `receiving_dispute`). Read only. 400 `CURSOR_INVALID`; 422 `DATE_INVALID` |
| `GET /v1/orgs/:orgId/seller-orders/:id/purchase-order` | `org:orders:read` (the seller) | The purchase order of its own seller order, or null when it has none |
| `POST …/seller-orders/:id/purchase-order/acknowledge` | `org:orders:manage` (the seller) | `revision` (read). 404 with no purchase order; 409 `PURCHASE_ORDER_CHANGED` |
| `GET /v1/boqs/:id` (unchanged route) | | Each row's `order`: the purchase order that bought it, its progress and promised date (P18) |

Every route is the active organisation's, so another business's purchase order, and another
seller's, is never reached by id: the buyer's routes answer 404 for one that is not the
business's, the seller's 404 for an order that is not its own. Amendments, cancellations and
acknowledgments are limited per person (`commerce.purchase_orders.changes_per_hour`). Each change
is audited (`commerce.purchase_order.drafted`, `.issued`, `.amended`, `.cancelled`,
`.acknowledged`; `commerce.materials_order.wanted_by_amended`, `.wanted_by_need_by`) with ids,
revisions and field names, never the buyer's words.

### 9.4 Settings

`commerce.purchase_orders.enabled` (on), `.number_format` (`PO/{fy}/{seq}`), `.number_digits` (5),
`.max_revisions` (50) and `.changes_per_hour` (60), all Commerce's, in force once saved. A format
changed mid-series passes over a number the business already used.

### 9.5 Web

Buyer (English, Hindi, Kannada): the checkout of a business's purchase says, for each supplier's
part, where it ships from and what it comes to. `/account/purchases/orders?for=<business>` lists
the purchase orders (linked from the saved purchases); `/account/purchases/orders/<id>` shows one
revision's document (both parties, the delivery, the goods, the totals, the payment, the buyer's
terms), every revision with the supplier's acknowledgment, the mapping to the order, shipment and
invoice, and, for a member who places while nothing is dispatched, the forms that amend or cancel
it; `/account/purchase-order/<id>` is the copy for paper, which says it is neither a tax invoice
nor a receipt. A BOQ's ordered row links to its purchase order with its progress and promised date.

Supplier (Seller Hub, English): the order's page shows the buyer's purchase order beside the
shipment: its number and revision, the buyer, the date wanted, the buyer's terms, what an
amendment changed, and an owner's button to acknowledge the revision in force.

### 9.6 Left

- **Amending quantities and prices, and cancelling part of an order** (the roadmap's "eligible
  outstanding quantities"): today the whole purchase order is cancelled while nothing is
  dispatched, and the buyer orders again. A partial change must reprice, move stock and refund
  part of a hold, and ask for approval again (P20); TD-07 (a seller rejecting part of a paid
  checkout) and TD-09 (unshipped quantities) build the order's side of it first.
- **TD-10:** receipts against a purchase order, accepted and remaining quantities. **TD-15:**
  matching invoice, purchase order and receipt. **TD-14:** a cancelled order releasing its
  commitment (built: §10, B3).
- **TD-23:** the schedule page itself still says only "ordered" for a bought row (the BOQ's row
  carries the order's progress and promised date); a promised date replacing the lead-time
  estimate there, and partly delivered quantities.
- **Not built in TD-06:** a message to the supplier that a revision waits for acknowledgment, or
  to the buyer that it was acknowledged (each sees it on the page); a deadline for acknowledging;
  the purchase order as a stored PDF (the page prints); the list beyond the latest 200 and a
  search by number; the buyer's and supplier's members by name (ids are kept); Ops' view of a
  business's purchase orders; a purchase order for a project (materials) order, which has its own
  flow; Hindi and Kannada in Seller Hub.

### 9.7 For the owner

- Q15: an amendment changes only the date wanted and the buyer's terms; anything else is cancel
  and order again. Is that enough for the pilot, or should quantity changes before acceptance be
  built first?
- Q16: any member who places may amend or cancel a purchase order, whoever placed it. Should only
  its placer or an owner?
- Q17: the number format is one setting for every business (each with its own running numbers).
  Should each business choose its own prefix?
- Q18: an order with no date wanted takes the earliest need-by date of its BOQ rows, and none when
  that date has passed. Should a past need-by date be shown to the supplier as overdue instead?
- Q19: acknowledging has no deadline and blocks nothing; the order's acceptance deadline stays the
  one that matters. Should an unacknowledged amendment stop dispatch?

## 10. Budgets, commitments and authorized overspend (TD-14, 2026-11-13)

Built to the [roadmap](procurement-roadmap.md)'s TD-14 criteria at the smallest scope that
meets them, on TD-05's approvals and TD-06's orders. A business with no budget buys exactly as
§7 to §9 say; its purchases for a site are still written to the ledger (B2), so a budget set later
counts what was already committed. **Paid spend is not a budget:** procurement.md's paid totals
less refunds and the trade statements stay what they were; nothing here relabels them.

### 10.1 Decisions

| # | Decision |
|---|---|
| B1 | **A budget is for one site, whole or one category.** `commerce_budgets` (`bdg_`): one of the business's open sites (a procurement context, P2), and either the whole site (`categoryId` null) or one catalogue category, which covers the categories below it. One open budget per site's category and one for the whole site; a line counts against every budget that covers it (the whole site's and its category's). Set, revised and closed by a member who keeps the approval policy (`org:purchases:approve`, owners); each amount is a version, written once (`commerce_budget_versions`), revised on the version seen (409 `BUDGET_CHANGED`; the same member repeating the same amount gets the version written). Lowering a budget under what is committed is allowed: nothing more is approved or placed against it until there is room. A closed budget counts nothing more and keeps its history; the site may have a new one. A purchase for no site, or a personal cart, is counted against no budget. |
| B2 | **The ledger: each line written once, its state read from its source.** `commerce_budget_commitments` keeps one row per line: a request for approval's (written when it is asked, in its transaction) and a seller order's (written when its checkout commits), with the site, the product's category path as Catalogue gave it then, the units and the amount. Nothing is written when an order is cancelled or refunded or an approval ends: a row's stage is read from the approval's or the order's state now, so no event can be missed or applied twice. An RFQ's order counts against the RFQ's site (rfqs.md §10). |
| B3 | **Each stage counted once.** A request waiting and in time is **requested**: shown, never subtracted (a request holds nothing, P11). An approval in time is **approved**: held against what is left, so two approvals never share it. Rejected, withdrawn, stale, expired or **used** approvals count nothing: the checkout that used one has its orders counted instead, in the same transaction, so there is no gap and no double count; if that checkout lapses its orders are cancelled and the approval stands again (P11), still once. A checkout the policy no longer asks approval of (its tier's price under the policy's amount, or the policy changed since) uses up an approval given for exactly it all the same, so the approval does not hold budget beside the order (review, 2026-11-13). A live seller order (waiting for payment to released) is **committed** whole, less the units its seller closed and will not send (goods-receiving.md R2; in proportion, rounded down to the paisa, batch 10 review M1); an ended one (`cancelled`, `refunding`, `refunded`) only for what was received, so **a cancellation releases only the open commitment**. **Received** is part of committed and is never added to it again. |
| B4 | **Received comes from TD-10's receipts, through a port.** `BudgetReceipts.acceptedUnits(exec, lines)` answers the units accepted at the site per seller order line (`orderId:lineNo`); a line's received value is its amount in proportion to the units accepted, rounded down to the paisa, all of it once every unit is accepted. Wired in batch 10 to TD-10's goods receiving (`receivingBudgetReceipts`: `receiving.lineTotals`' `accepted` per line, by each receipt's current version, held goods excluded), so a correction replaces what it corrects and is never added to it ([goods-receiving.md](goods-receiving.md) §6). A call-off against a rate agreement (TD-27) is an ordinary checkout for its site: its `call_off` approval is held against the site's budgets and its orders committed like any other. |
| B5 | **The basis and the check.** What a line is worth is the business's basis (§10.8, Q20): its goods before GST, net of the seller's and the tier's discounts (TD-05's approvals' basis); or with its share of its order's freight and approved extras; or all of that with GST. {Brand}'s promotions and an installation are never counted. A budget's **ceiling** is its amount plus the overspends authorized on its version in force that apply (§10.8, Q22); **available** is the ceiling less approved and committed (and waiting, where waiting requests hold, Q21), and may be negative. **Approving** a request (TD-05's decision) and **placing** a checkout (its commit) are refused with 409 `BUDGET_EXCEEDED` (each budget over, with what the purchase adds and how far over) when they would leave a budget they add to below nothing, where the business refuses (Q24); a budget already over takes nothing more. Both checks run under the site's advisory lock (`commerce.bdg:<site>`) inside the deciding or placing transaction, so two approvals, or two checkouts, never both spend what is left; a checkout is also asked before any stock is held, without the lock, so most refusals hold nothing. The approval a checkout uses is set aside: its orders take its place. `commerce.budgets.enforce` off: no business's purchase is refused; each one over is recorded (Q24). |
| B6 | **Overspend is authorized under TD-05's policy.** A member who prepares the business's purchases asks to spend so much over a budget, with a reason (`commerce_budget_overspends`, `bos_`); a member with the authority decides it as they would a request for approval (P10): an owner any amount, a member the policy names within their limit (read against all the overspend authorized on that version with this request, so splitting one never passes it) and sites, never one's own request unless the policy allows it. An approved overspend raises the ceiling of the budget's version it was asked on; revising or closing the budget makes waiting requests `stale`, and those approved stay with the version they raised (a revision is the new decision). Every step is audited with ids and amounts, never the reason or a note. An owner may also revise the budget itself: that is the other authorized, audited override. |

### 10.2 Data (`core_api`, migration `0182_budgets`)

- `commerce_budgets` (`bdg_`): `buyer_org_id`, `procurement_context_id` (foreign key to the site), `category_id` (null: the whole site), `status` (`open`, `closed`), the `version` and `amount_paise` in force, `created_by`, `closed_by`, `closed_at`, timestamps. Partial unique indexes: one open budget per site and category, one per site with none.
- `commerce_budget_versions`: (`budget_id`, `version`) primary key, `amount_paise`, `note`, `saved_by`, `saved_at`.
- `commerce_budget_commitments`: (`source_kind`, `source_id`, `line_no`) primary key; `source_kind` `approval` (a `pap_`) or `order` (an `mto_`), `buyer_org_id`, `procurement_context_id`, `variant_id`, `category_path` (text[]), `quantity`, `amount_paise`, `created_at`; indexed by business and site.
- `commerce_budget_overspends` (`bos_`): `budget_id`, `budget_version`, `amount_paise` (> 0), `reason` (3 to 300), `status` (`pending`, `approved`, `rejected`, `withdrawn`, `stale`), `requested_by`, `requested_at`, `decided_by`, `decided_at`, `decided_as` (`owner`, `delegate`), `decision_note`, `version`, `updated_at`.
- Migration `0183_budget_policies` (§10.8): `commerce_budget_policies` (`buyer_org_id`, `version` primary key together, `body`, `saved_by`, `saved_at`), as TD-05's policies are kept; `commerce_budget_commitments.tax_paise` (GST and levies on a line's goods, 0 for lines written before); `commerce_budget_overspends.approval_id` (the request it covers; null: the version), indexed.

No existing table changes. Purchases placed before the migration are not in the ledger (no
backfill: there is no live business purchase for a site yet).

### 10.3 API

| Route | Auth (active organisation) | |
|---|---|---|
| `GET /v1/orgs/:orgId/budgets` | `org:purchases:read` | The open budgets with their figures (amount, overspend, ceiling, requested, approved, committed, received, open, available), or one site's (`contextId`) |
| `POST /v1/orgs/:orgId/budgets` | `org:purchases:approve` | `contextId`, `categoryId` (null: the whole site), `amountPaise`, `note`. 422 `BUDGET_INVALID`; 409 `BUDGET_EXISTS`, `BUDGET_LIMIT` |
| `GET …/budgets/:budgetId` | `org:purchases:read` | One, with its versions and overspend requests (each with `mayDecide` for the reader) |
| `POST …/budgets/:budgetId/revisions` | `org:purchases:approve` | `version` (seen), `amountPaise`, `note`. 409 `BUDGET_CHANGED` |
| `POST …/budgets/:budgetId/close` | `org:purchases:approve` | `version` (seen) |
| `POST …/budgets/:budgetId/overspends` | `org:purchases:prepare` | `amountPaise`, `reason`. 409 `BUDGET_CHANGED`, `OVERSPEND_LIMIT` |
| `GET /v1/orgs/:orgId/budget-overspends` | `org:purchases:read` | The business's overspend requests, latest first |
| `POST …/budget-overspends/:overspendId/decision` | `org:purchases:read`, then the policy | `approve` or `reject`. 403 `OVERSPEND_OWN_REQUEST`, `_NOT_YOURS`, `_OTHER_SITE`, `_OVER_LIMIT`; 409 `OVERSPEND_DECIDED` |
| `POST …/budget-overspends/:overspendId/withdraw` | `org:purchases:prepare`; the one who asked, or an owner | |
| `GET /v1/orgs/:orgId/purchase-approvals/:approvalId/budgets` | `org:purchases:read` | Each budget a request touches, what it adds, and the figures were it approved (`afterWaitingPaise` below nothing: all waiting together pass it) |
| `GET /v1/orgs/:orgId/budget-policy` | `org:purchases:read` | §10.8: the choices in force (version 0: the platform's), whether the platform enforces, and whether the reader may change it or set budgets |
| `PUT /v1/orgs/:orgId/budget-policy` | `org:purchases:approve` | The next version, on the version seen. 409 `BUDGET_POLICY_CHANGED`; 422 `BUDGET_POLICY_INVALID` |

Since §10.8: setting, revising and closing a budget take `org:purchases:read` and the business's
budget policy decides (an owner; or a named approver where it lets them: 403 `BUDGET_NOT_YOURS`,
`BUDGET_OTHER_SITE`, `BUDGET_OVER_LIMIT`). An overspend's ask takes `approvalId` (required where
an overspend covers one request; refused where it covers the version); 409
`OVERSPEND_REQUEST_ENDED` when the request named is no longer waiting or approved. Each figure
carries the `basis` it was counted on, `namedOverspendPaise` and `afterWaitingPaise`.

Unchanged routes that now may answer 409 `BUDGET_EXCEEDED`: `POST …/purchase-approvals/:id/decision`
(approving), and `POST /v1/checkouts` and `POST /v1/rfqs/:id/checkout` for a business's site. Every
route is the active organisation's: another business's budget or request is never reached by id
(404). Writes are limited per person (`commerce.budgets.changes_per_hour`). Audit actions:
`commerce.budget.set`, `.revised`, `.closed` (each with `as`: owner or delegate), `.exceeded` (a
purchase placed or approved over a budget where it is not refused: the source, the basis, what
it added and how far over); `commerce.budget_overspend.requested`, `.approved`, `.rejected`,
`.withdrawn`, `.stale`; `commerce.budget_policy.saved` (every choice).

### 10.4 Settings

`commerce.budgets.enforce` (on; off overrides every business's choice: nothing is refused),
`commerce.budgets.max_open_per_site` (50), `commerce.budgets.max_waiting_overspends` (20 a
business) and `commerce.budgets.changes_per_hour` (60); and the budget policy's defaults for a
business that saved none (§10.8): `commerce.budgets.basis` (`delivered`),
`.waiting_requests` (`shown`), `.overspend_scope` (`request`), `.set_by` (`owners`), `.when_over`
(`refuse`) and `.receivers_decide` (off). All Commerce's, in force once saved, each for the owner
to confirm. Each budget's amount, its budget policy, and who may authorize an overspend are the
business's own (its budgets, its budget policy and its approval policy).

### 10.5 Web

`/account/purchases/budgets?for=<business>` (linked from the saved purchases and the approvals):
every open budget by site and category with its amount, what is requested, approved, committed and
received, and what is left (or how far over); for an owner, the form that sets one; the overspend
requests, those the member may decide marked. `/account/purchases/budgets/<id>`: the figures, each
version, the overspend requests with the forms to approve, reject or withdraw, the form that asks
for one, and, for an owner, the forms that revise and close the budget. A request for approval's
page shows each budget it touches and what approving it would leave. The checkout, an approval's
decision and the forms say why a purchase was refused, from the error's code. English, Hindi,
Kannada (Hindi and Kannada machine drafts for review). Since §10.8 the budgets page also shows the
business's budget settings in words for every member and, for an owner, their form (six
choices); the budget forms show for whoever the policy lets set budgets; each budget says what it
counts, warns when the requests waiting together would pass it, and shows what is authorized for
named requests; the overspend form asks for the request it is for where an overspend covers one.

### 10.6 Left

- **TD-10 wiring:** done in batch 10 (B4). `lineTotals` reads each order's receipts and closed
  rest on the ledger's own connection (review M3: under the site's lock a second pooled connection
  would wait on its holder), about four queries an order, for every order of the site at each
  decision and placement; a busy site will want received value kept with the receipts.
- **Batch 10 review:** an order sent in parts is never cancelled whole by Ops or the system (409
  `ORDER_SENT_IN_PARTS`): its rest is closed instead, and only the closed units leave the budget
  (H1, M1). A call-off is placed with its own approval only, and a request of its own still in play
  when it is placed without it ends with the placing (M2). A shortage settled by a claim or a
  refund after delivery (TD-11) is not taken off what is committed here: the claim's refund is
  TD-11's and TD-12's to show.
- **Not built in TD-14:** invoiced (TD-15), paid and refunded amounts per budget (TD-12's payment
  visibility; a refund after delivery is TD-11's return); a partial cancellation or an amendment
  of quantities or prices (§9.6: when built, it must write the order's new lines and ask B5's check
  under the site's lock); a budget for the whole business across sites, or one by period; budgets
  for a job's materials purchase in Pro (it has no site); a message to approvers that an overspend
  waits; budgets on the need-by schedule (TD-23); the members' names on the pages (ids are kept);
  the lists beyond the latest 200. A site's figures are summed in the application from its lines,
  under the site's lock at each decision and placement, which is fine at pilot volume; a busy site
  will want running totals or them summed in SQL (review M2). A checkout that lapses frees its
  order at the price paid and lets its approval stand again at the price approved, without the
  site's lock: what is left may read below nothing until then, but every placement is checked
  again under the lock, so what is placed never passes the ceiling (review L4). A page's
  `mayDecide` reads an overspend alone; the decision reads it with what is already authorized.
- **Left by §10.8:** a request for approval counts no freight on a delivered basis (it is priced
  without a carrier's quote; its order adds it when placed, under the lock, and may then be
  refused); an extra's GST is read at its order's freight rate, so on an order with no freight
  rate it counts none until TD-12 invoices extras; a request's levies besides GST are not counted
  (its order's are); a `held` request is never refused when asked, so requests over budget still
  reach approvers, who are refused; a receiver is read from the session's role in the business,
  as `org:purchases:approve` is.

### 10.7 For the owner

Answered by the owner, 2026-11-13: **"just make it customisable"** (the standing instruction of
2026-11-11: every number a setting, each feature its own switch). Each is a choice in the
business's budget policy (§10.8), with the lane's recommendation as its default:

- Q20 (the basis): goods before GST; **goods with freight, unloading and approved extras before
  GST (default)**; or all of that with GST, for a business that cannot claim input tax credit.
- Q21 (waiting requests): **shown as requested, the approver warned when all waiting together
  would pass the budget (default)**; or held like an approval, in the order asked.
- Q22 (what an overspend covers): **one named request, up to its amount (default)**; or the
  budget's version, as TD-14 built it.
- Q23 (who sets budgets): **owners only (default)**; or also the approvers the approval policy
  names, for their own sites and within their limit.
- Q24 (over a budget): **refused (default)**; or warn only: the purchase goes ahead, the overspend
  is recorded and the budget shows over. `commerce.budgets.enforce` stays the platform-wide
  override.
- Q25 (receivers): **a receiver named as an approver does not decide overspends (default)**; or
  may. The same choice keeps a receiver from setting budgets (Q23).

Open (batch 11 review, 2026-11-14):

- Q26 (a closed rest's freight): whether units a seller closed and never sent (TD-10's closed
  rest) should keep their share of the order's freight and extras in a budget on a delivered
  basis, as returned and credited units do (B7): that freight is not refunded either (returns.md
  R4). **Default unchanged: a closed rest takes its charges with its units** (B4).

### 10.8 A business's budget policy (owner, 2026-11-13)

Kept as TD-05's approval policy is (§8, P10): `commerce_budget_policies` keeps each save as a row,
the highest version in force, saved by an owner (`org:purchases:approve`) on the version seen (409
`BUDGET_POLICY_CHANGED`) and audited with every choice. A business that never saved one has the
platform's settings (§10.4), read afresh, so Ops' defaults reach it until it chooses; the first
save starts from what the page showed. Every check reads the policy once, inside its transaction
after the site's lock: a save that lands after a check read it is simply later than that purchase.

| # | Decision |
|---|---|
| B7 | **What a line is worth (Q20).** A line keeps its goods (`amount_paise`) and their GST and levies (`tax_paise`: an order line's own; a request's at each product's GST rate from Pricing when it was asked, levies left out). An order's freight (carriage and unloading before GST, and their GST, as TD-09 froze them on the order) and the extras its buyer approved (TD-09 F6, before GST; their GST at the order's freight rate, half up, once on the order's sum) are read from their rows at each check and spread over its lines in proportion to their goods, each share rounded down to the paisa and the rest given to its last line, so a category's budget takes its own part and the shares add up to the whole. The basis applies to every stage alike: requested, approved, committed and received, and to each check. A line's goods and their GST follow its units (B3, B4); its charges (its share of freight, unloading and extras, and their GST) follow them only where its seller closed the rest (TD-10's closed rest, B4: see Q26). Units a return, credit or claim gave back (TD-11, returns.md R8) take back their goods and goods' GST but not their charges: the freight is refunded only with the part after which nothing of the order is kept (returns.md R4), so the line's charges stay counted in full while the order keeps anything, and leave only once every line of the order is refunded, read across the whole order even when a budget covers some of its lines (batch 11 review). Their charges count as received once the goods came or a credit said they never will. A request knows no freight: on a delivered basis an approval counts its goods (and their GST), and its order adds its freight when placed, under the lock. Changing the basis re-reads every figure: nothing is rewritten. |
| B8 | **Waiting requests (Q21).** `shown`: a waiting request counts as requested and holds nothing; each figure says what would be left were every waiting request approved (`afterWaitingPaise`), and an approver sees it below nothing as a warning. `held`: waiting requests are subtracted from what is left like approvals, in the order asked: approving one counts those asked before it, never those after, and a checkout counts them all. Asking is never refused. |
| B9 | **What an overspend covers (Q22).** `request`: an overspend names one request for approval of the business, waiting or approved, for the budget's site and buying something the budget covers; once approved it raises the ceiling only for that request's decision and for the checkout that uses it (`namedOverspendPaise` shows it apart), never for anything else. `version`: as B6. Changing the choice ends the overspend requests waiting (`stale`); one asked holds the policy shared so the choice cannot change under it. A delegate's limit reads what is authorized on the version for the same request (or for the version) with this one. |
| B10 | **Who sets budgets (Q23).** `owners`: as B1. `approvers`: also a member TD-05's policy names, for their sites (none named: every site) and with every amount a change touches within their limit: a new budget's amount, a revision's amount now and after, a closed budget's amount (closing lifts its limit). The routes take any member who reads purchases and the service decides, in the change's transaction. |
| B11 | **Over a budget (Q24).** `refuse`: B5. `warn`: the approval or the checkout goes ahead, and each budget it takes below nothing is recorded with it (`commerce.budget.exceeded`) and shows as over; the check before anything is held refuses nothing. `commerce.budgets.enforce` off makes every business warn. |
| B12 | **Receivers (Q25).** A member whose role in the business is receiver (TD-10) neither decides an overspend nor sets a budget, even when named as an approver, unless the business lets receivers decide. An owner is never kept out. TD-05's own purchase approvals are not changed by this choice. |
