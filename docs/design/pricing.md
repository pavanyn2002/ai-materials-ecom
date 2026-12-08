# Pricing — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-13 |
| **Plan task** | R1-02 |
| **Inputs** | PRD §5.2, §6.2, §12, §14.3 rule 2; R1 plan T3, T12, D6, D14; ADR-0022; compliance note §5.3–§5.5; `docs/design/payments-ledger.md` (release breakdowns) |
| **Deployable** | `services/core-api` module `pricing` |

---

## 1. Purpose and boundary

Pricing computes every amount a customer, vendor or seller sees:
- line prices with trade tiers;
- GST, split CGST/SGST within a state or IGST across states;
- the platform fee and commission;
- the tax deductions on a payout: TDS under 194-O and GST TCS under s.52;
- the 9(5) path for unregistered vendors.

It returns frozen **snapshots**. Carts, orders and quotes store them, and Payments receives a release **breakdown** built from them.

It does **not**:
- store offers or catalogue data (Commerce, Catalogue);
- move money or post ledger entries (Payments; T12);
- decide when a release happens (Projects, Commerce);
- track a payee's running total for the financial year. Payments owns that figure, and the caller passes it in.

| # | Invariant |
|---|---|
| I1 | Every amount is integer paise; every percentage is integer basis points; rounding is per line, half-up, to the paisa |
| I2 | A snapshot's line totals sum exactly to its totals, and taxes split exactly (CGST + SGST = intra-state GST) |
| I3 | A release breakdown always passes Payments' checks (`checkBreakdown`): it sums to the releasable amount, the 9(5) and TCS rules hold, and the TDS rule holds |
| I4 | Configuration is append-only and effective-dated. A rule is never edited; a new row supersedes it from its `effective_from`. Every change is audited |
| I5 | The same inputs and the same configuration always give the same snapshot (pure functions; `PRICING_VERSION` names the formula version) |

## 2. Data model (`core_api` schema)

**`pricing_rules`**: commission and fee configuration.

| Column | Type | Notes |
|---|---|---|
| `id` | text `prr_…` | |
| `kind` | `commission` · `platform_fee` | |
| `scope` | text | `default`, `category:<id>`, `service:<code>`, `party:<org id>`; the most specific match wins (§6). A `category:` is a goods category's id or a service group's code |
| `rate_bps` | int, nullable | Percentage rule (commission; fee as a percentage) |
| `amount_paise` | bigint, nullable | Fixed fee; exactly one of `rate_bps` and `amount_paise` is set |
| `effective_from` | timestamptz | Not in the past when created |
| `created_by`, `created_at` | | |

Unique on (`kind`, `scope`, `effective_from`).

**`tax_rates`**: GST rate per HSN (goods) or SAC (services) code.

| Column | Type | Notes |
|---|---|---|
| `code` | text | HSN or SAC, digits only |
| `rate_bps` | int | 0, 500, 1200, 1800 or 2800 under current slabs |
| `effective_from` | timestamptz | |

Primary key (`code`, `effective_from`).

**`trade_tiers`**: the trade discount per tier, optionally per category.

| Column | Type | Notes |
|---|---|---|
| `tier` | text | e.g. `silver`, `gold` |
| `scope` | text | `default` or `category:<id>` |
| `discount_bps` | int | |
| `effective_from` | timestamptz | |

No PII in any table. `audit_log` records every insert.

## 3. State machines

No aggregate has a lifecycle here. Configuration rows are immutable facts with effective dates (I4).

## 4. Computations (pure, `modules/pricing/compute.ts`)

`PRICING_VERSION = 1`. Inputs are paise and basis points; outputs are paise strings in the snapshot.

**Goods line** (`priceGoodsLine`):

```
taxable  = unit × qty − tier discount (unit × qty × tier_bps, half-up)
gst      = taxable × rate_bps        → split CGST/SGST (allocate 1:1, odd paisa to CGST)
                                        or IGST when supplier state ≠ place of supply
total    = taxable + gst
```

**Service quote** (`priceServiceQuote`), per vendor classification (D13):
- **Registered:** `taxable = Σ lines`; `gst = taxable × SAC rate`; customer total = `taxable + gst`.
- **Unregistered (9(5)):** `service value = Σ lines`; `gst95 = service value × SAC rate`. {Brand} invoices it and pays it in cash. Customer total = `service value + gst95`.

**Platform fee** (`platformFee`): fixed or a percentage of the order's or milestone's taxable value, plus 18% GST. It is shown to the customer as its own line.

**Release breakdown** (`releaseBreakdown`) is produced in exactly Payments' wire shape (`payments-ledger.md` §5):

| Field | Registered | Unregistered |
|---|---|---|
| `supplyPaise` | taxable + vendor GST | service value |
| `gst95Paise` | 0 | service value × SAC rate |
| `commissionPaise` | taxable × commission bps | service value × commission bps |
| `commissionGstPaise` | commission × 18% | commission × 18% |
| `tdsPaise` | 194-O on the gross excluding GST (taxable): 10 bps with PAN, 500 bps without PAN; 0 when exempt | the same, on the service value |
| `tdsExemptReason` | `below_5_lakh_individual` when the payee is an individual or HUF with PAN and `grossThisYear + supplyPaise ≤ ₹5,00,000` | the same |
| `tcs*Paise` | 50 bps of taxable: CGST 25 + SGST 25 within a state, IGST 50 across states | 0 |
| `platformFee*` | when the release carries the platform fee | the same |

