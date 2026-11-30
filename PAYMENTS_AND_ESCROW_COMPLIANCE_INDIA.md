# {Brand} — Payments, escrow and marketplace compliance in India

| | |
|---|---|
| **Status** | Research note v0.1, 2026-10-13. Not legal advice; written to brief counsel and to shape R0-06 |
| **Inputs** | RBI Regulation of Payment Aggregators Directions 2025 (primary text), RBI PA/PG Guidelines 2020, RBI PPI Master Directions 2021 (as amended) and the draft PPI Directions 2026, Income-tax s.194-O, CGST s.52 and s.9(5), Consumer Protection (E-Commerce) Rules 2020, DPDP Act 2023 and Rules 2025, FDI Press Note 2 (2018), RBI Digital Lending Directions 2025 |
| **Feeds** | `R0_IMPLEMENTATION_PLAN.md` §3 (D5, D10–D12) and R0-06; `PRODUCT_REQUIREMENTS.md` §5.2, §6.2, §12, §20.3 |

---

## 1. Verdict in one paragraph

The PRD's escrow model is legal in India, but **the platform cannot be the one holding the money**. Collecting customer payments and settling them to third-party vendors and sellers is "payment aggregation", which needs RBI authorisation (₹15 crore net worth rising to ₹25 crore) and a PA business is barred from running a marketplace. So the platform must route every customer rupee through an **authorised payment aggregator** whose escrow account at a scheduled commercial bank holds the funds, and the ledger in R0-06 becomes a **record of money held elsewhere**, never custody. Milestone release on customer approval is achievable because the 2025 Directions make settlement timing contractual between the PA and the merchant. Three features in the PRD need redesign before R1: the **wallet** (refund-to-wallet, sample-fee credit, trade points as stored value), **cash on delivery** through escrow, and the assumption that the platform can be a **hybrid 1P/3P seller** if it ever takes foreign investment. Everything else is tax and consumer-law plumbing that mostly lands in R1, but the ledger account chart (D4) must include the TDS, TCS and section 9(5) GST accounts from day one.

---

## 2. Findings by topic

### 2.1 Who may hold customer money (RBI Payment Aggregator Directions, 15 Sept 2025)

| Rule | What the text says | Consequence for {Brand} |
|---|---|---|
| Definition of a PA (para 4(i)) | An entity that "facilitates aggregation of payments made by customers to the merchants" and subsequently settles the collected funds to them | A marketplace that collects for sellers/vendors and pays them out is doing PA activity. The 2020 guidelines (para 3.6) already required e-commerce marketplaces offering PA services to separate that activity and get authorised |
| PA may not run a marketplace (para 10(b)) | "A PA business shall not carry out marketplace business" | {Brand} cannot become its own PA. Use an authorised PA (Razorpay, Cashfree, PayU, bank PAs) |
| Merchant includes marketplaces (para 4(f)) | "An entity or a marketplace that sells goods, provides services, or offers investment products" | {Brand} is onboarded by the PA as a marketplace merchant; vendors and sellers are onboarded as linked sub-merchants |
| Marketplace must not collect for non-onboarded sellers (para 13(f)) | The PA must ensure a marketplace "does not accept payments for a seller not onboarded on to the marketplace's platform" | Every vendor or seller who receives money must be onboarded and KYC'd before their first payout. Affects Vendor Network (R1) and the Pro "payment links for off-platform clients" feature (R2): the vendor is the sub-merchant; the platform never collects for them into its own account |
| Escrow (para 16, Table 1) | Non-bank PAs keep merchant funds in an escrow account at a scheduled commercial bank. Permitted credits: receipts from payers for onboarded merchants, pre-funding. Permitted debits: payments to onboarded merchants, refunds, PA commission, third-party payments on the merchant's direction. Day-end balance must cover all unsettled merchant funds | The PA's escrow is the real escrow. The platform's "hold" is a settlement instruction to the PA, mirrored in the R0 ledger |
| Settlement timing (Table 1) | Credit to the merchant's account is "as per the agreement between the PA and the merchant"; the agreement must be fair and state timelines transparently. The 2020 regime's fixed deadlines (Ts+1 ship-based, Td+1 delivery-based, Tr+1 refund-window-based) are replaced by the contractual rule | A milestone hold released on customer approval, or auto-released after N days, is a settlement rule to write into the PA agreement and the customer terms. It is not forbidden; it is a contract term. Counsel to confirm any outer limit the PA's own policy imposes |
| Cash on delivery (para 18(b)) | "The escrow account shall not be operated for 'Cash-on-Delivery' transactions" | PRD §5.2 "COD for small orders" must be collected by the seller or the carrier, outside the PA flow. If the platform's partner collects cash, that is a separate agreement and ledger path. Simplest: drop COD from R1 |
| Merchant KYC (para 13) | The PA does CDD on merchants per the KYC Master Direction; a lighter process applies below ₹40 lakh turnover; background checks required; merchants onboarded from 1 Jan 2026 follow the new rules | Vendor and seller onboarding (R1) must collect what the PA needs (PAN, OVD, bank proof, contact verification) and pass it through the PA's sub-merchant API. Design the onboarding form around the PA's schema, not the other way round |
| Authorisation and capital (paras 5–6) | ₹15 crore net worth at application, ₹25 crore by the end of the third financial year; offline-only PAs had until 31 Dec 2025 to apply | Not a path for {Brand} at launch |

