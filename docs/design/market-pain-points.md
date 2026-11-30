# Market pain points in Indian construction and renovation, mapped to the platform

| | |
|---|---|
| **Status** | Review v1.0, 2026-11-25. Documentation only: no code, no migration |
| **Plan task** | TR-01 |
| **Inputs** | The design notes in `docs/design/`, `PRODUCT_REQUIREMENTS.md` §3, the product plan §4 (Phases FD, FX and FN); web research, 2026-11 |

---

## In this product

This review was written for the whole platform, before it was offered as two products. It is kept
as market research. The parts this product, Materials, serves are:

- §4, building-material dealers and suppliers (D1 to D7);
- the materials side of the homeowners' and contractors' pain points: H4 (pricing), H6 (fake or
  substandard materials), H7 (goods warranties and returns), H12 (EMI and trade credit), C2 (trade
  credit), C3 (purchase-side GST reconciliation) and C4 (price swings);
- in the shortlist (§7), rank 7 (proof of material authenticity) and the price watch of rank 8.

The rest (building work, escrow, delays, labour, designers, permits) is served by the platform's
other product, Projects, which is not part of this code. Design notes named here in backticks that
are not in `docs/design/` belong to Projects. [editions.md](editions.md) describes the split.

## 1. Purpose and how to read this

This review lists the documented pain points of five groups in Indian construction and renovation:

- homeowners;
- small and mid contractors and interior firms;
- building-material dealers and suppliers;
- construction labour and labour contractors;
- architects and designers.

For each pain point it says three things:

- what the platform does about it today, citing the design note;
- whether that **covers** it, covers it in **part**, or does **not** cover it;
- for the gaps, what would address them.

§7 ranks at most ten gaps worth building next. §8 lists the problems that software cannot solve.

**Rules for judging coverage:**

- **Work in progress counts as covered once built.** This includes:
  - supplier price levels (TD-28);
  - whole-BOQ supplier ranking (TD-29);
  - buyer-chosen transport (TD-30);
  - the SaaS or company deployment switch (TV-01);
  - vendor-led project workspaces (TV-02) and per-project billing (TV-03);
  - the public vendor directory (TV-04);
  - supplier credit's screens (TD-17).
- **A module built as an API without screens is at most partly covered.** No customer can use it yet. This applies to the post-v1 domain modules TX-01 to TX-06: design, permits, schedule, labour hiring, financing and equipment rental. Each design note lists its screens as "left".
- **Live provider activation is an owner and operations matter (§8), not a gap in coverage.** This covers the escrow bank, the e-sign provider, the GST suvidha provider (GSP), the payment gateway's production setup and partner lenders.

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

### H1. Advance paid, then work never starts, stalls or is abandoned