The exemption test uses `supplyPaise`, which includes the vendor's GST, because that is the figure Payments checks (`checkTds`). This is stricter than the legal base (gross excluding GST). It can only end the exemption early, which over-deducts a little and never under-deducts (§9, Q2).

**Worked example (compliance §5.4):** a registered vendor, ₹1,00,000 service, 18% GST, 10% commission, intra-state. TDS ₹100; TCS ₹250 CGST + ₹250 SGST; commission ₹10,000 + ₹1,800 GST. The vendor is owed ₹1,18,000 − 100 − 500 − 11,800 = **₹1,05,600**. A unit test asserts exactly this.

**Snapshot**: `{ pricingVersion, computedAt, inputs, lines[], totals, rules: [{ id, kind, scope, rateBps|amountPaise }] }`. The rules used are copied in, so a snapshot explains itself after configuration changes.

## 5. API

Staff routes for configuration. Other modules call `compute` and the resolver through the module's `index.ts`, in-process.

| Route | Auth | Purpose |
|---|---|---|
| `GET /admin/pricing/rules?kind=&scope=` | `pricing:read` | Current and scheduled rules |
| `POST /admin/pricing/rules` | `pricing:manage` | Add a rule (append-only; `effective_from` ≥ now) |
| `GET /admin/pricing/tax-rates?code=` | `pricing:read` | Rates by HSN/SAC |
| `POST /admin/pricing/tax-rates` | `pricing:manage` | Add a rate from a date |
| `GET /admin/pricing/trade-tiers` | `pricing:read` | Tier discounts |
| `POST /admin/pricing/trade-tiers` | `pricing:manage` | Add a tier discount from a date |
| `POST /admin/pricing/preview` | `pricing:read` | Compute a quote and its release breakdown from the current rules, for Ops to check configuration before it takes effect |

The new permissions are `pricing:read` (admin, finance, ops) and `pricing:manage` (admin).

## 6. Rule resolution

The caller passes scopes from most to least specific, e.g. `['party:org_…', 'service:tiling', 'category:surfaces', 'default']`. Every caller builds them with `ruleScopes` (`pricing/scopes.ts`), so they read in one order: **the payee (`party:`), then the service (`service:`), then its categories nearest first (`category:`), then `default`**; what a release does not have is left out.

- **Goods lines** (materials and marketplace orders, samples, RFQs, trade tiers; `commissionScopes`): the seller, then the line's category and its ancestors, then `default`. A goods line has no service.
- **Vendor and partner work** (milestones and their split releases, quick jobs with AMC visits and installations, enquiry bookings; `serviceCommissionBps` and `priceBookingRelease`): the vendor or partner, the service, the service's group (Catalogue's `catalogue_service_pages.group_code`, the only level services have; TP-02), then `default`. The group is read at the release, as the rules are. A service without a group has the chain it always had. The installation of a goods line takes its service's group, never the goods' category: a goods category's rule is the seller's commission, not the installer's. With `projects.commission.lock_at_signing` on, a milestone's contract resolves its rule once, when it is drawn up, and its releases take that rate (or Ops' two-person override) instead (milestones.md §4b, TF-11).
- **Previews** (adaptability.md §10.2) price open documents with the same scopes.
- **Toolkit links** keep their own chain (`party:`, `toolkit`, `default`; toolkit.md Q5). **Platform fees** are looked up for `service:` then `default` only.

For each scope in order, the resolver looks for rows of the requested kind with `effective_from ≤ at`; the latest such row in the first scope that has one wins. **GST by HSN** (`hsnRate`, added for Catalogue in R1-05): the rate for the full HSN, else its first 6 digits, else its first 4, each the latest row in force. Catalogue refuses to publish a product without one, and goods prices use the same lookup, so the check and the price agree.

For **commission**, a missing match (no `default` either) is a configuration error (`PRICING_RULE_MISSING`, 422, logged at error level as `commission rule missing`), never a silent zero. **Platform fees are optional**: no matching rule means no fee.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| No rule or tax rate for an input | `PRICING_RULE_MISSING` / `TAX_RATE_MISSING`; nothing is priced with a guessed zero |
| Rule added with `effective_from` in the past | 422: past prices must not change |
| Concurrent rule inserts for the same scope and time | Unique index; the second gets 409 |
| Breakdown would fail Payments' checks | A pricing bug: property tests assert Payments' rules, and the R1-13 and R1-22 end-to-end tests release through the real Payments service |

## 8. Tests

Property tests with fast-check:
- I2: lines sum to totals, and splits sum exactly.
- I3: every generated release breakdown satisfies the rules Payments' `checkBreakdown` enforces: the sum, no negative lines, 9(5) only for unregistered payees, no TCS for them, and TDS present or validly exempt. The boundary lint forbids importing Payments' source, so the end-to-end tests in R1-13 and R1-22 release real breakdowns through Payments, and any drift fails there.
- I5: computation is deterministic.

Unit tests:
- the compliance §5.4 example;
- the 9(5) example (₹10,000 → ₹11,800);
- the TDS exemption crossing within a financial year;
- no PAN → 5%;
- intra-state vs inter-state splits.

Integration tests cover the routes, permissions, audit rows and resolution precedence. The target is ≥ 90% branches on `compute.ts`.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Who funds trade-tier discounts? | **The seller**: the tier lowers the seller's invoice, so it also lowers the 194-O gross (compliance §5.4: seller-funded discounts reduce it) |
| Q2 | Should Payments' exemption test move to the gross excluding GST (the legal base)? | **Keep the stricter test** for R1; revisit with the CA before launch (R1-03 review) |
| Q3 | Platform fee on materials orders | **Off by default** (no `default` platform-fee rule for materials); Ops can add one |