**Provider note.** Razorpay's Route product (linked accounts, deferred or delayed transfers, on-hold transfers) is the direct fit for the store and for milestone payouts. Its docs state that since the September 2025 Directions, access requires a minimum turnover and that linked accounts must "directly interface with your customers to provide goods or services". Vendors and sellers satisfy the second condition; the turnover threshold may block a pre-launch platform, so get written confirmation from two PAs during R0-11 procurement. Cashfree's equivalent (Easy Split) was not verified in this research.

### 2.2 Bank escrow as the alternative for projects

For high-value, long-duration project milestones, a **bank escrow with a tripartite agreement** (customer, vendor, bank as escrow agent, with the platform as orchestrator) is the structure used in construction and M&A. Escrow-as-a-service providers (Castler and similar) orchestrate this over partner banks with milestone-based release and multi-party approvals. The legal basis is the Indian Contract Act (agency and conditional payment), not RBI PA rules, and funds sit with a bank, which is the cleanest answer to the PRD's "what if they take the money and vanish" promise.

Trade-off: higher per-account cost and onboarding friction than a PA hold. Recommended split, to be decided as **D11**:

- **Store orders and small projects**: PA split settlement with deferred transfer until delivery or milestone approval.
- **Projects above a threshold** (for example ₹5 lakh or longer than 30 days): bank escrow via an escrow-as-a-service partner.

Either way the R0 ledger is the same: an asset account "funds held at PA/escrow bank", liabilities per customer hold, and payables per vendor.

### 2.3 Wallets, store credit and points (RBI PPI Master Directions)

| Rule | What the text says | Consequence |
|---|---|---|
| Closed-system PPI (para 2.1) | Issued "for facilitating the purchase of goods and services from that entity only"; "cannot be used for payment or settlement for third party services"; not regulated by RBI | A balance spendable with third-party sellers or vendors on the marketplace is **not** a closed PPI. It is a regulated PPI and needs an authorised issuer |
| Draft PPI Directions 2026 (released 22 April 2026, comments closed 22 May 2026) | Per law-firm analysis, the draft removes the closed-PPI category but keeps the exemption for instruments issued by any entity "other than a marketplace". Store credit on a marketplace would need a licensed PPI issuer | The direction of travel is explicitly against marketplace wallets |
| Refunds (para 14.3) | Refunds go back to the instrument the customer paid with; refunds for payments made by another instrument "shall not be credited to PPI" | "Refunds to source or wallet" (PRD §5.3) becomes refunds to source only, executed by the PA |

**Redesign for R1 (D12):** no stored-value wallet. Replace with promotions that are discounts, not money: the sample fee becomes a single-use coupon equal to the fee; trade points become a discount ledger applied at checkout and never redeemable for cash; "wallet" in Ops shows a customer's open holds and pending refunds, not a balance they can spend. If a real wallet is wanted later, it is issued by a licensed PPI partner, not by {Brand}.