- **Who it hurts:** Flat owners fitting out a home, self-builders, and people who book interiors through ads or apps.
- **Severity: High. How common: Common.** Consumer commissions keep ordering refunds of advances that firms called "forfeited under company policy":
  - [Constrofacilitator, 2025](https://constrofacilitator.com/consumer-court-orders-bonito-designs-to-refund-rs-2-2-lakh-for-failing-to-deliver-service/): ₹2.19 lakh of a ₹7.3 lakh job, refunded with 8% interest.
  - [LiveLaw, 2026](https://www.livelaw.in/consumer-cases/failure-to-complete-contractual-renovation-work-delhi-consumer-commission-directs-sy-interiors-to-refund-2-lakh-523007): paid in full, work left incomplete, the legal notice ignored.
  - Police in Hyderabad booked one contractor for more than ₹47 lakh in advances taken from about 15 families ([Hyderabad Mail, 2026](https://hyderabadmail.com/hyderabad-interior-scam-15-families-cheated/)).
  - Mumbai owners report advances "running into crores" ([PropNewsTime, 2026](https://propnewstime.com/latestnewsstories/MzIxMDI=/mumbai-luxury-homeowners-say-they-paid-crores-for-interiors-but-projects-were-left-unfinished)).
- **What the platform does:**
  - Nothing is funded before both parties sign the contract (`milestones.md` M1).
  - Milestones are funded one at a time into a hold and released only when the customer approves (M2, M3).
  - Cancelling refunds every funded, unreleased milestone (M6).
  - Contracts of ₹10 lakh or more fund a bank escrow sub-account instead (`bank-escrow.md` EB1).
- **Status: Covered.**
  - Vendor-led workspaces make escrow "optional per project" (TV-02). A client the vendor brings then gets the workspace without the protection. Show plainly whether a project is escrow-protected.
  - In company mode, recommend escrow as the default.

### H2. Delays and moving deadlines

- **Who it hurts:** Families paying rent and loan EMIs at the same time.
- **Severity: High. How common: Common.**
  - One firm finished 384 days late against an 80-day promise ([Siasat, 2026](https://www.siasat.com/interior-firm-to-pay-rs-4-25l-over-hyderabad-flat-design-mismatch-3566923/)).
  - Another delivered 8 months late ([LiveLaw, 2026](https://www.livelaw.in/consumer-cases/hyderabad-consumer-commission-holds-interior-company-liable-for-mismatch-between-promised-designs-and-executed-work-556246)).
  - An Indian survey of clients, contractors and consultants found an average cost overrun of 19.76% across 100 firms. Its top causes of delay included owner-driven scope changes and slow payment for extra work ([Emerald JFMPC](https://emerald.com/insight/content/doi/10.1108/JFMPC-04-2018-0020/full/html)).
- **What the platform does:**
  - The project home shows the milestones' schedule, progress against plan and daily updates (`project-home.md`).
  - The contractor-side schedule exists as an API: baseline, forecast finish, critical path and slip (`project-schedule.md` §1).
  - Gaps:
    - The customer does not see the forecast finish or the slip (`project-schedule.md` §11 items 1, 2).
    - Nothing notifies anyone of a late task (§11 item 6).
    - The contract carries no completion date with consequences. No design note has a delay-compensation or liquidated-damages term.
- **Status: Partly.**
- **To close it:**
  - Put the forecast finish and the slip on the project home.
  - Alert the customer and Ops when the slip passes a threshold.
  - Add an optional contract term: an agreed completion date and a per-week delay credit against the handover retention. Hold-ups the customer causes (site access, late approvals, logged on the schedule) are excluded.

### H3. Finished work does not match what was agreed

- **Who it hurts:** Interior customers.
- **Severity: High. How common: Common** in consumer commission orders:
  - Executed colours and fittings differed from the approved renders; the firm called the renders "illustrative" ([LiveLaw, 2026](https://www.livelaw.in/consumer-cases/hyderabad-consumer-commission-holds-interior-company-liable-for-mismatch-between-promised-designs-and-executed-work-556246)).
  - A modular kitchen arrived not matching its quote, confirmed by a court-appointed inspector ([Tribune, 2023](https://www.tribuneindia.com/news/chandigarh/modular-kitchen-not-up-to-mark-firm-told-to-cough-up-rs-50-000-556272)).
- **What the platform does:**
  - The signed contract prints every accepted line, spec and note (TP-03), with the quote's attachments (drawings, BOQs, images) in its annexure (TP-11).
  - The quote comparison shows materials' specs line by line (`quote-comparison.md`).
  - Each milestone is checked against its frozen Exhibit A checklist. Snags block release and hold the retention (`qc-snags-handover.md` Q1, S2, S3).
- **Status: Covered** for contractor work. For design-led work, see A6.

### H4. Cost overruns and opaque pricing

- **Who it hurts:** Everyone; self-builders most.
- **Severity: High. How common: Widespread.**
  - 71–74% of Indian renovators went over budget ([Houzz, 2018](https://www.houzz.com/magazine/2018-global-houzz-and-home-renovation-trends-stsetivw-vs~113670864); old, the latest India figure found).
  - Residential construction cost rose about 40% from 2019 to 2024 ([Storyboard18, 2025](https://www.storyboard18.com/how-it-works/construction-costs-surge-40-in-five-years-affordable-housing-takes-the-hardest-hit-79131.htm)).
  - Colliers puts construction cost up to 11% higher year on year, driven by a 25% rise in labour cost ([Tribune, 2024](https://www.tribuneindia.com/news/business/construction-cost-up-11-developers-reassess-budgets)).
- **What the platform does:**
  - Cost estimators and quantity calculators (PRD §3.1; `storefront.md` SF4).
  - Standard quotes compared room by room (`quote-comparison.md`).
  - Every change is a new contract version both sides sign (`milestones.md` M7).
  - The money on the home always adds up to the contract (`project-home.md` H2).
  - Gaps:
    - The market rate band is shown to vendors only (`market-rates.md` Q8: "not shown" to customers).
    - The homeowner has no budget across several contracts and material orders. Budgets exist for businesses only (TD-14).
    - Contracts carry no price-variation rule (C4).
- **Status: Partly.**
- **To close it:**
  - Show customers the market band beside each quoted line (the band is already safe to publish: `market-rates.md` keeps aggregates only).
  - Give homeowners a simple project budget that sums their contracts, changes and orders.

### H5. Poor quality and rework

- **Who it hurts:** New-flat owners and renovators; leaks and cracks surface months later.
- **Severity: High. How common: Common.**
  - Substandard materials and no supervision ([LiveLaw, 2026](https://www.livelaw.in/consumer-cases/failure-to-complete-contractual-renovation-work-delhi-consumer-commission-directs-sy-interiors-to-refund-2-lakh-523007)).
  - A developer survey reports 84% of homebuyers with serious issues, quality among them ([Housing.com](https://housing.com/news/survey-reveals-why-indian-realty-buyers-are-a-dissatisfied-lot), *snippet*).
  - The "70% of homes have waterproofing problems" claim traces only to a paint maker's blog; not used.
- **What the platform does:**
  - QC checks in field mode against Exhibit A (`field-mode.md`).
  - Snags with the vendor's fix photos and the customer's verification.
  - A handover retention of at least 10%, released only when every snag is closed (`milestones.md` M5; `qc-snags-handover.md` S1–S4).
  - Engineering records signed by a named engineer (`project-schedule.md` §1 item 5). These are not yet visible to the customer.
- **Status: Covered.**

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
    - A homeowner cannot see which brand and batch went into the work.
- **Status: Partly.**
- **To close it:**
  - Show the authorised-seller badge.
  - Have suppliers attach test certificates and batch numbers at dispatch: mill test certificates for TMT, the batch and week for cement.
  - Show a "materials used" list on the project home, linked to the orders delivered to that site.

### H7. Warranty and after-sales promises not honoured

- **Who it hurts:** Owners of modular kitchens and full interiors.
- **Severity: High. How common: Common** in commission orders. A promised 10-year warranty was denied, and legal notices went unanswered ([Tribune, 2023](https://www.tribuneindia.com/news/chandigarh/modular-kitchen-not-up-to-mark-firm-told-to-cough-up-rs-50-000-556272); [LiveLaw, 2026](https://www.livelaw.in/consumer-cases/hyderabad-consumer-commission-holds-interior-company-liable-for-mismatch-between-promised-designs-and-executed-work-556246)).
- **What the platform does:**
  - A warranty wallet for every product and service warranty (`warranties.md`).
  - Claims with respond-by and resolve-by deadlines; a missed deadline escalates to Support (W4).
  - AMC plans (`amc-plans.md`).
  - A grievance officer and SLAs (`support.md`).
  - Gap: after the handover retention is released, the platform has no money lever. A claim is the vendor's liability alone (`warranties.md` §1).
- **Status: Partly.**
- **To close it:**
  - An optional defect-liability holdback: for example, 2–5% held for 6–12 months after handover, released automatically unless a warranty claim is open.
  - Missed warranty SLAs counted on the vendor's scorecard.

### H8. No view of site progress; communication breaks down

- **Who it hurts:** Owners living away from the site, NRIs and working professionals.
- **Severity: Medium–High. How common: Common** (described, not measured: [PropNewsTime, 2026](https://propnewstime.com/latestnewsstories/MzIxMDI=/mumbai-luxury-homeowners-say-they-paid-crores-for-interiors-but-projects-were-left-unfinished)).
- **What the platform does:**
  - The project home's single next action, timeline and site photos (`project-home.md`).
  - Daily updates from the vendor, sent once even offline (H1), and a daily WhatsApp digest (H4).
  - One project thread (H5).
  - Video meetings (`video-meetings.md`).
  - Crew days and headcount shown to the customer (`crew-attendance.md`).
  - Hindi and Kannada (`i18n.md`).
- **Status: Covered.**

### H9. Approvals, permits and bribes

- **Who it hurts:** Self-builders.
- **Severity: High. How common: Widespread.** LocalCircles surveys:
  - 57% of businesses paid bribes to municipal officials ([NewsMeter, 2024](https://newsmeter.in/top-stories/international-anti-corruption-day-survey-reveals-83-bribes-were-paid-in-cash-in-india-740305));
  - 68% of recent property buyers paid bribes ([NewsMeter, 2025](https://newsmeter.in/data-stories/2-in-3-homebuyers-admit-paying-in-cash-bribes-still-rampant-in-real-estate-deals-localcircles-survey-757899)).
  - India took 106 days and 15 procedures for a construction permit ([World Bank Doing Business, 2019](https://www.worldbank.org/en/news/press-release/2019/10/24/doing-business-india-top-10-improver-business-climate-ranking)).
- **What the platform does:**
  - A permit checklist per city and project type: plan sanction, commencement, occupancy, utilities (`permits.md` §1).
  - Each permit's documents, status, deadlines, filer, fees and reminders, readable by the customer.
  - It does not file with authorities.
  - Gaps: no screens, no shipped city templates (`permits.md` §10 items 1, 7), and permits do not gate the schedule (item 5).
- **Status: Partly.** The software can give transparency. Bribery itself is §8.
- **To close it:**
  - Build the Pro and customer screens.
  - Ship templates for the launch cities.
  - Add a published "official fee" line per permit, so a customer can see what an official charge should be.

### H10. No occupancy certificate, so no power or water connection

- **Who it hurts:** New independent houses, notably in Bengaluru.
- **Severity: High where it applies. How common: Regional.** A December 2024 Supreme Court order barred connections without an occupancy certificate. Karnataka exempted plots up to 1,200 sq ft, and about 33,000 applications were pending ([Deccan Herald, 2025](https://www.deccanherald.com/india/karnataka/bengaluru/33k-property-owners-in-bengaluru-to-get-power-water-connections-3729458), *snippet*).
- **What the platform does:** The permit checklist covers the occupancy certificate and the utility connections (`permits.md`).
- **Status: Partly**, as H9: screens and city templates.

### H11. Property records: khata, sanctioned plan, tax receipts

- **Who it hurts:** Owners selling, borrowing or building.
- **Severity: Medium. How common: Regional.** Bengaluru e-khata errors and backlogs; CREDAI linked them to a 60% fall in registrations ([Outlook Money](https://www.outlookmoney.com/invest/e-khata-bottlenecks-continue-in-bengaluru-as-paperwork-and-delays-persist), *snippet*).
- **What the platform does:**
  - The customer's documents cabinet (TF-UI-12).
  - Each permit's required papers, which the customer adds (`permits.md`).
- **Status: Partly.** Keeping the papers is covered. The registry backlog is a government problem (§8).

### H12. Financing friction

- **Who it hurts:** Self-builders and renovators.
- **Severity: Medium. How common: Common** (qualitative only):
  - Tranche-by-tranche inspections and khata conditions on construction loans.
  - Renovation funded by personal loans at about 10–24% (lender pages, *snippet*).
- **What the platform does:**
  - EMI, no-cost EMI and bank offers at checkout.
  - Project loans whose disbursals pay a milestone's hold directly (`financing.md` §1; `lender-financing.md`).
  - Consent and the key fact statement handled under RBI's digital lending rules.
- **Status: Covered.** Partner lenders are §8.

### H13. Confusion over GST on works contracts and labour

- **Who it hurts:** Self-builders and interior clients.
- **Severity: Medium. How common: Common.**
  - Sources disagree on whether labour-only work on a single home is exempt or taxed at 18%. A 2026 advance ruling held it exempt ([Taxscan, 2026](https://www.taxscan.in/top-stories/pure-labour-services-for-construction-of-single-residential-unit-exempt-from-gst-aar-1444994)).
  - Firms refuse to bill with the customer's GST details.
- **What the platform does:**
  - GST invoices issued on the vendor's behalf (Rule 46), or by the platform as deemed supplier for unregistered vendors (`invoices-and-tax.md` §1).
  - GST shown per line and per room in quotes (`quote-comparison.md`).
- **Status: Covered.** A plain-language note on the quote explaining which rate applies, and why, would help (content, not code).

### H14. Consumer court is the only recourse

- **Who it hurts:** Everyone in H1 to H7.
- **Severity: High. How common: Common.**
  - Interior contracting has no regulator.
  - The real-estate regulator (RERA) covers registered projects only ([Construction World](https://www.constructionworld.in/latest-construction-news/real-estate-news/rera-disposes-1.25-lakh-consumer-complaints-nationwide/59483), *snippet*).
  - Every case above took a legal notice and a consumer case of one to two years.
- **What the platform does:**
  - An issue raised on a milestone freezes the hold.
  - Ops resolve it by releasing, refunding or splitting, and a split needs two staff members (`dispute-settlement.md` P1–P5).
  - The evidence is time-stamped photos, approvals and the chat.
  - Tickets carry SLAs and a grievance route (`support.md`).
  - Gap: the decision rests on Ops reading the evidence. No independent technical assessment is part of the flow.
- **Status: Partly.**
- **To close it:**
  - Let Ops order an independent site assessment for a disputed milestone. Reuse paid inspections (`inspection-fees.md`, TF-13) and field mode, with the fee borne by the side found at fault.
  - Attach the report to the issue before a split is decided.

### H15. Hard to find someone trustworthy

- **Who it hurts:** First-time builders and tier-2 buyers.
- **Severity: High. How common: Widespread.**
  - 98% of renovating homeowners hire a professional ([Houzz India, 2019](https://www.houzz.in/magazine/2019-india-houzz-and-home-renovation-trends-study-stsetivw-vs~126332852), *snippet*).
  - The market is "highly fragmented" ([Alvarez & Marsal, 2025](https://www.alvarezandmarsal.com/press-release/india-s-home-improvement-boom-from-repair-to-reimagination), *snippet*).
- **What the platform does:**
  - Vendors verified by PAN and GSTIN, with a consented background check (`network.md`).
  - Licences required per service line (`service-licences.md`).
  - Moderated reviews only from paid, finished work (`reviews.md` R1).
  - The public directory (TV-04, in progress).
  - The vendor scorecard is hidden from customers by decision (`vendor-scorecards.md` Q8).
- **Status: Covered.** Publishing two or three scorecard facts, such as on-time milestones and snags closed, is a product decision worth revisiting once samples are large enough.

---

## 3. Small and mid contractors and interior firms

### C1. Clients pay late

- **Who it hurts:** All contractors; micro and small firms most.
- **Severity: High. How common: Widespread.**
  - Delayed payments to MSMEs were about ₹7.34 lakh crore in 2024; about 80% is owed to micro and small firms ([KNN, GAME–FISME–C2FO report, 2024](https://knnindia.co.in/news/newsdetails/msme/delayed-payments-to-msmes-decline-from-rs-10-lakh-cr-to-rs-7-lakh-cr-but-challenges-persist-game-fisme-report)).
  - MSME Samadhaan, the government's late-payment portal, had recovered ₹5,896 crore of ₹40,004 crore claimed (14.7%) ([KNN, 2024](https://knnindia.co.in/news/newsdetails/msme/170-lakh-msmes-file-for-recovery-of-rs-40004-crore-on-samadhaan-portal)).
- **What the platform does:**
  - The client funds a milestone before the work on it; the platform follows a "one ahead" rule.
  - Approval or the 7-day auto-release pays out (`milestones.md` M2, M3).
  - For clients the contractor brings, the toolkit gives GST invoices, payment links into a hold, and aged receivables (`toolkit.md` §1).
  - Vendor-led workspaces (TV-02) run them as full projects.
- **Status: Covered** for homeowner work. Government and corporate dues are outside the platform (§8).

### C2. Working capital and credit

- **Who it hurts:** Small contractors.
- **Severity: High. How common: Widespread.** The MSME credit gap is about ₹30 lakh crore, about 24% of demand ([SIDBI, 2025](https://www.sidbi.in/blog/the-msme-credit-gap-in-india-what-does-the-data-say)).
- **What the platform does:**
  - A lender-funded working-capital line for materials (`working-capital-credit.md`) and trade credit (`trade-credit.md`).
  - Supplier-funded credit (`supplier-credit.md`, TD-17).
  - Partial payments, so a deposit commits the order (`partial-payments.md`).
  - Gaps:
    - Invoice discounting covers suppliers only; contractors' milestone invoices are an open question (`lender-financing.md` §9, Q3).
    - The financing screens are left.
- **Status: Partly.**
- **To close it:** Discounting against a **funded, completed milestone** awaiting approval. The money already sits in escrow, so lender risk is low. This needs the same lender interface and a screen in Pro.

### C3. GST compliance on works contracts

- **Who it hurts:** Civil and fit-out contractors.
- **Severity: Medium–High. How common: Widespread.**
  - The works-contract rate went from 12% to 18% (2022).
  - Input tax credit is blocked for immovable property (CGST s.17(5)(c), (d)).
  - Government clients deduct 2% TDS under GST s.51.
  - E-invoicing applies from ₹5 crore turnover ([GST Council](https://gstcouncil.gov.in/sites/default/files/2024-04/workscontractservices_pra.pdf); [EY, 2023](https://www.ey.com/en_in/alerts-hub/2023/05/cbic-lowers-turnover-threshold-for-e-invoicing-to-inr5-crores-with-effect-from-1-august-2023)).
- **What the platform does:**
  - GST invoices on the contractor's behalf.
  - E-invoicing as a setting (TC-08), with the GSP adapter to be configured (TF-21).
  - E-way bills for sellers' own deliveries, and GSTIN lookup (`gst-services.md`).
  - TDS and TCS shown on each settlement preview (TP-06).
  - Gap: no help with the contractor's own purchase-side reconciliation. Nothing tells it whether a supplier's invoice shows in its GSTR-2B (the statement of credit available to it) or whether a credit is blocked.
- **Status: Partly.**
- **To close it:**
  - A purchase register of platform invoices with each one's GSTR-2B status, through the GSP, flagging blocked credit by use (a site's immovable work).
  - An export for the contractor's accountant.

### C4. Material prices swing while the contract is fixed

- **Who it hurts:** Contractors on fixed-price jobs.
- **Severity: High. How common: Common.**
  - Kolkata TMT fell from about ₹57,000 to ₹46,000 a tonne in three months of 2025 ([JPC trend report, 2025](https://jpcindiansteel.nic.in/writereaddata/files/Trend%20Report%20September%202025.pdf)).
  - The GST cut on cement moved prices about ₹30–35 a bag ([Business Standard, 2025](https://www.business-standard.com/amp/industry/news/gst-rate-cut-to-lower-cement-prices-by-30-to-35-per-bag-reports-ind-ra-125091001256_1.html)).
  - Labour costs rose 7% on average and about 15% in Mumbai and Pune in FY24 ([Gleeds](https://focus.gleeds.com/india-biannual-construction-market-report-3q4q-fy2025/labour-rate-trends)).
- **What the platform does:**
  - Rates agreed with suppliers in versions, with call-offs at those rates (`rate-agreements.md`).
  - Supplier price levels (TD-28) and whole-BOQ ranking by landed cost (TD-29).
  - Budgets with commitments (TD-14).
  - Gaps:
    - No escalation clause in a customer contract.
    - No price history or alert for a material.
- **Status: Partly.**
- **To close it:**
  - An optional price-variation term on named lines (steel, cement) in long contracts. It uses a public index or the platform's own transaction prices, with a band (for example ±5%) inside which the price is fixed. A variation outside it becomes a change request both sign (M7).
  - A price history and "notify me" on products and BOQ rows.

### C5. Scope changes and unpaid extra work

- **Who it hurts:** All contractors.
- **Severity: High. How common: Common.** "Delay in payment for extra work/variations" is among the top causes of delay ([Emerald JFMPC](https://emerald.com/insight/content/doi/10.1108/JFMPC-04-2018-0020/full/html)). NHAI contractors' claims reached ₹1,18,717 crore ([Lok Sabha, 2023](https://eparlib.nic.in/bitstream/123456789/2501224/1/AU2432.pdf)).
- **What the platform does:**
  - A change becomes a new contract version both sign, and only unfunded milestones are re-planned (`milestones.md` M7).
  - Customer revisions with reasons (TP-08).
  - A terms library of inclusions, exclusions and assumptions printed in the contract (TP-05).
- **Status: Covered.**

### C6. Competing on price, and the cost of finding work

- **Who it hurts:** Small contractors and interior firms.
- **Severity: Medium. How common: Common.**
  - Public bids run 10–50% below estimate ([Construction World, "The L1 Trap"](https://www.constructionworld.in/gold/transport-infrastructure/highways-and-roads-infrastructure/the-l1-trap/92310)).
  - No Indian data on contractors' lead costs was found.
- **What the platform does:**
  - Leads matched on verifiable performance, not lowest price (`pro-subscription.md`: Pro never ranks ahead of better data).
  - Market rate bands for pricing (`market-rates.md`).
  - A free portfolio page, the public directory (TV-04) and a WhatsApp enquiry flow (`whatsapp-onboarding.md`).
- **Status: Covered.** Undercutting in public tenders is §8.

### C7. Paper records, measurement and running bills

- **Who it hurts:** Mid contractors working for businesses and developers.
- **Severity: Medium. How common: Common.** No Indian statistic was found; Autodesk reports about a quarter of Asia-Pacific firms still mainly on paper ([Autodesk](https://www.autodesk.com/blogs/construction/navigating-the-digital-transformation-in-indias-construction-industry/)).
- **What the platform does:**
  - Daily updates, crew attendance and task checklists (`crew-attendance.md`).
  - Site inventory and consumption (`site-inventory.md`) and goods receipts (`goods-receiving.md`).
  - Schedule and engineering records (`project-schedule.md`, API only).
  - Gap: milestones are fixed amounts. Item-rate work billed by measured quantity (a running bill) has no model.
- **Status: Partly.**
- **To close it:**
  - A measured milestone: quantity measured × contract rate, from a measurement record both sides sign, within the contract value.
  - A larger change. Build it only when the product sells to contractors with business clients.

### C8. Homeowners distrust interior firms

- **Who it hurts:** Interior and renovation firms, which lose deals.
- **Severity: Medium–High. How common: Common** (see H1, H14).
- **What the platform does:** The escrow, verification, reviews and directory of H1 and H15 work for the honest firm as a selling point. The contractor's own clients get the same through the toolkit and vendor-led workspaces.
- **Status: Covered.**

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

## 5. Construction labour and labour contractors

### L1. Shortage of skilled workers

- **Who it hurts:** Contractors, developers and EPC firms.
- **Severity: High. How common: Widespread.**
  - A shortfall of about 2 million skilled workers in a workforce of about 50 million ([Construction World, 2026](https://www.constructionworld.in/amp/policy-updates-and-economic-news/wanted--2-million-workers-/88738)).
  - One EPC firm had 24,000 of the 30,000 workers it needed ([Free Press Journal, 2026](https://www.freepressjournal.in/business/epc-firms-struggle-with-persistent-labour-shortages-as-order-books-surge-and-hiring-lags)).
- **What the platform does:**
  - Labour profiles with trades, levels, rates by city and availability.
  - A contractor posts a need and hires from **its own roster** (`labour-hiring.md` §1).
  - Hiring outside workers or another firm's gang is off until the worker-side terms pass legal review (§11).
- **Status: Partly.** Matching across businesses is the valuable part, and it is the part that is off. The shortage itself is §8.

### L2. Seasonal exodus around elections, festivals and harvest

- **Who it hurts:** Site schedules in southern and western cities.
- **Severity: Medium–High. How common: Common.**
  - About 40% of one metro project's workforce was absent after the April 2024 polls ([Business Standard, 2024](https://business-standard.com/india-news/chennai-metro-struggles-with-labour-shortage-amid-phase-ii-construction-124110200204_1.html)).
  - Mysuru reported shortages of up to 50%.
- **What the platform does:**
  - Worker availability with away dates (`labour-hiring.md`).
  - The schedule's crew plan against crew needed, so a short day is seen in advance (`project-schedule.md` §1 item 4).
  - Gap: holiday and season suggestions are left (§11 item 9).
- **Status: Partly.**

### L3. Little formal skilling

- **Who it hurts:** Workers, who stay on low wages, and contractors, who get rework.
- **Severity: High. How common: Widespread.**
  - About 81% of construction workers are semi-skilled or unskilled ([Construction World](https://www.constructionworld.in/specials/wanted-skilled-workers/20435)).
  - 4.6% of the whole workforce is formally trained ([NSDC, 2025](https://stag-api.nsdcindia.org/system/files/2025-08/Impact%20Assessment%20for%20RPL%20Under%20PMKVY%202.0%20for%20Construction%20Sector.pdf)).
- **What the platform does:** A skill level is recorded by the employing business. No certificate is checked.
- **Status: Not.**
- **To close it:** Record government skill certificates (Skill India, PMKVY, recognition of prior learning) on a labour profile as a verified skill, and let a need ask for one. Training partners are §8.

### L4. Wages delayed or lost through layers of contractors

- **Who it hurts:** Workers paid through labour contractors (thekedars).
- **Severity: High. How common: Common.**
  - One helpline gets up to 5,000 calls a month about unpaid dues ([Scroll, 2022](https://scroll.in/article/1029692/rs-2-crore-in-9-months-a-helpline-is-assisting-workers-in-recovering-wages)).
  - Wages are paid in cash on unwritten terms ([Aajeevika Bureau, 2023](https://aajeevika.org/wp-content/uploads/2023/10/India-Exclusion-Report_Protection-of-Wages.pdf)).
  - About 90% of petty contractors surveyed had not been paid by the firms above them, so could not pay their workers ([SOAS](https://eprints.soas.ac.uk/34262/1/Documenting%20the%20Lack%20of%20Labour%20Rights%20in%20India%E2%80%99s%20Construction%20Sector.pdf)).
- **What the platform does:**
  - Wages computed from attendance at each hire's rate, checked against minimum wage, PF and ESI (`labour-hiring.md` §1).
  - An approved run is handed to payout, or recorded as paid outside.
  - Gaps (§11):
    - Payments cannot pay a worker's own bank account (a beneficiary payout is a Payments change and a provider contract).
    - Workers get no statement.
    - Advances and deductions are not modelled.
- **Status: Partly.**
- **To close it:**
  - Beneficiary payouts to workers' accounts or UPI.
  - A wage slip to each worker by SMS or WhatsApp in their language, showing days, rate and deductions.
  - Advances recorded against wages.

### L5. No proof of work or wages

- **Who it hurts:** Workers claiming welfare benefits or disputing pay.
- **Severity: Medium–High. How common: Common** (qualitative: [Aajeevika Bureau, 2023](https://aajeevika.org/wp-content/uploads/2023/10/India-Exclusion-Report_Protection-of-Wages.pdf)).
- **What the platform does:** Photo attendance per day (`crew-attendance.md`). Workers have no accounts and no wage statement; a CSV or PDF statement is left (`labour-hiring.md` §11).
- **Status: Partly.** The wage slip of L4 doubles as proof of work: a statement of days worked, issued by the employer.

### L6. Welfare cess collected but not spent; workers not registered

- **Who it hurts:** Registered and unregistered construction workers.
- **Severity: Medium. How common: Widespread.**
  - Of about ₹1.12 lakh crore of BOCW cess collected, about ₹64,000 crore had been spent by March 2024 ([Rajya Sabha, 2024](https://rsdebate.nic.in/bitstream/123456789/749657/1/PQ_265_25072024_U411_p363_p364.pdf); check the columns).
  - CAG found unused funds in several states ([CAG, 2024](https://cag.gov.in/uploads/download_audit_report/2024/Report-No.-6-of-2024_WBOCW_UK_English-067b72307ba4d00.36216205.pdf)).
- **What the platform does:** The BOCW cess is a configurable levy head (TC-07; `compliance.md` Q5). Worker registration with the welfare board or e-Shram is not recorded.
- **Status: Not**, for workers.
- **To close it:**
  - Record a worker's welfare-board and e-Shram registration on their profile.
  - Remind the contractor of the unregistered.
  - Link to the state's registration page. Registration drives are §8.

### L7. Safety and accidents

- **Who it hurts:** Workers, and contractors who carry the liability.
- **Severity: High. How common: Common.** About a quarter of construction deaths are falls from height (secondary citation). State-wise accident tables are in [Rajya Sabha, 2024](https://rsdebate.nic.in/bitstream/123456789/747948/1/PQ_263_08022024_U734_p314_p320.pdf). No national construction-only total was found.
- **What the platform does:**
  - No site-safety checklist.
  - Insurance appears only as a licence document a service line may require (`service-licences.md`).
  - Contractor insurance is "not collected" (`compliance.md` Q5).
- **Status: Not.**
- **To close it:**
  - Site-safety checklist templates in the engineering records (`project-schedule.md`): scaffolding, edge protection, PPE.
  - Accident insurance for hired workers, and contractor's all-risk cover, offered through an insurance partner at contract or hire.

### L8. Lost wages during pollution bans

- **Who it hurts:** Daily-wage workers in Delhi-NCR.
- **Severity: Medium. How common: Regional.** Promised compensation is often unpaid ([Business Today, 2026](https://www.businesstoday.in/india/story/gurugram-construction-curbs-leave-labourers-struggling-for-daily-wages-unions-seek-help-566924-2026-11-11)).
- **What the platform does:** Nothing.
- **Status: Not.** This is policy (§8). The schedule could mark ban days as non-working so the delays they cause are not blamed on the contractor (part of H2's delay terms).

---

## 6. Architects and designers

### A1. Fees not paid

- **Who it hurts:** Small practices.
- **Severity: High. How common: Common** (no survey found). Recovery takes civil suits, for example [Delhi High Court, 2024](https://delhihighcourt.nic.in/app/showFileJudgment/VIB29102024RFAC472024_201136.pdf).
- **What the platform does:** Design fees are milestones that are **recorded only**. The parties settle between themselves and the designer records the payment (`design-architecture.md` Q5, §10).
- **Status: Partly.**
- **To close it:** Collect fee milestones through Payments' holds and releases, as for contracts, with the tax invoice.

### A2. Client takes the drawings and drops the designer

- **Who it hurts:** Architects and interior designers.
- **Severity: Medium–High. How common: Common** (Indian evidence is weak; the case examples are from the UK).
- **What the platform does:** Deliverables are versioned and reviewed (`design-architecture.md` §1). The files are not tied to the fees.
- **Status: Partly.**
- **To close it:**
  - Release a deliverable's working files only when its fee milestone is funded.
  - Before that, show a watermarked preview.
  - The design-to-build hand-off then records that the design was paid for.

### A3. Scope creep and endless revisions

- **Who it hurts:** Designers.
- **Severity: Medium–High. How common: Common.** Houzz India advises capping revisions at 2–3 rounds ([Houzz India](https://www.houzz.in/ideabooks/127299853/thumbs/pro-to-pro-how-to-deal-with-clients-who-keep-asking-for-changes)).
- **What the platform does:** Briefs and proposals in versions. Changing an accepted fee schedule is left (`design-architecture.md` §10).
- **Status: Partly.**
- **To close it:** A number of revision rounds in the accepted proposal; a further round becomes a priced change both accept.

### A4. Permit delays and failing approval portals

- **Who it hurts:** Architects, who file, and their clients.
- **Severity: High. How common: Widespread.** The Indian Institute of Architects reported "100% delays" on Maharashtra's online approval portals, with revised drawings shown as rejected or not received ([WFM Media, 2025](https://wfmmedia.com/architects-in-navi-mumbai-face-delays-in-building-plan-approvals-due-to-online-system-issues/)).
- **What the platform does:**
  - The permit checklist names the filer (`permits.md`).
  - Designers as filers who reach the checklist themselves are left (§10 items 2, 3).
- **Status: Partly** (H9).

### A5. Coordination with contractors; no view of the site

- **Who it hurts:** Architects and designers.
- **Severity: Medium. How common: Common** ([Emerald FEBE, 2021](https://emerald.com/insight/content/doi/10.1108/FEBE-05-2021-0024/full/html)).
- **What the platform does:**
  - A project thread has exactly the customer, the contracted vendor and staff (`project-home.md` H5); the designer is not a participant.
  - Showing handed-over drawings to the build vendors is left (`design-architecture.md` §10).
- **Status: Not.**
- **To close it:**
  - The customer invites their designer to the build project as a reviewer.
  - The designer reads the home, the schedule and the daily updates, and raises snags against the drawings.
  - The designer cannot approve money.

### A6. Execution does not match the design

- **Who it hurts:** Designers, who take the blame, and homeowners.
- **Severity: High. How common: Common** (consumer orders under H3; [LiveLaw, 2026](https://www.livelaw.in/consumer-cases/hyderabad-consumer-commission-holds-interior-company-liable-for-mismatch-between-promised-designs-and-executed-work-556246)).
- **What the platform does:**
  - An approved design hands its BOQ to the build project after a person reviews it (`design-architecture.md` §1).
  - Exhibit A checks the build against the contract, not the drawings.
- **Status: Partly.**
- **To close it:** Carry the approved drawing versions into the build contract's annexure (TP-11 already lists attachments), and let A5's designer raise "not as drawn" snags.

### A7. Drawing version control and liability

- **Who it hurts:** Design firms.
- **Severity: Medium. How common: Common.**
  - BIM adoption in India is "primitive" ([Springer, 2021](https://link.springer.com/article/10.1007/s42107-021-00379-8)).
  - Architects carry liability for structural defects after handover ([Nyaaya](https://nyaaya.org/legal-explainer/complaining-against-an-architect/)).
- **What the platform does:**
  - Versioned deliverables with the customer's approval (`design-architecture.md`).
  - Engineering sign-off by a named engineer with their registration number (`project-schedule.md`).
  - CAD formats are left.
- **Status: Partly.** The approval trail is the useful defence; CAD support can wait.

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
| Hindi and Kannada | Website, store, Pro and their messages (`i18n.md`) | Covered. Workers have no accounts, so nothing reaches them in their language (L4) |
| WhatsApp | Registered templates, inbox, enquiry and onboarding flows (`messaging.md`, `whatsapp-onboarding.md`) | Covered |
| Messaging consent | Opt-in per channel and category (`messaging-consent.md`, TC-05) | Covered |
| GST invoicing | All invoice kinds, e-invoicing setting, e-way bills (`invoices-and-tax.md`, `gst-services.md`) | Covered. Purchase-side reconciliation is partly (C3) |
| DPDP data rights | Self-service export, erasure, consents and grievance officer (`data-rights.md`) | Covered |
| Voice for low-literacy users | Confirmed voice drafts, off until each language is evaluated (`voice-support.md` V1) | Partly |

---

## 7. Ranked shortlist: gaps worth building next

Ranked by customer impact (how severe and how common, and how many groups it helps) against effort. Sizes use the plan's scale: S is under one agent-day, M is 1–2 days, L is 3 days or more.

| Rank | Gap | Closes | Effort | Why this rank |
|---|---|---|---|---|
| 1 | **Delay visibility and delay terms.** The forecast finish and slip on the customer's project home; alerts on slip; an optional agreed completion date with a per-week delay credit against the handover retention, excluding customer-caused and ban days | H2, L8, part of C5 | M | Delay is the most frequent homeowner complaint after lost advances. The schedule API already computes forecast and slip (`project-schedule.md` §11 items 1, 2, 6), so this is mostly screens, a contract term and a notification |
| 2 | **Fair-price band for homeowners.** The market band beside each quoted line in the comparison | H4, H15, C6 | S | The cheapest high-impact item: the bands exist and are already safe to publish (`market-rates.md`). It answers "am I being overcharged?" and rewards honest vendors |
| 3 | **Screens for the headless domain modules.** Pro and customer screens for permits (with launch-city templates) and the contractor schedule and engineering records; Ops reads | H9, H10, A4, C7, L2 | L | TX-02 and TX-03 are built and gated but unusable without screens. Permits touch every self-build, the schedule feeds rank 1 and procurement's need-by dates. No new backend is needed |
| 4 | **Design fees through escrow, with files released on funding.** Fee milestones collected through holds; working files released when the fee is funded; drawings carried into the build contract; the designer invited to the build project as a reviewer | A1, A2, A5, A6 | M–L | It turns the designer's two worst problems (unpaid fees, bypass) into reasons to use the platform, and brings the designer's clients in as homeowners. The payments machinery exists (`design-architecture.md` §10 names this step) |
| 5 | **Worker wage payouts and wage slips.** Beneficiary payouts to workers' bank accounts or UPI; a wage slip by SMS or WhatsApp in the worker's language; advances against wages; welfare-board and e-Shram registration recorded | L4, L5, L6 | L | The highest-severity labour pain, and the one software helps most. It needs a Payments change, a provider and the legal review already pending (`labour-hiring.md` §11). Ranked below 1–4 for effort and the external dependencies |
| 6 | **Independent assessment in disputes.** Ops order a paid third-party site assessment of a disputed milestone; the report is attached before a split; the side found at fault pays the fee | H14, H3, H5 | S–M | It answers "the court is my only recourse" with something faster than a consumer case. It reuses paid inspections, field mode and the split flow |
| 7 | **Proof of material authenticity.** The authorised-seller badge in search; test certificates and batch numbers attached at dispatch and checked at receipt; a "materials used" list on the project home | H6, D4 | S–M | Fakes are high severity and regularly in the news. Most of the checks exist; making them visible to buyers and homeowners is small work with a strong trust message |
| 8 | **Price variation and price watch.** An optional index-linked variation term with a band on named lines in long contracts; a price history and alerts on products and BOQ rows | C4, D3, H4 | M | Protects both sides of a fixed-price contract from steel and cement swings without reopening the contract each time. The price history uses the platform's own order data |
| 9 | **Defect-liability holdback.** An optional 2–5% of the contract held 6–12 months after handover, released automatically unless a warranty claim is open | H7 | M | Gives the warranty wallet's deadlines a money lever after handover. It reuses holds and auto-release, but is a new money rule that needs reconciliation tests and the owner's decision |
| 10 | **Milestone invoice discounting for contractors.** A lender advances against a completed, funded milestone awaiting approval | C2 | M | The working-capital gap is widespread, and the escrowed money makes this low risk for lenders. It extends TX-05's existing invoice discounting, but waits on partner lenders |

**Considered and not in the top ten:**

- **GSTR-2B purchase reconciliation (C3, D2).** Valuable, but it needs the GSP contract first. Revisit once TF-21 is live.
- **Measured running bills (C7).** Matters only when selling to contractors with business clients.
- **Skill certificates on labour profiles (L3).** Small effort, but useful only after cross-business hiring (L1) is switched on.
- **Site-safety checklists and an insurance partner (L7).** The checklist templates are S effort and could ride with rank 3. Insurance needs a partner.
- **Public scorecard facts (H15).** A product decision on `vendor-scorecards.md` Q8, not engineering.

---

## 8. Business and operations problems, not software

| Problem | Why software cannot fix it | Who owns it |
|---|---|---|
| Live escrow, e-sign, GSP, the payment gateway in production, and partner lenders and insurers | Without them, escrow (H1), financing (H12, C2), e-invoicing (C3) and ranks 5 and 10 stay on mocks | The owner: provider contracts (TF-20 to TF-24, TX-05 partners) |
| Bribery and slow municipal approvals (H9) | The platform can show official fees and deadlines; it cannot change how offices work | Government; a liaison-partner network is an operations choice |
| Registry backlogs and the occupancy-certificate rules (H10, H11) | State and court decisions | Government; Ops keep the city permit templates current and dated |
| Government and corporate late payment to contractors (C1) | The payer is not on the platform | Policy (Section 43B(h), MSME Samadhaan) |
| Labour shortage, seasonal migration and low skilling (L1–L3) | Supply of people and training | Skilling councils and training partners; a recruitment programme in operations |
| Unspent welfare cess and pollution-ban compensation (L6, L8) | State welfare boards and policy | Government; NGOs for registration drives |
| Manufacturers selling direct and B2B platforms squeezing dealers (D7) | Market structure | Business strategy: which dealers to recruit, and what to offer them |
| Undercutting in public tenders, and the architects' fee scale (C6, A3) | Procurement rules and professional regulation | Government; the Council of Architecture |
| Counterfeit enforcement (H6, D4) | Raids and prosecution | BIS and the brands; the platform's part is the checks in rank 7 |
| Dispute handling speed and quality (H14) | Rank 6 gives the tools; outcomes depend on staffing, SLAs and the inspector panel | Operations: a trained disputes desk and an empanelled inspector panel |
| Supply-side trust | Verification and moderation are only as good as the people doing them | Operations: verification and review-moderation staffing, and city launch quality |
| Legal reviews still open | Worker-side terms (TX-04), contract delay and variation terms (ranks 1 and 8), and the defect holdback (rank 9) | The owner's lawyer and CA, before the features are switched on |

---

## 9. Evidence gaps

The research did not find:

- a recent Indian survey on renovation or interior contractors (LocalCircles has none on this subject);
- a sector breakdown of the National Consumer Helpline's complaints;
- Indian data on contractors' lead costs or on running-bill practice;
- a recent CREDAI or NAREDCO labour-shortfall figure;
- a national construction-only death toll;
- any survey of architects' fee non-payment or of clients bypassing designers.

The India data from Houzz is from 2018–19. A short survey of the platform's own pilot users, covering homeowners, contractors and dealers in the launch city, would replace the weakest of these with first-hand figures.
