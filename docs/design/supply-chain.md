# Supply-chain roles — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-25: built locally against the defaults in §9 (R3-10). **Built:** core-api's Network (brands, authorisations, restricted lines), Pricing (B2B price lists) and Commerce (the restricted-line check and B2B prices in line pricing, the dealer's upstream catalogue, the buy box's badges); Seller Hub's "Your brands" and "Distribution" pages; the storefront's authorised badge and the dealer's upstream catalogue (`/account/supply`); Ops' brand claims (`/queues/network/brands`). No Payments change (§6); Payments' reserved migration 0030 is unused |
| **Plan task** | R3-10 |
| **Inputs** | R3 plan W9 and §4; PRD §5 (manufacturers, distributors, dealers); `trade-accounts.md` (business buyers, T1–T5); `marketplace-orders.md` (the order engine, M1); `pricing.md` (I4 append-only configuration, `trade_tiers`); `invoices-and-tax.md` (goods invoices with the buyer's GSTIN); `network.md` (parties, verification); `seller-hub.md` |
| **Deployable** | `services/core-api` modules `network`, `pricing`, `commerce` and `catalogue` (one read); screens in `apps/seller`, `apps/web` and `apps/ops` |

---

## 1. Purpose and boundary

A **brand** (a manufacturer) is a verified seller organisation whose claim to a brand name Ops verified. The brand **authorises** businesses per region (GST states): **distributors**, which sell its goods to dealers as the seller of record, and **dealers**, which buy them upstream as a business with their GSTIN. A distributor keeps a **B2B price list** per dealer tier; a dealer orders upstream from the distributors authorised where it is, at its tier, through the marketplace's own cart, checkout and seller orders. A brand may mark some of its products as **restricted lines**: only its authorised channel buys them. Listings show an "authorised distributor" or "authorised dealer" badge.

It does **not**:
- add an order engine: upstream orders are marketplace orders (`marketplace-orders.md`), the dealer a business buyer (`trade-accounts.md` T1, T3), the distributor a marketplace seller with TCS and 194-O as any other;
- add an Identity organisation kind: a brand is a seller organisation (§9 Q1);
- change Payments: the goods invoice already carries the seller's GSTIN as supplier and the business buyer's name, address and GSTIN (R1-14);
- index badges in search results (Search keeps its document; §9 Q7).

| # | Invariant |
|---|---|
| S1 | A brand is claimed by a verified seller and verified by Ops (`network:manage`); `pending → verified | rejected`, `verified → revoked`. Only a verified brand authorises, restricts or badges; revoking a brand voids its authorisations, restrictions and badges at once |
| S2 | One brand name (trimmed, single-spaced, case-insensitive) is pending or verified for one organisation at a time; it is matched to the catalogue's product `brand` the same way |
| S3 | An authorisation is `active` until the brand revokes it (`active → revoked`, never back); one active authorisation per brand, partner and role; a new one is a new row |
| S4 | Distributors are verified sellers; dealers are verified sellers or trade buyers; both are found by their GSTIN. A seller holding an active dealer authorisation may buy as a business in the cart (kind `seller`) |
| S5 | A restricted line is bought only from a distributor the brand authorised for the delivery's GST state, by a business it authorised as a dealer for that state. Checked on the server whenever a cart is priced and again at checkout (`brand_restricted`); a cart without an address accepts any state both the distributor and the dealer are authorised in (a pair sharing none is refused at once), the checkout the site's. A project's materials order (materials-orders.md C1, its preview and its placing) is checked the same way for its seller at the site's GST state, the customer buying for themselves (no dealer): a restricted line is refused 422 `BRAND_RESTRICTED`. Every other path that orders goods (procurement, an RFQ's award, a reorder, samples) prices through the checkout and so carries `brand_restricted` |
| S6 | When an authorised dealer buys a brand's line from an authorised distributor (the same state), the line is priced at the dealer's tier on the distributor's B2B list: the product's discount, else the list's brand-wide one, else the trade tier as before. The discount is on the frozen line (`tierDiscountBps`, trade-accounts.md T4), seller-funded, so refunds, credit notes and the release honour it unchanged |
| S7 | A distributor keeps lists only for brands it is authorised for, of the brand's own products; it sees only the dealers it serves (same brand, shared states) and only its own prices. A brand manages only its own brands (organisation-scoped routes) |
| S8 | The badge shows a seller's active role for the product's verified brand; a distributor's badge wins over a dealer's |
| S9 | The dealer's upstream catalogue shows only the offers of distributors authorised for its brands in states it shares, of those brands' products, at its tier |

## 2. Data model

### core-api, migration `0126_supply_chain`

**`network_brands`** (Network): `id` (`brn_…`), `org_id` (→ `network_parties`), `name`, `name_key` (= lower(name)), `trademark_number`, `status` (`pending` · `verified` · `rejected` · `revoked`), `restricted_product_ids` (catalogue `prd_…`, at most 500), `status_note`, `decided_by`, `decided_at`, `created_by`, `created_at`, `updated_at`. Unique `name_key` where pending or verified (S2).

**`network_brand_authorisations`** (Network): `id` (`bau_…`), `brand_id` (→ brands), `partner_org_id` (→ `network_parties`), `role` (`distributor` · `dealer`), `state_codes` (GST codes, 1–38), `tier` (dealers only), `status` (`active` · `revoked`), `created_by`, `created_at`, `revoked_by`, `revoked_at`, `revoke_note`. Unique (brand, partner, role) where active (S3).

**`pricing_b2b_price_lists`** (Pricing): `id` (`bpl_…`), `seller_org_id`, `brand_id`, `tier`, `brand_discount_bps` (null: products not named are at list), `effective_from`, `created_by`, `created_at`. Append-only (pricing.md I4): each save is a version; the latest at or before an instant is the list (ties by id).

**`pricing_b2b_price_list_items`** (Pricing): `list_id`, `product_id`, `discount_bps` (0–10000).

No personal data: businesses, GST state codes, tiers and the ids of the users who acted (as every audit row).

## 3. State machines

| Aggregate | Transitions | Who |
|---|---|---|
| Brand | `pending → verified` (approve), `pending → rejected`, `verified → revoked` | Ops (`network:manage`); a rejected or revoked brand is claimed again as a new row |
| Authorisation | `active → revoked` | The brand's owners |

Invalid transitions answer 409 `INVALID_TRANSITION`. Every change writes an audit row in its transaction: `network.brand.claimed`, `.decided`, `.lines_set`, `.authorised`, `.authorisation_revoked`, `pricing.b2b_price_list.set`.

## 4. API

| Route | Auth | What |
|---|---|---|
| `GET/POST /v1/orgs/:orgId/brands` | `org:network:read` · `org:network:manage`, org-scoped | The organisation's claims; claim `{ name, trademarkNumber }` (422 `BRAND_OWNER_INVALID`, 409 `BRAND_TAKEN`) |
| `PUT /v1/orgs/:orgId/brands/:brandId/restricted-lines` | `org:network:manage`, org-scoped | `{ productIds }`, replaced whole; 422 `PRODUCT_NOT_OF_BRAND`, 409 `BRAND_NOT_VERIFIED` |
| `GET/POST /v1/orgs/:orgId/brands/:brandId/authorisations` | read · manage, org-scoped | List; authorise `{ gstin, role, stateCodes, tier? }` (422 `PARTNER_NOT_FOUND`, `TIER_NOT_ALLOWED`; 409 `ALREADY_AUTHORISED`) |
| `POST …/authorisations/:authorisationId/revoke` | manage, org-scoped | `{ note }` |
| `GET /v1/orgs/:orgId/supply/authorisations` | `org:network:read`, org-scoped | What the organisation holds |
| `GET /v1/orgs/:orgId/supply/dealers` | `org:network:read`, org-scoped | A distributor's dealers with its own list for each one's tier (S7) |
| `GET /v1/orgs/:orgId/supply/catalogue` | `org:network:read`, org-scoped | A dealer's upstream catalogue (S9) |
| `GET /v1/orgs/:orgId/b2b-price-lists` · `PUT …/:brandId/:tier` | `org:offers:manage`, org-scoped | A distributor's lists; save `{ brandDiscountBps, products }` (403 `NOT_A_DISTRIBUTOR`, 422 `PRODUCT_NOT_OF_BRAND`, `PRODUCT_REPEATED`, `B2B_DISCOUNT_TOO_HIGH` above 90%, `MAX_B2B_DISCOUNT_BPS`: NET-4) |
| `GET /admin/network/brands` · `POST /admin/network/brands/:brandId/decision` | `network:read` · `network:manage` | Ops' queue and decision `{ decision: approve · reject · revoke, note }` |
| `GET /v1/commerce/variants/:variantId/buy-box` | public | Gains `authorised: [{ sellerOrgId, role, brand }]` (S8) |
| `GET /v1/cart` and every cart answer, `POST /v1/checkouts` | as before | A line's problem `brand_restricted` (S5); its `tierDiscountBps` from the B2B list (S6); `GET /v1/cart/buyer`'s options include a dealer seller (kind `seller`) |
| `POST /v1/projects/:projectId/materials-orders` and `…/preview` | as before | 422 `BRAND_RESTRICTED` for a restricted line its seller may not sell to the customer (S5) |

No new permission: owners hold `org:network:manage` and `org:offers:manage` already (§9 Q6).

Every route above that this design adds is rate-limited per person, not per address (security review, NET-3): writes 30 a minute, reads 120 a minute (429 `RATE_LIMITED`). Authorising a partner looks a GSTIN up, so its limit also bounds probing which GSTINs are registered; the upstream catalogue reads up to 2,000 offers a call.

## 5. Events

None. Nothing outside core-api acts on an authorisation; carts and checkouts read the terms when they price. The audit rows of §3 record every change.

## 6. Calls to other modules and providers

- **Commerce → Network and Pricing** through the `SupplyChain` port (`commerce/ports.ts`), wired in `app.ts`: `terms` (Network decides each line with `decideLine`, Pricing's list gives the discount), `badges`, `upstream`.
- **Network → Catalogue** (`productBrands`) for restricted lines, **→ Pricing** (`b2bDiscounts`, `b2bLists`) through `SupplyPorts`.
- **Pricing → Network** (`isDistributor`, the brand's name) and **→ Catalogue** through `B2bPorts`.
- **Payments**: unchanged. The distributor's goods invoice to the dealer is a B2B tax invoice with both GSTINs (R1-14's `buyer`); TCS and 194-O apply to the distributor as to any marketplace seller.
- Providers: none.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A brand revokes a dealer, or Ops revoke the brand, while a cart is open | The next cart answer shows `brand_restricted` on restricted lines and list (or trade-tier) prices on the others; the checkout refuses until removed. A placed checkout keeps its frozen lines |
| The dealer's site is outside its authorised states | The cart without an address passes while the dealer and the distributor share a state (refused when they share none); with the address, and at checkout, the line is restricted |
| A distributor changes its list while a dealer's cart is open | The cart prices at the new list; a placed checkout keeps its frozen discount |
| Two saves of a list in one instant | Both kept; the later id is in force |
| A product's brand renamed in the catalogue | It leaves the brand's lines (matching by name, S2) until the brand's name or the product is corrected |
| More than 2,000 offers among a dealer's distributors | The upstream catalogue weighs the first 2,000 (by distributor and offer); the cart still prices any offer the dealer adds (§9 Q8) |

## 8. Tests

- **core-api** `test/supply-chain.test.ts` (Testcontainers): the verify (a brand claimed and verified, restricted lines, a distributor and a dealer authorised, the distributor's gold list, the buy box's badge, the dealer's upstream catalogue, the dealer buying as itself at 20% off, paid, accepted, delivered, the goods invoice with the distributor's GSTIN as supplier and the dealer's as buyer); an unauthorised trade buyer refused the restricted line at cart and checkout (and for itself) while the open line stays; the region and revocation; who may do what (another organisation's brand refused, a name taken, partners' kinds, the distributor's dealers and prices only, the dealer refused the distributor's list and lists of its own, a later list version, another brand's product refused, a revoked brand's badges gone).
- **Pure** `test/supply-rules.test.ts`: `decideLine` by role, region, brand and restriction; names, shared states, list discounts; the state machines.
- **Seller Hub** (vitest) `test/supply.test.ts`: the forms read into the API's bodies. **Storefront** (vitest) `test/supply.test.ts`: the badge, the business chosen, the dealer's price in words and the order form.
- **Playwright** `apps/web/e2e/supply-chain.spec.ts` on the local stack: the second seller claims a brand in Seller Hub, Ops verify it through the API, it restricts a tile and authorises the smoke seller (distributor) and a new trade firm (dealer, gold) in Seller Hub; the smoke seller saves its gold list in Seller Hub; the product page shows "Authorised distributor"; the firm's upstream catalogue shows the tile at its price, the cart prices it at the tier, the checkout pays, Ops accept for the seller, the carrier delivers, and the tax invoice carries both GSTINs; a second customer's cart shows the line as restricted.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | What a brand organisation is | **A verified seller organisation** with a verified brand claim: manufacturers sell on the marketplace already, and no Identity organisation kind (nor its migration) is needed |
| Q2 | How Ops verify a claim | The trade mark's registration number checked at the registry by hand; one Ops member decides (no second person: the claim is the seller's own) |
| Q3 | Region | **GST states** (the delivery site's state is the place of supply); finer regions (pincodes) wait for a brand that asks |
| Q4 | Who sets a dealer's tier | **The brand**, on the authorisation; each distributor prices each tier on its own list |
| Q5 | A B2B list's shape | **Discounts in basis points** off the distributor's offer price, per product and brand-wide, the same shape as trade tiers, so line pricing, refunds and releases are unchanged (S6). Net prices per SKU wait for a distributor that asks |
| Q6 | Permissions | Existing owners' permissions: `org:network:*` for brands, `org:offers:manage` for lists; no new role data in Identity |
| Q7 | Badges in search results | **Product pages only** (the buy box); search results carry none until Search indexes authorisations |
| Q8 | Restricted lines bought by consumers | **Refused**: a restricted line is for the authorised channel; an authorised dealer's own retail offers of it are not sold online (the dealer's counter, R2-50, is unaffected) |

## 10. Decisions taken unattended

Q1–Q8 above were taken unattended with the plan's W9 as the guide (2026-10-25). Each is reversible without a migration except Q1 (a brand organisation kind would need Identity's).