### 2.4 Tax on payouts and platform facilitation

| Rule | Current position | Ledger / product impact |
|---|---|---|
| **Income-tax s.194-O** (TDS by e-commerce operators) | 0.1% of gross sales or services facilitated, from 1 Oct 2024 (was 1%). Resident participants only. Individuals/HUFs exempt up to ₹5 lakh gross per year. 5% if no PAN. Where 194-O applies, no other TDS section applies to that transaction | Withhold on every vendor and seller payout; account "TDS 194-O payable"; quarterly 26Q and Form 16A to participants; PAN mandatory in onboarding |
| **CGST s.52** (TCS by e-commerce operators) | 0.5% (0.25% CGST + 0.25% SGST, or 0.5% IGST) on net taxable supplies made through the platform, from 10 July 2024 (was 1%). ECO registration is mandatory with no turnover threshold (s.24(x)). Sellers of goods through an ECO must register regardless of turnover; service suppliers are exempt below ₹20 lakh except s.9(5) services. ECO cannot use the composition scheme | Collect on each order and project settlement; account "GST TCS payable"; monthly GSTR-8; sellers need GSTIN before listing goods |
| **CGST s.9(5)** (ECO liable as deemed supplier) | For notified services supplied through an ECO by persons not liable to register, the ECO pays the GST. Notification 17/2017 as amended by 23/2017 includes "house-keeping services such as plumbing, carpentering" when the supplier is below the registration threshold | Small unregistered plumbers, carpenters and similar trades on {Brand} make the platform the GST payer on their services. Pricing (R1) must know each vendor's registration status; ledger needs "output GST under 9(5)" separate from GST on commission. Check whether broader interior/renovation works fall under the entry; counsel to confirm |
| **GST on commission and fees** | Platform commission and convenience fees are services supplied by {Brand}; 18% GST, invoiced to the vendor/seller/customer as applicable | Accounts: commission revenue, GST on commission |
| **Vendor-side TDS on commission** | Vendors deducting 194-H on commission they pay the platform is displaced where 194-O applies to the same transaction; confirm treatment with the CA for the net-settlement model | Document the netting convention in the PA agreement and vendor terms |

**Ledger account chart (D4) must therefore include from v1:** customer holds (liability), vendor/seller payables, platform commission revenue, GST on commission, GST TCS payable (CGST/SGST/IGST), output GST under 9(5), TDS 194-O payable, refunds payable, funds held at PA, funds held at escrow bank, PA fees expense. Rates are configuration in R1 Pricing; the accounts are R0.

### 2.5 Merchant of record (new decision D10)

Two legal shapes for the services business:

| Shape | Who contracts with the homeowner | Money flow | Tax | Liability | Notes |
|---|---|---|---|---|---|
| **A. Marketplace (facilitator)** | The vendor. {Brand} provides matching, templates, escrow orchestration, support | Customer → PA escrow → vendor (net of commission, TDS 194-O, GST TCS) | Commission GST only, plus 9(5) where it bites | Consumer Protection E-Commerce Rules apply as a marketplace; vendor is the supplier | Matches the PRD. Compatible with FDI. Platform "confirms" rather than "assigns" the vendor to avoid looking like the contractor (relates to D3) |
| **B. Contractor of record** | {Brand}. Vendors are subcontractors | Customer → PA → {Brand}'s own account; vendors paid as suppliers | GST on the full project value (works contract, 18%), input credit on vendor invoices; TDS 194-C on subcontractors | Full consumer and defect liability on {Brand}; employment/contract-labour exposure | More control and margin; much more liability; incompatible with FDI in the inventory-model sense |

**Recommendation:** A for R1, with contracts generated from the accepted quote naming the vendor as the service provider and {Brand} as facilitator and escrow orchestrator. If the business later wants B for premium projects, run it as a separate legal entity.

### 2.6 Consumer Protection (E-Commerce) Rules 2020

