# Vendor procurement — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18: built locally against the defaults in §9, with Pro's screens; §10 lists where the build departs from draft v0.1 |
| **Plan task** | R1-27 |
| **Inputs** | PRD §3.3 (vendors: buy materials for jobs), §5.2 (orders, delivery by date); R1 plan row R1-27 (trade catalogue at tier prices, buy for a job from the project's materials list, delivery to site by milestone, reorder, spend by project; credit later); `materials-orders.md` (the project's materials list, Q1; project orders are the customer's), `marketplace-orders.md` (carts, checkouts, seller orders, returns), `trade-accounts.md` (a verified vendor buys as its business, at the tier Ops give it, T1–T4); and the Projects notes `pro-app.md` (owners alone see money, Q3), `milestones.md`, `projects.md` (the contract's milestones and their due dates) and `project-home.md` Q4, which are not in this tree |
| **Deployable** | additions to `services/core-api` module `commerce` (and its ports to `projects`); screens in Pro, the contractor's app of the Projects product (not in this tree) |

---

## In this product

Vendor procurement is a link between the two products of the platform (link L6 in
[editions.md](editions.md) §5): a contractor of the Projects product buys a project's goods from
the Materials store. This product is Materials alone, and it has no vendors (E-D9). The routes of
§4 answer `FEATURE_OFF`, and `commerce_checkouts.project_id` stays null. A business buying for its
own sites uses trade procurement on the customer site instead: procurement contexts are standalone
here ([procurement-screens.md](procurement-screens.md)). The commerce code this note added stays, so the
link works again when the Projects product is added and the edition is Combined. The rest of this
note is the design as built for that case.

## 1. Purpose and boundary

