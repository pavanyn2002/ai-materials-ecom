# Market pain points in Indian construction and renovation, mapped to the platform

| | |
|---|---|
| **Status** | Review v1.0, 2026-11-25. Documentation only: no code, no migration |
| **Plan task** | TR-01 |
| **Inputs** | The design notes in `docs/design/`, `PRODUCT_REQUIREMENTS.md` §3, the product plan §4 (Phases FD, FX and FN); web research, 2026-11 |

---

## In this product

This review was written for the whole platform, before it was offered as two products, and is
kept as market research. This copy keeps only the pain points the Materials product serves:
building-material dealers and suppliers (§4), and the material side of what homeowners,
contractors and designers face when they buy (H4, H6, H7, H12, C2, C3, C4, A8). The rest of the
original review (building work, escrow, delays, labour, designers' fees, permits) concerned the
platform's other product, Projects, which is not part of this product, and was removed. §5 (labour)
is gone; the other section numbers and the pain points' names are unchanged, so other notes'
references still hold.

## 1. Purpose and how to read this

For each pain point this review says three things:

- what the platform does about it today, citing the design note;
- whether that **covers** it, covers it in **part**, or does **not** cover it;
- for the gaps, what would address them.

§7 lists the gaps from the original shortlist that concern this product. §8 lists the problems that
software cannot solve.

**Rules for judging coverage:**

- **Work in progress counts as covered once built.** This includes:
  - supplier price levels (TD-28);
  - whole-BOQ supplier ranking (TD-29);
  - buyer-chosen transport (TD-30);
  - the SaaS or company deployment switch (TV-01);
  - supplier credit's screens (TD-17).
- **A module built as an API without screens is at most partly covered.** No customer can use it yet. Each design note lists its screens as "left".
- **Live provider activation is an owner and operations matter (§8), not a gap in coverage.** This covers the GST suvidha provider (GSP), the payment gateway's production setup and partner lenders.

**Severity and how common:**

| Rating | Meaning |
|---|---|
| **High** severity | It loses people money, safety or the project |
| **Medium** severity | Costly friction |
| **Low** severity | An annoyance |
| **Widespread** | Measured across the market |
| **Common** | Repeatedly reported, but not measured |
| **Regional / occasional** | Tied to a city, a season or particular cases |

**Sources:**

- Each claim links its source with the publisher and the year.
- Figures were collected by web search in November 2026.
- Items marked *(snippet)* come from a search result's text, not from a page that was read in full. Check them before quoting them outside this review.
- Consumer-complaint posts are anecdotes, not data. Court orders and parliamentary answers are records.
- Where no quantified Indian source was found, the entry says so.

---

## 2. Homeowners building or renovating in Indian cities

### H4. Cost overruns and opaque pricing

- **Who it hurts:** Everyone; self-builders most.
- **Severity: High. How common: Widespread.**
  - 71–74% of Indian renovators went over budget ([Houzz, 2018](https://www.houzz.com/magazine/2018-global-houzz-and-home-renovation-trends-stsetivw-vs~113670864); old, the latest India figure found).
  - Residential construction cost rose about 40% from 2019 to 2024 ([Storyboard18, 2025](https://www.storyboard18.com/how-it-works/construction-costs-surge-40-in-five-years-affordable-housing-takes-the-hardest-hit-79131.htm)).
  - Colliers puts construction cost up to 11% higher year on year, driven by a 25% rise in labour cost ([Tribune, 2024](https://www.tribuneindia.com/news/business/construction-cost-up-11-developers-reassess-budgets)).
- **What the platform does:**
  - Quantity calculators on the store (`storefront.md` SF4).
  - Gap: the homeowner has no budget across several material orders. Budgets exist for businesses only (TD-14).
- **Status: Partly.**
- **To close it:** Give homeowners a simple budget that sums their orders.

### H6. Fake or substandard materials

- **Who it hurts:** Self-builders buying through a contractor; structural safety.
- **Severity: High. How common: Occasional, but recurring.** Recent seizures:
  - 437 bags of fake branded cement ([Global Cement, 2024](https://globalcement.com/news/17855-counterfeit-cement-raid-in-jahangirabad));
  - 36,570 conduit pipes with false ISI marks, and fake ISI-marked wires (BIS enforcement, 2025–26, *snippet*; [BIS](https://bis.gov.in/other/enforcement.htm));
  - about 25 t of suspected fake TMT bars ([UNI, 2026](https://www.uniindia.com/east-india/crime-wb-fake-tmt-bar/195071)).
  - 35% of urban consumers met a fake product in the past year, all categories ([Deccan Herald, 2026](https://www.deccanherald.com/business/35-of-indians-encountered-fake-products-in-the-last-one-year-alone-survey-3933567)).
- **What the platform does:**
  - A product in a category under a BIS quality-control order (QCO) cannot be published without a valid licence (`catalogue.md` I4), and its page shows the standard and licence (`storefront.md` SF3).
  - A brand authorises distributors and dealers by state, and restricted lines sell only through them (`supply-chain.md` S1, S5).
  - Business buyers can require sample or specification approval before the bulk order, and hold goods for inspection, with `certificate_checked` recorded (`goods-receiving.md` R7, R9).
  - Gaps:
    - The "authorised" badge is not yet shown in search (`supply-chain.md` §9 Q7).
    - Certificates are not stored as PDFs (`goods-receiving.md` §10).
- **Status: Partly.** Built later: [material-proof.md](material-proof.md).
- **To close it:**
  - Show the authorised-seller badge.
  - Have suppliers attach test certificates and batch numbers at dispatch: mill test certificates for TMT, the batch and week for cement.

### H7. Warranty and after-sales promises not honoured

- **Who it hurts:** Owners of fittings and modular furniture.
- **Severity: High. How common: Common** in commission orders. A promised 10-year warranty was denied, and legal notices went unanswered ([Tribune, 2023](https://www.tribuneindia.com/news/chandigarh/modular-kitchen-not-up-to-mark-firm-told-to-cough-up-rs-50-000-556272); [LiveLaw, 2026](https://www.livelaw.in/consumer-cases/hyderabad-consumer-commission-holds-interior-company-liable-for-mismatch-between-promised-designs-and-executed-work-556246)).
- **What the platform does:**
  - A warranty wallet for the goods bought (`warranties.md`), and returns (`returns.md`).
  - Claims with respond-by and resolve-by deadlines; a missed deadline escalates to Support (W4).
  - A grievance officer and SLAs (`support.md`).
- **Status: Partly** in the original review. Its gap (no money lever once a project's handover
  retention is released) concerns building work, which is not part of this product.

### H12. Financing friction

- **Who it hurts:** Self-builders and renovators.
- **Severity: Medium. How common: Common** (qualitative only):
  - Tranche-by-tranche inspections and khata conditions on construction loans.
  - Renovation funded by personal loans at about 10–24% (lender pages, *snippet*).
- **What the platform does:**
  - EMI, no-cost EMI and bank offers at checkout.
  - Trade credit for business buyers (`trade-credit.md`).
  - Consent and the key fact statement handled under RBI's digital lending rules (`lender-financing.md`).
- **Status: Covered.** Partner lenders are §8.

---

## 3. Small and mid contractors and interior firms

### C2. Working capital and credit

- **Who it hurts:** Small contractors buying materials.
- **Severity: High. How common: Widespread.** The MSME credit gap is about ₹30 lakh crore, about 24% of demand ([SIDBI, 2025](https://www.sidbi.in/blog/the-msme-credit-gap-in-india-what-does-the-data-say)).
- **What the platform does:**
  - Lender-funded trade credit (`trade-credit.md`).
  - Supplier-funded credit (`supplier-credit.md`, TD-17).
  - Partial payments, so a deposit commits the order (`partial-payments.md`).
  - Gap: the financing screens are left.
- **Status: Partly.** The working-capital line on a contractor's record is a link to Projects and is
  not part of this product.

### C3. GST compliance on works contracts

- **Who it hurts:** Civil and fit-out contractors.
- **Severity: Medium–High. How common: Widespread.**
  - The works-contract rate went from 12% to 18% (2022).
  - Input tax credit is blocked for immovable property (CGST s.17(5)(c), (d)).
  - Government clients deduct 2% TDS under GST s.51.
  - E-invoicing applies from ₹5 crore turnover ([GST Council](https://gstcouncil.gov.in/sites/default/files/2024-04/workscontractservices_pra.pdf); [EY, 2023](https://www.ey.com/en_in/alerts-hub/2023/05/cbic-lowers-turnover-threshold-for-e-invoicing-to-inr5-crores-with-effect-from-1-august-2023)).
- **What the platform does:**
  - E-invoicing as a setting (TC-08), with the GSP adapter to be configured (TF-21).
  - E-way bills for sellers' own deliveries, and GSTIN lookup (`gst-services.md`).
  - TDS and TCS shown on each settlement preview (TP-06).
  - Gap: no help with the contractor's own purchase-side reconciliation. Nothing tells it whether a supplier's invoice shows in its GSTR-2B (the statement of credit available to it) or whether a credit is blocked.
- **Status: Partly.** Built later: [gstr2b-reconciliation.md](gstr2b-reconciliation.md).
- **To close it:**
  - A purchase register of platform invoices with each one's GSTR-2B status, through the GSP, flagging blocked credit by use (a site's immovable work).
  - An export for the contractor's accountant.

### C4. Material prices swing while the contract is fixed

- **Who it hurts:** Contractors on fixed-price jobs, buying materials.
- **Severity: High. How common: Common.**
  - Kolkata TMT fell from about ₹57,000 to ₹46,000 a tonne in three months of 2025 ([JPC trend report, 2025](https://jpcindiansteel.nic.in/writereaddata/files/Trend%20Report%20September%202025.pdf)).
  - The GST cut on cement moved prices about ₹30–35 a bag ([Business Standard, 2025](https://www.business-standard.com/amp/industry/news/gst-rate-cut-to-lower-cement-prices-by-30-to-35-per-bag-reports-ind-ra-125091001256_1.html)).
- **What the platform does:**
  - Rates agreed with suppliers in versions, with call-offs at those rates (`rate-agreements.md`).
  - Supplier price levels (TD-28) and whole-BOQ ranking by landed cost (TD-29).
  - Budgets with commitments (TD-14).
  - Gap: no price history or alert for a material.
- **Status: Partly.**
- **To close it:** A price history and "notify me" on products and BOQ rows. Built later:
  [price-watch.md](price-watch.md). A price-variation term in a customer's contract is a link to
  Projects and is not part of this product.

---

## 4. Building-material dealers and suppliers

### D1. Credit to contractors, long receivables, bad debts

- **Who it hurts:** Cement, steel and hardware dealers.
- **Severity: High. How common: Widespread.**
  - 95% of cement dealers surveyed give credit; the cycle was projected to stretch from 4 to 8 weeks ([CRISIL, 2020](https://crisil.com/en/home/our-analysis/reports/2020/05/cracks-loom-for-cement-dealers.html); COVID-era).
  - Credit sales are about half of Indian B2B turnover, with high write-offs ([Atradius, 2022](https://atradius.us/reports/payment-practices-barometer-india-bad-debt-levels-remain-high.html)).
- **What the platform does:**
  - Marketplace orders are paid before acceptance, and the platform pays out on a schedule (PRD §3.4).
  - Supplier-funded credit accounts with a limit, terms, exposure counted at placement, and reminders (`supplier-credit.md`, TD-17).
  - Statements (`supplier-statements.md`, TD-18).
  - Invoice discounting on delivered orders (`lender-financing.md`).
  - Gaps:
    - Credit insurance and a buyer's "I have paid" claim are left (`supplier-credit.md` §9).
    - The invoice-discounting screen is left (`lender-financing.md` §9).
- **Status: Covered** once TD-17's screens are built. Invoice discounting is partly covered until its Seller Hub screen exists.

### D2. GST e-invoicing, e-way bills, credit mismatches and fake invoices

- **Who it hurts:** Steel and hardware traders.
- **Severity: High. How common: Widespread.**
  - From April 2025, businesses of ₹10 crore or more must report e-invoices within 30 days ([Business Today, 2024](https://businesstoday.in/personal-finance/tax/story/gst-rule-change-from-april-2025-taxpayers-need-to-upload-e-invoices-within-30-days-of-issuance-453138-2024-11-09)).
  - DGGI traced ₹1,124.66 crore of fake input tax credit from 539 fictitious firms into iron and steel ([Outlook](https://www.outlookindia.com/business/gst-officers-bust-fake-itc-racket-in-iron-steel-sector), year unconfirmed).
- **What the platform does:**
  - The point-of-sale (POS) system bills with GST (`seller-pos.md`).
  - E-way bills are generated from the order (`gst-services.md`).
  - A GSTIN that is cancelled or suspended cannot be used.
  - E-invoicing is a setting (TC-08), with the GSP pending (TF-21).
  - Tally sync (`seller-api.md`).
  - Gap: no GSTR-2B reconciliation.
- **Status: Partly.** See C3; the same purchase register serves dealers buying upstream (`supply-chain.md`).

### D3. Price volatility and inventory losses

- **Who it hurts:** Steel and tile stockists.
- **Severity: Medium–High. How common: Common.** Rebar hit a two-year low in July 2024 ([S&P Global, 2025](https://www.spglobal.com/commodity-insights/en/news-research/latest-news/metals/011725-indias-secondary-steel-units-reeling-under-weak-demand-high-raw-material-costs)), and mills discounted to clear stock ([BigMint, 2024](https://bigmint.co/insights/detail/india-steel-index-hurtles-back-to-10-week-low-liquidity-squeeze-stifles-prices-604322)).
- **What the platform does:**
  - Explainable restock suggestions (`restock-suggestions.md`).
  - Demand insights (`seller-analytics.md`).
  - Branch transfers (`branch-transfers.md`).
  - Price levels to move volume (TD-28).
  - Gap: no market price feed.
- **Status: Partly.** The price history of C4 also serves dealers.

### D4. Fake branded goods, and liability under BIS quality-control orders

- **Who it hurts:** Plywood, electrical and tile dealers, and their buyers.
- **Severity: High. How common: Common.**
  - The plywood QCO has applied since February 2025; about 1,350 fake ISI-marked sheets were seized in Ludhiana ([Ply Reporter, 2025](https://www.plyreporter.com/article/154172/current-issue)).
  - Penalty up to 2 years and at least ₹2 lakh ([Business Standard, 2025](https://business-standard.com/industry/news/industry-accepts-quality-norms-on-plywood-mdf-after-initial-resistance-125010400477_1.html)).
  - Fake branded wires ([Gujarat Samachar, 2026](https://english.gujaratsamachar.com/news/gujarat/ahmedabad-sog-busts-counterfeit-electrical-goods-racket-seizes-fake-products-worth-16-5-elakh-96749876835.html)).
- **What the platform does:** The BIS licence check at publication, Legal Metrology declarations, and brand authorisation of distributors and dealers (H6).
- **Status: Covered** for listings. The badge and certificate gaps are H6.

### D5. Low digitisation

- **Who it hurts:** Small dealers.
- **Severity: Medium–High. How common: Widespread.**
  - 48% of small retailers bill by hand ([Enterprise Times, 2024](https://www.enterprisetimes.co.uk/2024/02/28/digital-transformation-of-indias-retail-is-accelerating-adoption-of-pos-software/), vendor survey).
  - 29% of MSMEs use accounting software ([IndiaRetailing, 2024](https://www.indiaretailing.com/2024/06/29/68-msme-retail-owners-witness-growth-in-business-post-adoption-of-digital-tech-report)).
- **What the platform does:**
  - A free POS with GST billing that works offline (`seller-pos.md`).
  - Bulk upload and AI extraction from brochures (`listing-extraction.md`).
  - A seller API and Tally sync (`seller-api.md`).
  - Stock freshness (TD-08).
- **Status: Covered.**

### D6. Delivery cost and breakage

- **Who it hurts:** Tile, sanitaryware and cement dealers.
- **Severity: Medium. How common: Widespread.**
  - Logistics costs about 8% of GDP ([NCAER, 2025](https://ncaer.org/wp-content/uploads/2025/09/NCAER_Logistic_Study_Report_Sept2025.pdf)).
  - 2–3% tile breakage per order is treated as normal (a retailer's guide, unverified).
- **What the platform does:**
  - Site-aware freight and dispatch (`supplier-fulfilment.md`).
  - Shared transport (`shared-transport.md`) and buyer-chosen transport (TD-30).
  - Vehicle suitability and proof of handover (`handover.md`).
  - Partial dispatch and receipts measured line by line (`goods-receiving.md`).
  - Returns with pickup and credit notes (`returns.md`).
- **Status: Covered.**

### D7. Manufacturers selling direct, and B2B platforms

- **Who it hurts:** Small dealers and distributors in the middle of the chain.
- **Severity: Medium–High. How common: Widespread.**
  - Direct sales were 35–40% of cement volume in FY24.
  - Three of the top five makers had fewer dealers ([Business Standard, 2024](https://business-standard.com/industry/news/cement-dealer-network-expansion-slows-down-as-non-trade-demand-rises-124091900940_1.html)).
- **What the platform does:**
  - Gives the dealer a storefront and a site-delivery reach.
  - B2B price lists and brand authorisation (`supply-chain.md`).
  - Rate agreements with contractors (`rate-agreements.md`).
- **Status: Partly.** The structural shift is §8.

---

## 6. Architects and designers

### A8. Sourcing and presenting to clients

- **Who it hurts:** Interior designers.
- **Severity: Medium. How common: Common** (PRD §3.2).
- **What the platform does:**
  - Client boards with trade and client prices (`client-boards.md`).
  - Board to BOQ to cart (`boq.md`).
  - Samples (`samples.md`) and trade accounts (`trade-accounts.md`).
- **Status: Covered.**

### Market fit across all groups

| Need | Platform | Status |
|---|---|---|
| Hindi and Kannada | Website, store and their messages (`i18n.md`) | Covered |
| WhatsApp | Registered templates, inbox, enquiry and onboarding flows (`messaging.md`, `whatsapp-onboarding.md`) | Covered |
| Messaging consent | Opt-in per channel and category (`messaging-consent.md`, TC-05) | Covered |
| GST invoicing | All invoice kinds, e-invoicing setting, e-way bills (`invoices-and-tax.md`, `gst-services.md`) | Covered. Purchase-side reconciliation is partly (C3) |
| DPDP data rights | Self-service export, erasure, consents and grievance officer (`data-rights.md`) | Covered |
| Voice for low-literacy users | Confirmed voice drafts, off until each language is evaluated (`voice-support.md` V1) | Partly |

---

## 7. Ranked shortlist: gaps worth building next

The original shortlist ranked ten gaps by customer impact against effort. Two concern this product;
their ranks are kept. Sizes use the plan's scale: S is under one agent-day, M is 1–2 days.

| Rank | Gap | Closes | Effort | Why this rank |
|---|---|---|---|---|
| 7 | **Proof of material authenticity.** The authorised-seller badge in search; test certificates and batch numbers attached at dispatch and checked at receipt | H6, D4 | S–M | Fakes are high severity and regularly in the news. Most of the checks exist; making them visible to buyers is small work with a strong trust message. Built later: [material-proof.md](material-proof.md) |
| 8 | **Price watch.** A price history and alerts on products and BOQ rows | C4, D3, H4 | M | Lets buyers see steel and cement swings. The price history uses the platform's own order data. Built later: [price-watch.md](price-watch.md) |

**Considered and not in the top ten:** GSTR-2B purchase reconciliation (C3, D2). Valuable, but it
needed the GSP contract first. Built later: [gstr2b-reconciliation.md](gstr2b-reconciliation.md).

---

## 8. Business and operations problems, not software

| Problem | Why software cannot fix it | Who owns it |
|---|---|---|
| The GSP, the payment gateway in production, and partner lenders | Without them, financing (H12, C2) and e-invoicing (C3) stay on mocks | The owner: provider contracts |
| Manufacturers selling direct and B2B platforms squeezing dealers (D7) | Market structure | Business strategy: which dealers to recruit, and what to offer them |
| Counterfeit enforcement (H6, D4) | Raids and prosecution | BIS and the brands; the platform's part is the checks in rank 7 |
| Supply-side trust | Verification and moderation are only as good as the people doing them | Operations: verification and review-moderation staffing, and city launch quality |
| Legal reviews still open | The price-variation term in a customer's contract (C4), a link to Projects | The owner's lawyer and CA, before the term is switched on |

---

## 9. Evidence gaps

The research did not find a sector breakdown of the National Consumer Helpline's complaints.

The India data from Houzz is from 2018–19. A short survey of the platform's own pilot users, covering homeowners, contractors and dealers in the launch city, would replace the weakest figures with first-hand ones.