- Grievance officer named and displayed; acknowledgement within 48 hours; resolution within one month. Nodal contact person resident in India.
- Marketplace must display seller legal name, address, contact, ratings basis, and an explanation of ranking parameters; obtain seller undertakings that listings are accurate; sellers must give price breakup, country of origin, return/refund terms, and their own grievance contact.
- No unfair trade practices; no cancellation charges on consumers unless the entity bears similar charges.
- R0 impact: none beyond the audit log. R1 impact: PDP seller block, ranking-explanation page, support SLAs in Ops, seller onboarding undertakings, Legal Metrology declarations for packaged goods.

### 2.7 DPDP Act 2023 and Rules 2025

- Rules notified 14 Nov 2025. Notice, consent, data-principal rights and most fiduciary duties apply after an 18-month transition, i.e. from **13 May 2027**. The Data Protection Board exists now; consent-manager registration opens around Nov 2026. Rule 8(3) requires at least one year's retention of personal data and logs for specified purposes (verify the exact scope).
- R0 impact: Identity stores consent records (purpose, timestamp, version of notice) from the first user; retention and deletion are policy fields, not afterthoughts; logs redact PII (already in the plan). R1/R2: data export and erasure endpoints, breach-notification runbook.

### 2.8 FDI policy (Press Note 2 of 2018)

- 100% FDI under the automatic route for the **marketplace** model; **inventory**-based e-commerce is prohibited for FDI. A seller is deemed inventory-controlled if more than 25% of its purchases come from the marketplace or its group; no equity in sellers; no mandated exclusivity.
- Consequence: PRD decision D6 (pure marketplace / own inventory / hybrid) is a financing decision as much as a product one. If foreign capital is on the table, D6 resolves to marketplace-only.

### 2.9 Credit, EMI and pay-later (R2–R3)

- RBI Digital Lending Directions (8 May 2025), now Chapter III of the NBFC Credit Facilities Directions (28 Nov 2025): the platform acts as a **lending service provider** under a written agreement with the regulated lender; disbursal and repayment flow directly between lender and borrower, never through the platform; the lender reports the platform's app on RBI's CIMS portal; key-fact statement and cooling-off rules apply.
- Not an R0 concern. Note for R2: "credit line" for trade buyers means a lender's credit line surfaced in checkout, not {Brand} extending credit from its own books.

---

## 3. What changes in the PRD (proposed edits for the owner)

| PRD section | Change |
|---|---|
| §5.2 "COD for small orders" | Either remove from R1 or re-specify as carrier-collected cash outside PA escrow, with its own reconciliation path |
| §5.2 "Samples: fee credited against a later order" | Fee becomes a single-use coupon, not a credit balance |
| §5.3 "Refunds to source or wallet" | Refunds to source only |
| §5.4 / §7.2 "Trade points redeemable against orders", "credit line" | Points are discounts applied at checkout, never cash-equivalent; credit line is a lender's product |
| §6.2 Escrow | Replace "funds are held in the ledger" with "funds are held by the authorised payment aggregator or escrow bank; the ledger records holds and releases and instructs settlement" |
| §12 Business model | Add TDS 194-O, GST TCS and 9(5) handling as cost-to-serve items; note COD exclusion |
| §14.1 Payments & Ledger | "Escrow holds/releases" become "settlement instructions to the PA/escrow bank"; add reconciliation against PA settlement reports as a daily obligation |
| §20.3 | Add D10 (merchant of record), D11 (PA split settlement vs bank escrow by project size), D12 (no stored-value wallet); re-word D5 |

---

## 4. Questions that needed a CA / counsel view

1. Deferred settlement until customer approval, auto-release after N days: consistent with the 2025 Directions? Any outer limit?
2. Vendor-as-sub-merchant structure for the Pro "payment links for off-platform clients" feature.
3. Which interior and renovation services fall under CGST s.9(5), and how registered vs unregistered vendors are distinguished.
4. Netting convention between platform commission, 194-O TDS, GST TCS and vendor invoices; who invoices whom.
5. Do discount-only "trade points" and coupon-style sample credits fall outside the PPI framework?
6. Merchant-of-record position (D10) and contract language that keeps {Brand} a facilitator.
7. DPDP: scope of the one-year retention rule; are OTP and session logs within it?