A contracted vendor's owner buys a project's materials from Pro: they choose lines from the project's materials list and how many of each, Pro prices them as a marketplace checkout bought for the vendor's verified business (its trade tier's prices, invoices in its name), to be delivered to the project's site in time for a milestone the owner chooses. The vendor pays, on the aggregator's page, as any marketplace buyer does; each seller ships its part; the list counts what was ordered. Pro shows each project's purchases and what they came to, lets the owner order the same again, and the Money page shows the spend by project.

It does **not**:
- change project materials orders (R1-11): those are the customer's, bought by the customer; this is the vendor's own purchase for the job, a marketplace checkout (`kind = 'marketplace'`) that carries the project;
- give credit: the vendor pays now (credit lines come through a lending partner, R2);
- add a second catalogue: the vendor's trade catalogue is the storefront's shop with its business chosen in the cart (trade-accounts.md), which Pro links to; buying for a job prices each list line the same way;
- charge the customer anything, or show them the vendor's prices: the customer's list shows what was ordered, as it does for their own orders.

| # | Invariant |
|---|---|
| V1 | Only the owner of the project's contracted vendor buys for it, while the project is contracted, and only as the vendor's business when Network has it verified (trade-accounts.md T1) |
| V2 | The goods go to the project's site, the customer's address the vendor already sees once contracted (pro-app.md); the seller sees it only when it delivers itself (marketplace-orders.md) |
| V3 | A purchase is a marketplace checkout bought for the vendor (`buyer_org_id`) and frozen with its project (`project_id`, the trigger refuses later changes); each line keeps its list item, so the list's ordered counts include it |
| V4 | Each seller order asks for the goods by the chosen milestone's start (`wanted_by`); a consignment whose promise is later says so before paying, and is not refused |
| V5 | A project's spend is what its paid purchases came to, goods and freight with GST, less what was refunded to the vendor; nothing else is counted |

## 2. Data model

### core-api, migration `0053_procurement`

**`commerce_checkouts`** gains `project_id` (null for a shop purchase). It joins the frozen terms (V3). An index on `(buyer_org_id, project_id, paid_at)` serves the spend.

No new table: the checkout's seller orders already carry `project_id`, `wanted_by` and each line's `list_item_id` (R1-11's columns).

## 3. State machines

None new: the checkout and its seller orders are R1-13's. A purchase for a project pays, ships, returns and refunds as any marketplace order.

## 4. API

Vendor routes, org-scoped to the active vendor organisation; owners only (`org:money:read` to see, `org:money:manage` to buy), as money is (pro-app.md Q3).

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/orgs/:orgId/projects/:projectId/procurement` | `org:money:read` | What can be bought for the job: the list's lines with what is still to order, each with the offer the buy box picks for the site and its price at the vendor's tier; the live milestones not yet done, each with the date the goods are wanted by; whether the vendor buys as a verified business, and its tier |
| `POST /v1/orgs/:orgId/projects/:projectId/procurement/preview` | `org:money:manage` | `{ lines: [{ listItemId, quantity, offerId? }], milestoneId }`: the order priced as the checkout would (each seller's part, its freight and promise, and whether it arrives after the wanted date), freezing nothing |
| `POST /v1/orgs/:orgId/projects/:projectId/procurement/orders` | `org:money:manage`, `Idempotency-Key` | The same, plus who takes the goods at the site, a floor and a note: the checkout, its stock held and its payment opened (R1-13's answer) |
| `GET /v1/orgs/:orgId/projects/:projectId/purchases` | `org:money:read` | The project's purchases, newest first, each with its seller orders, and the spend (V5) |
| `GET /v1/orgs/:orgId/purchases` | `org:money:read` | The spend by project, for the Money page |

Paying again, cancelling a seller's part before dispatch, confirming receipt, claims and returns are the checkout's own routes (`/v1/checkouts/...`), as the owner placed it.

Errors: 404 for a project that is not the vendor's or not contracted (V1); 422 `BUYER_NOT_VERIFIED` while the vendor's party is not verified; 422 `LIST_ITEM_NOT_FOUND` for a line not open on the list; 422 `MILESTONE_NOT_OPEN` for a milestone done or superseded; R1-13's cart problems (`CART_INVALID` with each line's problem).

## 5. Events

None new. R1-13's checkout and seller order events carry the purchase; the customer of those events is the vendor's owner, who placed it.

## 6. Calls to other modules and providers

- **Commerce → Projects** through `CommercePorts`: the project (customer, site, contracted vendor, status, already there) and its live milestones (`milestones(projectId)`: position, title, due date, status).
- **Commerce → Identity**: the project's site, read as its customer's address (`addresses(customerId, [addressId])`) once V1 holds.
- **Commerce → Network and Pricing**: the vendor as a trade buyer and its tier's discounts (trade-accounts.md §6).
- Providers: Logistics and Payments as for any checkout.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The project's contract ends, or another vendor takes over | 404 from then on; purchases already placed stay the vendor's |
| Ops suspend the vendor | 422 `BUYER_NOT_VERIFIED`; nothing is bought at list prices in its name |
| The customer edits the list meanwhile | A removed line answers `LIST_ITEM_NOT_FOUND`; a changed quantity changes only what is shown as still to order |
| A promise later than the milestone's start | Shown in the preview and on the purchase; the owner chooses another seller or pays anyway (V4) |
| A seller cancels or the carrier returns the goods | Refunded to the vendor; the spend drops by it; the list counts the goods as not ordered again |

## 8. Tests

- **core-api** (`procurement.test.ts`): only the contracted vendor's owner sees and buys, a member, another vendor, a customer and a closed project refused; the options' remaining quantities and tier prices; the preview's wanted date and late consignments; a purchase placed, paid and delivered with the project frozen on the checkout and the list's lines on its orders; the list counting it; the spend after a refund; the Money page's spend by project; the vendor not verified refused.
- **Pro** (vitest, and its Playwright spec of the plan's verify: a vendor orders a project's materials for delivery at the next milestone, pays, and sees the spend on the project): Projects' tests, not in this tree.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | What kind of order a job's purchase is | **A marketplace checkout carrying the project**, bought for the vendor's business: the buy box, freight, several sellers, returns and trade prices come with it; R1-11's project orders stay the customer's |
| Q2 | Who may buy | **The vendor's owners**, as money is owners-only (pro-app.md Q3); members ask their owner |
| Q3 | When the goods are wanted | **By the chosen milestone's start**: the previous live milestone's due date, or today for the first; the owner sees which consignments arrive later |
| Q4 | Where they go | **The project's site**, with who takes them named by the vendor; never the vendor's own address (a later choice) |
| Q5 | What the customer sees | **The list's ordered quantities** (the contractor's purchases count); not the vendor's prices or sellers. The project home's "materials delivered" stays the diary's (project-home.md Q4) until a customer-facing view of the contractor's deliveries is designed |
| Q6 | The trade catalogue | **The storefront's shop, bought for the vendor's business** (trade-accounts.md), linked from Pro; buying for a job prices the list's lines at the same tier |
| Q7 | Reorder | **The same lines and quantities again**, priced today, from a past purchase of the project; lines no longer on the list are left out and said so |

## 10. Changes from draft v0.1

- **The site is the project customer's address, whoever pays.** A job purchase's checkout and seller orders name the vendor's owner as their customer (they placed and pay it); every later read of the site (the carrier's booking, a seller delivering itself, a return's pickup) resolves the address against the project's customer (`siteOwnerOf`), never the payer.
- **The spend counts each seller order's refund once:** what was held for a cancelled order (before delivery, or returned by the carrier), otherwise its claims and returns refunded or on their way (a claim Ops accepted, a return refunding; R1-31's review). Pro says so ("including those on their way"). It reads every paid purchase, without a page limit.
- **A disputed milestone (`issue`) is not open:** its work is done; goods are wanted for pending, funding and funded milestones only.
- **Paying buys what was checked:** the preview answers the offer each list line was priced with, and Pro sends it back when the owner pays, so a buy box that changed meanwhile does not swap the seller.
- **Pay again belongs to whoever placed the purchase;** another owner of the vendor sees that said in words. Paying returns to the customer site's order page with the mock aggregator (its page returns only there); a real aggregator returns where it is told.
- **Sellers see when a job's buyer wants the goods** (`wantedBy` on the seller order), beside their own promise.
- **Screens (Pro; Projects, not in this tree).** The buy page (`/projects/:id/materials/buy`, the list's lines with what is left to order, the offer at the vendor's tier, the milestone), the check page (each seller's part with freight and promise, a warning when a promise is later than the wanted date, the site contact and Pay), the project's purchases with the spend, pay-again and "Order the same again", a "Materials bought" section on the project, and "Materials bought by project" on Money.

