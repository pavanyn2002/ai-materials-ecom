# Trade accounts — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-17: built locally against the defaults in §9, with the screens; §10 lists where the build departs from draft v0.1 |
| **Plan task** | R1-14 |
| **Inputs** | PRD §3.2 (designers and architects: one catalogue, trade pricing tiers), §5.2 (business purchases), §5.4 (trade sign-up with GST and business verification; trade price tiers by volume); R1 plan D13; `network.md` (applications, PAN and GSTIN checked at the source, Ops' decisions); `pricing.md` (`trade_tiers`, Q1 seller-funded); `marketplace-orders.md` Q16, Q17; `invoices-and-tax.md` (goods invoices); `identity.md` (organisation kind `trade_buyer`) |
| **Deployable** | additions to `services/core-api` modules `network` and `commerce`, and to `services/payments` (the buyer on goods invoices); screens in `apps/web` and `apps/ops` |

---

## 1. Purpose and boundary

A trade account lets a designer's, architect's or contractor's business buy on the storefront at its trade tier's prices, with GST invoices made out to the business. The business is an Identity organisation of kind `trade_buyer`, verified through Network exactly as vendors and sellers are (PAN and GSTIN checked at the source, Ops decide). Ops give a verified business a tier; Pricing already holds each tier's discount. A customer who belongs to a verified business chooses, in the cart, whether they are buying for it or for themselves; a checkout for the business is priced at its tier and invoiced to its legal name, address and GSTIN.

It does **not**:
- price anything itself: the tier's discount is Pricing's (`trade_tiers`, resolved by seller, category, then `default`), seller-funded (pricing.md Q1), applied by checkout pricing to each line and frozen on it;
- verify documents: Network's provider checks PAN and GSTIN; Ops decide;
- give credit, statements or client boards (PRD §5.4, R2);
- change project materials orders (R1-11): those are the project's customer's; vendors buying for a job are R1-27.

| # | Invariant |
|---|---|
| T1 | Tier prices and business invoices go only to a checkout bought for an organisation the customer belongs to (owner or member), whose Network party is **verified**; a business bought for in the cart that the customer has left, or that is no longer verified, prices at list and its checkout is refused |
| T2 | The tier is the party's, set by Ops (`network:manage`), audited, and one that Pricing knows; a party without a tier is verified for business invoices but buys at list prices |
| T3 | A checkout freezes whom it was bought for (`buyer_org_id`) and the business's legal name, address and GSTIN as they were then (the trigger refuses later changes); every goods invoice and credit note of its orders carries them |
| T4 | The discount is on each frozen line (`tierDiscountBps`), so refunds, credit notes and releases already honour it, and the seller's release is on the discounted value |
| T5 | A trade buyer's application needs a verified PAN, and a verified GSTIN with its registered address when GST-registered; an unregistered business buys at its tier with invoices to its name but without a GSTIN |

## 2. Data model

### core-api, migration `0051_trade_accounts`

**`network_parties`** (network.md §2) gains:

| Column | Notes |
|---|---|
| `kind` | now also `trade_buyer` |
| `profession` | `interior_designer` · `architect` · `contractor` · `other`; trade buyers only (check) |
| `trade_tier` | The tier's name (`pricing.trade_tiers.tier`), or null; trade buyers and vendors only (vendors buy in Pro, R1-27) |
| `trade_tier_note` | Why Ops gave the tier or took it away; Ops only |

The unregistered check allows a trade buyer without a GSTIN. Trade buyers need no background check, payout account or turnover declaration.

**`commerce_cart_buyers`**: `customer_id` (primary key), `org_id`, `updated_at`. Whom the customer's cart is bought for; no row means themselves.

**`commerce_checkouts`** gains `buyer_org_id` (null for a personal purchase) and `buyer` (jsonb: `legalName`, `gstin` or null, `address` or null). Both join the frozen terms (T3).

### Payments, migration `0018_invoice_recipient`

**`invoices`** gains `recipient_name` and `recipient_address` (null for a consumer). A goods invoice for a business carries its legal name, address and GSTIN (`recipient_gstin`, already there); its credit notes copy them. The invoice prints them under "Billed to".

## 3. State machines

The party's states are Network's (`draft → in_review → verified | rejected`, `verified ↔ suspended`). A trade buyer is eligible to buy as a business while `verified`; its tier changes at any time by Ops. No new aggregate has a lifecycle.

## 4. API

### Network (core-api)

| Route | Auth | Change |
|---|---|---|
| `GET/PUT /v1/orgs/:orgId/network` · `POST …/submit` | `org:network:read` · `org:network:manage` | A `trade_buyer` organisation applies: legal name, business type, PAN, GST registration and GSTIN, registered address, `profession` |
| `GET /admin/network/parties?kind=trade_buyer` · `GET /admin/network/parties/:orgId` | `network:read` | The queue filters by kind; the party shows its tier and its last 90 days' purchases (paid checkouts bought for it), which Ops weigh for the tier (Q2) |
| `POST /admin/network/parties/:orgId/decision` | `network:manage` | `approve` takes an optional `tradeTier` for a trade buyer |
| `POST /admin/network/parties/:orgId/trade-tier` | `network:manage` | `{ tier: string or null, note }`: a verified trade buyer's or vendor's tier; 422 `TIER_UNKNOWN` when Pricing has no such tier |

### Commerce (core-api), signed-in users

| Route | Change |
|---|---|
| `GET /v1/cart/buyer` · `PUT /v1/cart/buyer` | `{ orgId: string or null }`: the businesses the customer may buy for (their verified `trade_buyer` and `vendor` organisations, with tier and GSTIN) and the one chosen. 403 `NOT_A_MEMBER` for another organisation, 422 `BUYER_NOT_VERIFIED` for an unverified one |
| `GET /v1/cart` and every cart answer | Priced for the chosen business: each line's `tierDiscountBps` and `discountPaise`, and `buyer` (name, GSTIN, tier) |
| `POST /v1/checkouts` | Bought for the chosen business, re-checked now (T1); 422 `BUYER_NOT_VERIFIED`, 403 `NOT_A_MEMBER`. The checkout's view carries `buyer` |

### Payments

`POST /v1/holds/:holdId/supply-invoice` takes an optional `buyer: { name, gstin, address }`; the GSTIN must be valid and is printed with the name and address. Invoices' views carry `recipientName` and `recipientAddress`.

## 5. Events

None new. Network's party events (`network.party.*`) carry trade buyers too; a tier change is audited (`network.party.tier_changed`).

## 6. Calls to other modules and providers

- **Commerce → Network and Pricing** through `TradePricing` (`commerce/ports.ts`), wired in `app.ts`: the buyer's party (kind, status, tier, legal name, GSTIN, address) from Network, and the tier's discount for the line's seller and category from Pricing. Commerce never imports either module.
- **Network → Commerce** through `NetworkPorts.tradeSpend` (the paid checkouts bought for a business since a date), wired in `app.ts`, and **Network → Pricing** for the tiers Pricing knows.
- **Commerce → Payments**: the goods invoice's `buyer`, from the order's checkout.
- Providers: none new (Network's PAN and GSTIN checks).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The customer leaves the business, or Ops suspend it, after choosing it | The cart prices at list and says why; the checkout is refused until they choose again |
| Ops change the tier while a cart is open | The cart prices at the new tier; a placed checkout keeps its frozen lines |
| A tier with no discount in force for a category | 0 for that category's lines (Pricing's resolution) |
| The GSTIN is cancelled after verification | Network's re-verification (network.md) suspends the party; until then invoices carry the GSTIN verified |
| Payments down when the goods invoice is issued | As today: the step fails and is retried (materials-orders.md) |

## 8. Tests

- **core-api** (`network-trade.test.ts`): a trade buyer applies (registered and not), is verified by a second person with a tier; tier changes, unknown tiers, the 90-day spend; vendors' tiers. `commerce-trade.test.ts`: the cart priced at the tier for the chosen business and at list for oneself; another organisation, an unverified one and a left one refused; the checkout freezes the buyer, its lines carry the discount, and the goods invoice carries the business; a credit note copies it. Pure: `network-rules.test.ts` gains the trade buyer's application rules.
- **Payments** (`goods-invoices.test.ts`): a business goods invoice with name, address and GSTIN; a bad GSTIN refused; the credit note copies the recipient; the HTML prints it.
- **web** (vitest): the trade application form read into Network's body, the buyer choice, the discounted line; **Playwright** (`apps/web/e2e/trade.spec.ts`): a designer signs up for a trade account with GST, Ops verify it with a tier through the API, the cart shows the tier's prices for the business and list prices for themselves, the checkout pays, a seller accepts, and the order's tax invoice names the business and its GSTIN.
- **Ops** (vitest): the queue's trade buyers, the tier on approval and its change.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Who is a trade buyer | **A verified business of kind `trade_buyer`** (designers, architects, contractors buying for clients), and **verified vendors** (their Network party is already verified): any member may buy for one with business invoices, at list prices until Ops give it a tier (T2). Homeowners are not |
| Q2 | How tiers are assigned (PRD: "by volume") | **Ops assign** at approval and change it later, seeing the business's last 90 days of purchases; an automatic rule by volume waits for real volumes (R2) |
| Q3 | Who in the business may buy for it | **Owners and members**: a design firm's staff order for its projects. Owners alone manage the application |
| Q4 | GST-unregistered businesses | **Allowed** with a verified PAN: tier prices and invoices to the business's name, no GSTIN (no input credit) |
| Q5 | Place of supply on a business invoice | **Where the goods are delivered** (IGST Act s.10(1)(a)), as for consumers; the buyer's GSTIN state does not change it |
| Q6 | Tier prices on product pages | **In the cart and at checkout** for the business chosen, where prices are worked out on the server; product pages show list prices and say a trade account's price applies in the cart |

## 10. Changes from draft v0.1

- **Membership is the session's.** Commerce reads whom the customer belongs to from the principal Identity's introspection gives core-api (`memberships`), not from Identity on each call. As core-api caches a session's principal for 60 seconds, `@platform/authz` now looks once more, past the cache, before refusing a user an organisation-scoped route (`reauthenticate`): the storefront creates the business's organisation, makes it the session's and saves its application in one step, which a cached principal would otherwise refuse for a minute. The cart's buyer is checked against the same principal, so leaving a business takes effect within that minute.
- **The cart's buyer is a separate answer.** `GET/PUT /v1/cart/buyer` returns `{ orgId, notice, options }`; every cart answer carries `buyer` (the business priced for, or null) and `buyerNotice` (`not_a_member` or `not_verified` when the business chosen no longer holds, §7). Each line carries `tierDiscountBps` and `discountPaise` (its list value less its taxable value).
- **The tier's scopes are the commission's:** the seller, the category and its ancestors nearest first, then `default` (`commissionScopes`), so a discount set on a parent category reaches its children.
- **What Ops weigh (Q2)** is the goods with GST of the checkouts paid for the business in the last 90 days, before refunds; freight is left out.
- **A checkout's frozen buyer** keeps its tier too (`buyer.tier`), so the order says at what tier it was priced.
- **Ops' reasons and the second person.** A tier change keeps its note (`trade_tier_note`, shown to Ops only) and is refused to the Ops member who created or submitted the party (SVC-8), as approval is. Approving takes `tradeTier: null` to take a tier away, and the audit names the tier before.
- **Addresses fit an invoice.** Network refuses a registered address longer than 400 characters on one line, the most Payments prints for a supplier or a buyer.
- **The storefront's trade page** acts on the trade organisation the customer owns; a member of someone else's firm buys for it from the cart and never sees its application.
- **Network's status event** (`network.party.status_changed.v1`) names `trade_buyer` parties; Comms tells only vendors, as before.
- **Screens.** Storefront: `/account/trade` (apply, or send a returned application again; its standing in words), "Buying for" above the cart's lines, the trade price on each line and the trade discount in the summary, "Buying for" at checkout (payment held back while the business no longer holds), and "Billed to" on the order. Ops: trade buyers in the network queue's kind filter, a tier on approval, and a Trade tier card (tier, last 90 days' purchases, change) on trade buyers and vendors.