The owner asked for these to be resolved in-house rather than by an external CA (2026-10-13). §5 records the positions taken, the confidence in each, and the rule each one produces for the build. These are the positions {Brand} operates under until a professional says otherwise; the sources are in §6 so a future reviewer can check them quickly.

---

## 5. In-house review: positions taken (2026-10-13)

Confidence scale: **High** = primary text is explicit; **Medium** = primary text plus reasonable interpretation; **Low** = judgement call, built conservatively.

### 5.1 Deferred settlement and auto-release — **High on law, Medium on PA policy**

**Position.** Lawful. The 2025 Directions (Table 1) set the credit-to-merchant timeline "as per the agreement between the PA and the merchant" and only require that the escrow's day-end balance covers all unsettled merchant funds. The text contains no outer limit. The permitted debits (payments to onboarded merchants; refunds to payers) cover both outcomes of a milestone: release to the vendor or refund to the customer.

**What we must do.**
- The PA agreement and the customer terms both state the release rule in plain words: "released on your approval, or automatically N days after the vendor marks the milestone complete unless you raise an issue". N = 7 as the PRD default.
- The PA must support on-hold or deferred transfers to linked accounts (Razorpay Route does). Any ceiling on hold duration is the PA's commercial policy, not law; ask for it in writing during procurement and make the product rule "fund at most one milestone ahead" so holds never exceed a few weeks.
- A dispute freezes the auto-release clock. A cancelled milestone is refunded to source by the PA from escrow, never paid out by {Brand}.
- Interest on escrow balances accrues to the PA under its rules; {Brand} neither earns nor promises interest on held funds.

### 5.2 Payment links for off-platform clients — **Medium-High**

**Position.** Permitted only if the vendor is an onboarded, KYC'd sub-merchant (linked account) of the PA, so the vendor's client pays into the PA's escrow and the PA settles to the vendor. {Brand} must not collect for a vendor who is not onboarded (para 13(f)), and must never receive those funds into its own account. The "payer-payee transparency" criterion PAs now apply is met because the vendor directly serves the client.

**Tax treatment.** Because the platform collects the consideration and facilitates the service, treat these transactions exactly like on-platform jobs: TDS under 194-O on the gross amount, and GST TCS under s.52 (s.52 applies "where the consideration with respect to such supplies is to be collected by the operator"). Do not build a lighter-touch tax path for link payments; the saving is small and the exposure is not.

**Build rule.** Payment links are generated only for vendors with an active linked account; the link's payee is the vendor's linked account; {Brand}'s fee is a transfer to {Brand}'s own linked account at settlement.

### 5.3 Section 9(5) scope for home services — **Medium (interpretation), built conservatively**

**Position.** The notified entry is "services by way of house-keeping, such as plumbing, carpentering etc.", applicable only when the supplier is not liable to register under s.22(1) (turnover up to ₹20 lakh). "Such as" and "etc." make the list illustrative, so domestic repair, maintenance and installation trades (plumbing, carpentry, electrical, painting, tiling, false ceiling, waterproofing, fitting and fixing) are treated as within it when supplied by unregistered individuals. A full works contract with materials by a firm is not "house-keeping", but such a firm is almost always registered, which takes it out of 9(5) on the registration test anyway.

**Rules adopted.**
1. Every vendor is classified at onboarding as **registered** (GSTIN verified) or **unregistered** (self-declaration of turnover below the threshold, PAN mandatory, re-confirmed each financial year).
2. For an **unregistered** vendor, {Brand} is the deemed supplier: the customer's invoice for the service is issued by {Brand} under s.9(5) with 18% GST added on the service value, and {Brand} pays that GST **in cash** (ITC may not be used to discharge a 9(5) liability, per CBDT/CBIC practice confirmed for restaurant services in Circular 167/23/2021; apply the same rule). These supplies are **excluded** from the TCS base.
3. For a **registered** vendor, the vendor invoices the customer with GST; {Brand} collects TCS at 0.5% on the net taxable value and reports it in GSTR-8.
4. **Unregistered vendors may supply labour-only services.** Materials for their jobs come from the store (own invoice, own GST). This keeps the unregistered path inside "house-keeping" and avoids works-contract characterisation. It also matches the PRD flywheel.
5. The storefront shows the customer one total; the breakdown states who the supplier of record is.

**Pricing consequence to surface to the owner.** An unregistered vendor's ₹10,000 job costs the customer ₹11,800 because {Brand} must add GST that a sub-threshold vendor would not charge offline. Registered vendors are already charging it. This is the law working as designed, not a platform fee, and the UI should say so.

### 5.4 Netting convention and who invoices whom — **High**

**Documents per transaction.**

| From | To | Document | Tax |
|---|---|---|---|
| Vendor / seller | Customer | Tax invoice for goods or services | Vendor's GST (registered) or {Brand}'s invoice under 9(5) (unregistered services) |
| {Brand} | Vendor / seller | Tax invoice for commission and platform fees | 18% GST on the fee |
| {Brand} | Customer | Tax invoice for any customer-facing convenience/platform fee | 18% GST |
| PA | {Brand} | Invoice for PA charges | 18% GST, ITC available to {Brand} |
| {Brand} | Vendor / seller | Form 16A for 194-O TDS (quarterly); TCS certificate via GSTR-8 (monthly) | — |

**Gross amount for 194-O** = everything invoiced to the buyer in the transaction, including delivery and convenience charges invoiced by the seller, **excluding** GST shown separately when TDS is deducted at credit (Circular 20/2023). Seller-funded discounts reduce it; {Brand}-funded discounts do not. Returns after deduction are adjusted against the next payout to the same vendor in the same financial year.

**Who deducts what.**
- {Brand} deducts 194-O at 0.1% (5% if no PAN). Individuals and HUFs with PAN are exempt until their gross through {Brand} crosses ₹5 lakh in the financial year; track the running total per vendor per FY and start deducting on the payment that crosses it.
- The vendor does **not** deduct 194-H on the commission it pays {Brand}: s.194-O(3) and Circular 20/2023 state that a transaction covered by 194-O is not subject to TDS under any other provision, and that ECO fees in such transactions are "not subject to further TDS". Vendor terms say so explicitly to stop vendors short-paying commission invoices.

**Payout formula** (per settlement, per vendor):

```
payout = gross_invoiced_to_customer
       - gst_on_vendor_supply (passed through to vendor, who remits it)        [registered vendors only]
       - tds_194O (0.1% × gross excluding GST, subject to the ₹5 lakh rule)
       - tcs_gst (0.5% × net taxable value, excluding 9(5) supplies and returns)
       - commission_invoice (commission + 18% GST)
       - refunds / chargebacks attributable to the vendor
```

Example, registered vendor, ₹1,00,000 service + ₹18,000 GST, 10% commission: TDS ₹100; TCS ₹500; commission invoice ₹11,800; payout ₹1,18,000 − 100 − 500 − 11,800 = **₹1,05,600**, of which ₹18,000 is the vendor's output GST to remit. These lines are the ledger postings the R0-06 chart (D4) must be able to express.

### 5.5 Points, coupons and sample fees vs the PPI framework — **High**

**Position.** A PPI is an instrument that stores value paid in by the holder and is used to pay for goods or services. Platform-funded discounts are not stored value: trade points and loyalty points that can only reduce the price of a future order, are not redeemable for cash, not transferable, not loadable, and expire, are promotions, not payment instruments. They sit outside the PPI Directions.

**Sample fee.** A customer-paid fee "credited against a later order" is customer money held for later spending, which is the definition of stored value. Two clean alternatives: (a) refund the sample fee **to source** via the PA when a qualifying order is placed within 90 days, or (b) price samples at a nominal fee and give a platform-funded coupon of equal value. **Adopt (a)**: it is a refund the PA already supports and needs no new accounting category.

**Build rules.** No table in the ledger may hold a customer-spendable balance. `customer_balances` is a read-only view of open holds and pending refunds. Points live in Growth (R2) as discount entitlements, never as money.

### 5.6 Merchant of record and contract language — **High**

**Position.** Marketplace facilitator (option A). The vendor is the supplier of record and contracts with the customer; {Brand} provides the platform, templates, matching, escrow orchestration and support, and takes a commission.

**Contract template rules (R1 Templates service, `contract` type).**
- Parties: Customer and Vendor. {Brand} is named as "platform and payment facilitator", not as a party to the works.
- Scope, price, milestones and payment schedule are pulled from the accepted quote; the payment clause says funds are held by the authorised payment aggregator and released per the milestone rule in §5.1.
- Warranty and defect liability sit with the vendor. Any "{Brand} guarantee" is a separate, explicitly limited commercial promise (for example re-matching a replacement vendor and covering a stated amount), never an assumption of the works contract.
- Dispute clause: {Brand} may freeze release and mediate; final liability remains between customer and vendor.
- The Consumer Protection (E-Commerce) Rules marketplace duties (seller identity, grievance officer, ranking explanation) are satisfied in the product, which is consistent with facilitator status.

**Why not contractor of record.** It would put 18% GST on the full project value with cash-flow and ITC complexity, 194-C on every vendor, full defect liability on {Brand}, and would be the inventory-style model that forecloses foreign investment. If the business later wants it for premium projects, use a separate entity.

### 5.7 DPDP retention and auth logs — **Medium-High**

**Position.** Rule 8(3) requires every data fiduciary to retain personal data, associated traffic data and processing logs for **at least one year** for the Seventh Schedule purposes (state and legal purposes), then erase unless another law requires longer. OTP challenges, session records and access logs are "traffic data and logs" and are within it. The three-year inactivity erasure rule applies only to e-commerce entities with two crore or more registered users; not relevant at launch but the data model should carry `last_active_at` from day one.

**Retention schedule adopted.**

| Data | Retention | Basis |
|---|---|---|
| OTP challenges, sessions, access and audit logs | 1 year, then erase | DPDP Rule 8(3) |
| Invoices, ledger entries, payout and tax records (contain PII) | 8 years from the end of the financial year | Companies Act 8 years; CGST s.36 (72 months from the annual-return due date); Income-tax reassessment windows |
| Customer account and profile | Until erasure request or account closure, subject to the rows above | DPDP consent and legal-obligation grounds |
| Marketing consent and preferences | Until withdrawn; keep the withdrawal record | DPDP |

**Build rules for R0.** Identity records consent (purpose, notice version, timestamp) on first login; every table with PII has a retention class; the audit log stores diffs with PII masked; logs are redacted at source.

### 5.8 Decisions closed by this review

| Decision | Outcome |
|---|---|
| D5 | As §5.1. Platform never holds funds; holds are settlement instructions; N = 7 days auto-release; one milestone funded ahead |
| D10 | Marketplace facilitator (§5.6) |
| D11 | **Single PA with split settlement for everything at launch.** Bank escrow for large projects is deferred to R2 on cost grounds; the `EscrowBankProvider` interface stays stubbed so it can be added without ledger changes |
| D12 | No stored-value wallet; sample fee refunded to source on a qualifying order; points are discounts (§5.5) |
| D4 (chart) | The account list in the plan plus "output GST under 9(5) payable in cash" and "ITC receivable on PA fees and commission inputs" |
| COD (PRD §5.2) | Dropped from R1 |
| Unregistered vendors | Labour-only services; materials via the store (§5.3) |

### 5.9 Residual risks after this review

- The reading of "house-keeping ... etc." as covering most domestic trades is conservative: it over-pays GST only in the sense of collecting it from the customer and remitting it, so the cash risk is low. The opposite reading (narrow entry, no GST on unregistered vendors) is the one that creates exposure.
- PA commercial policy on hold duration and on access criteria for a pre-revenue marketplace is a procurement fact, not a legal one; get it in writing.
- The draft PPI Directions 2026 are not final; re-read §5.5 against the final text.
- Threshold tracking for the ₹5 lakh 194-O exemption is operationally error-prone; the ledger must compute it, not a spreadsheet.

---

## 6. Sources

Primary
- RBI, Regulation of Payment Aggregators Directions 2025 (Master Direction, 15 Sept 2025): https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12896
- RBI, Guidelines on Regulation of Payment Aggregators and Payment Gateways (17 Mar 2020): https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=11822&Mode=0
- RBI, Master Directions on Prepaid Payment Instruments (2021, as amended): https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12156
- GST Council, Notification 17/2017-Central Tax (Rate) as amended (s.9(5) services): https://gstcouncil.gov.in/sites/default/files/2024-02/17-eco_notification-cgst.pdf
- GST Council, TCS FAQs: https://www.gstcouncil.gov.in/sites/default/files/2024-02/faqs_tcs.pdf
- Consumer Protection (E-Commerce) Rules 2020, G.S.R. 462(E): https://taxguru.in/?p=732390

Secondary (used for interpretation; verify against primary text)
- Cyril Amarchand Mangaldas client alert on the 2025 PA Directions: https://www.cyrilshroff.com/wp-content/uploads/2025/10/Client-Alert-RBI-Introduces-Consolidated-Framework-for-Payment-Aggregators-3.pdf
- Mondaq, RBI Master Directions 2025 compliance challenges: https://www.mondaq.com/india/financial-services/1726232/rbi-master-directions-2025-compliance-and-operational-challenges-for-payment-aggregators
- Khaitan & Co on the draft PPI Directions 2026: https://www.khaitanco.com/sites/default/files/2026-05/ERGO_RBI_PPI_12May2026.pdf
- Mondaq / Lexology on the draft PPI Directions 2026: https://www.mondaq.com/india/financial-services/1788400/holding-all-the-cards-rbi-issues-draft-prepaid-payment-instruments-directions
- Razorpay Route documentation (post-Sept-2025 access criteria): https://razorpay.com/docs/payments/route/
- Castler, milestone escrow: https://castler.com/learning-hub/milestone-escrow-ensuring-secure-and-transparent-payments
- BDO India summary of CBDT Circular 20/2023 (194-O: gross amount, GST, returns, discounts, 194-H interplay): https://www.bdo.in/en-gb/insights/alerts-updates/cbdt-issues-additional-guidelines-on-tds-by-e-commerce-operators-under-section-194-o-of-the-it-act
- TaxGuru on s.9(5) notified services (entry text): https://taxguru.in/goods-and-service-tax/section-9-5-gst-supply-notified-services.html
- TaxAJ on s.52 net value excluding 9(5) supplies: https://www.taxaj.com/learn/gst-on-e-commerce-operators-tcs-under-section-52-step-by-step-guide/
- King Stubb & Kasiva on DPDP Rule 8 retention: https://ksandk.com/data-protection-and-data-privacy/data-retention-deletion-dpdp-act-india/
- TaxGuru on the s.194-O rate cut: https://taxguru.in/income-tax/section-194-o-amendment-lower-tds-rate-e-commerce-payments.html
- ClearTax on s.194-O: https://cleartax.in/s/section-194o
- ClearTax on TCS under GST: https://cleartax.in/s/tcs-under-goods-and-services-tax
- Khaitan & Co on the E-Commerce Rules 2020: https://khaitanco.com/sites/default/files/2020-08/Stricter%20Regulations%20on%20E-Commerce%20%E2%80%93%20The%20Consumer%20Protection%20(E-Commerce)%20Rules,%202020.pdf
- Bar & Bench on the DPDP Rules 2025: https://www.barandbench.com/amp/story/law-firms/view-point/meity-notifies-final-digital-personal-data-protection-rules-2025
- Khaitan & Co on FDI Press Note 2 (2018): https://khaitanco.com/thought-leadership/FDI-in-E-commerce-activities-press-note-no-2
- Mondaq on the Digital Lending Directions 2025: https://admin.mondaq.com/india/contracts-and-commercial-law/1630692/rewriting-the-rules-of-digital-lending-rbi-digital-lending-directions-2025
