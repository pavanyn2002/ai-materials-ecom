# India compliance checklist

| | |
|---|---|
| **Status** | v1, 2026-10-16 (R1-47) |
| **Maps** | Every row of the R1 plan's §5.9 compliance map to the control that meets it (screen, rule, test) or the owner decision it waits for |
| **Keep current** | A task that touches a §5.9 row adds its control here (plan §8, definition of done item 6); a task that adds or changes a rate, legal reference, threshold or policy choice adds its row to §14 (PRODUCT_PLAN.md, owner 2026-10-31) |
| **Launch gate** | Before R1-60: every row is **Built** or has a recorded owner decision, every policy's legal review is recorded (`POLICIES[...].reviewed`), and the **Open** items marked "before launch" are closed |

This is the Materials product. The platform's other product, Projects, had obligations of its own
(project contracts and stamp duty, background checks and licences of vendors, construction cess,
labour levies, paid inspections, s.9(5) on home services); they are not listed here. Section
numbers are kept as they were, so the references in code and migrations still point at the right
section: §9, §10, §14.3, §14.5, §14.7, §14.9 and §14.10 are those removed.

Legend: **Built** works on the local stack with tests. **Owner** waits for the owner (legal review, procurement, AWS). **Later** belongs to a later task or wave, named.

## 1. Customer money: RBI Payment Aggregator Directions (2025)

| Requirement | Control | Status |
|---|---|---|
| The aggregator holds customer money, never {Brand} | Payments keeps holds as settlement instructions at the PA; no wallet or spendable balance (ADR-0010 to ADR-0012, D12); the ledger's invariants are enforced in the database (ADR-0009) | Built |
| Said so to customers | Terms §"How payments are held and released" | Built |
| A live PA agreement | Razorpay live account and keys (R1-51) | Owner |

## 2. GST

| Requirement | Control | Status |
|---|---|---|
| TCS under s.52 on sellers' supplies, and the GSTR-8 input | Pricing's release breakdown (TCS 0.5% of net taxable value); Ops finance's GSTR-8 report with CSV (R1-42) | Built |
| Rule 46 invoices with the supplier's registered address | Payments issues each supplier's own invoice; materials orders carry the seller's registered address (materials-orders.md C8) | Built |
| The supplier's written authority before the platform issues its invoice in its name | Network records each seller's acceptance of the authority text in force (who, when, version, the text's SHA-256, the request); Seller Hub's onboarding and Business › Invoicing have the step, checked at the goods invoice, withdrawable with history, with a grace day; Ops' Vendors & sellers › Invoicing authority lists who lacks it (TC-08, FG-06, `seller-invoicing.md` §2; §14.6) | Built; the text **lawyer to confirm** |
| E-invoicing above ₹5 crore, and reporting within 30 days at ₹10 crore or more | `tax.einvoice.applicable_from` per registration (R3-18); Payments refuses a document past `tax.einvoice.reporting_window_days` before the IRP does, onto Finance's queue (TC-08; §14.6) | Built; the platform's turnover and dates **CA to confirm** |
| Rule 46(p) and (q): "whether tax is payable on reverse charge" and the signature on every tax invoice | Two locked template blocks: the reverse-charge line on every invoice, credit and debit note (No for every kind Payments issues today), and "For *supplier* / Authorised signatory" on a document without an IRN (FG-05, `gst-documents.md` §2) | Built; the reading (none of the kinds is reverse charge) and a digital signature certificate on the PDF **CA to confirm** |
| Debit notes and supplementary invoices when a price rises after invoicing (s.34(3), r.53(1A); s.2(38)) | A seller's debit note against its goods invoice in its own `DN` series per financial year, issued once the buyer has paid the increase into the order's hold; released, listed and reported with the invoice; `DBN` at the IRP (FG-05, `gst-documents.md` §3, §4) | Built for goods invoices; a supplier's IRN on it with FG-06 |
| The platform's own GSTR-1, with the e-commerce operator's Tables 14 and 15 | Ops' Finance › Tax returns: the platform's B2B, B2CL, B2CS, notes, HSN and document tables per registration, Table 14 per supplier GSTIN and Table 15 (s.9(5)), as CSV (FG-05, `gst-documents.md` §5) | Built; every field mapping **CA to confirm** |

## 3. Income tax

| Requirement | Control | Status |
|---|---|---|
| E-commerce TDS (Income-tax Act 2025 s.393(1) Table Sl. 8(v), ex s.194-O) with the ₹5 lakh exemption for individuals | Pricing and Payments compute it from the party's year-to-date gross (`partyFyTotals`), never a spreadsheet; its rates, ceiling, section, Act, return and certificate are statutory settings, the 2025 Act's shipped from 1 April 2026 and the 1961 Act's before (TC-02, migration 0159; §14.1) | Built; the 2025 Act's references **CA to confirm** |
| The TDS return input and certificates | Ops finance's quarterly TDS report with CSV (R1-42), naming the return (Form 140, was 26Q) and the payee's certificate (Form 131, was 16A) in force for the quarter (TC-02) | Built; issuing the certificates from TRACES is Finance's |
| No cash above ₹2 lakh from a person (Income-tax Act 2025 s.186, ex s.269ST) | The platform takes no cash: customers pay through Payments' checkout or a bank transfer to a virtual account, and Ops has no staff-marked receipt. A seller's own counter sales in Seller Hub are not checked (TC-02; §14.4) | Built; **CA to confirm** |

## 4. Personal data: DPDP Act 2023 and Rules 2025 (duties apply from 13 May 2027)

| Requirement | Control | Status |
|---|---|---|
| A notice at collection | Privacy notice `/policies/privacy`, versioned (`POLICIES.privacy`); linked at sign-in and on the lead form | Built |
| Consent records with purpose, notice version and time | Identity `consents` (account, transactional, marketing, analytics); the lead form's contact consent on `crm_leads` | Built |
| Withdrawal as easy as giving | Account privacy page (marketing; Comms follows on every channel at once) | Built |
| Purpose limitation | Analytics events carry ids and amounts only, with a PII guard (ADR-0016); logs redact PII at source; a seller sees the site only once paid | Built |
| Retention schedule | Published in the privacy notice (compliance note §5.7). Comms purges message details after 90 days and inbox messages after a year (`services/comms/src/retention.ts`, R2-05, `messaging.md` Q3); Media enforces per-purpose retention | Built in part |
| Identity's one-year erasure of sign-in codes, sessions and access logs | Identity's retention purge (`services/identity/src/retention.ts`, R1-52), at start-up and hourly (`RETENTION_INTERVAL_MS`): erases sign-in codes, staff sign-in records and access-log audit rows (sessions, staff sign-ins) 366 days old, and sessions 366 days after their last use, never one that still works; in batches, with the counts logged and emitted as `RetentionPurgedRows` (`identity.md` §2) | Built |
| Data access, correction, erasure and nomination | Self-service on the privacy page (R2-64, `docs/design/data-rights.md`): download everything as a zip and erase the account after a cooling-off, each confirmed with a code; open business and failures go to Ops' data-requests queue; correction through the profile and address pages; nomination and anything else through the support desk, answered within 30 days; each request keeps the account consent it acts under (Identity's id and the notice's version), shown to Ops on the request (FG-07, `dpdp-loose-ends.md` A3) | Built (self-service; nomination by request) |
| Children: verifiable parental consent, or none processed (Rules 2025 r.10) | Adults only: a new account needs the person's declaration that they are 18 or over, on the sign-in's code step in web and Seller Hub; Identity refuses an account without it and keeps it with the account consent (`consents.adult_declared_at`); the privacy notice says so. No parental-consent path (FG-07, `dpdp-loose-ends.md` A1, D1, D2) | Built; lawyer to confirm a declaration is due diligence enough (§14.14) |
| Analytics on user ids: consent or legitimate use | Default: ids only, no page tracking, no third-party trackers; the attribution cookie holds no personal data and is named in the notice (`compliance.md` Q4) | Owner (legal review) |
| Breach-notification runbook | `docs/runbooks/personal-data-breach.md` (R1-52): detect, contain, assess, preserve evidence; the Board and each affected person without delay, the Board's detailed report within 72 hours (s.8(6), Rule 7); CERT-In within 6 hours; Razorpay at once for payments; the notice template and the decision record | Built (runbook); counsel's review, the reporting channels and log retention to one year: **Owner** |
| A record of each breach and its notices (s.8(6), Rule 7) | Ops `/breaches` (`docs/design/dpdp-loose-ends.md`): when it was found, what data, whose and how many, the steps taken; the Board's intimation, its detailed report within 72 hours (or the Board's extension) and the notice to the people affected, each recorded with its text, or as not owed with counsel's reason; overdue clocks flagged by the sweep and logged; nothing is sent from the register; Support and Finance read, Ops manage (FG-07) | Built; the clocks are settings, lawyer to confirm (§14.14) |

## 5. E-commerce: Consumer Protection (E-Commerce) Rules 2020

| Requirement | Control | Status |
|---|---|---|
| Grievance officer named, contact published, 24-hour acknowledgement, 15-day resolution (IT Rules 2021 r.3(2)(a), stricter than r.4(5)'s 48 hours and a month; FG-02) | `/support#grievance` and the footer on every page; support desk grievances with those deadlines, escalated on breach (R1-43); the published numbers tested against the code (`policy-facts.test.ts`); the officer's name, designation, email and phone are `brand.grievance_officer.*` settings (TC-01 CP11) | Built; officer's name and contact are placeholders (**Owner**, support.md Q1) |
| Takedown on a court or government order within 36 hours, and on an individual's complaint about intimate images or impersonation within 24 hours; removed content preserved 180 days (IT Rules 2021 r.3(1)(d), r.3(2)(b), r.3(1)(g)) | Ops `/takedowns` (`docs/design/intermediary-takedowns.md`): each order's deadline from its setting, the content removed through its module (reviews and listings), the reply recorded, every step audited, breaches flagged by the sweep; the help page says how to send one (FG-02) | Built; lawyer to confirm (§14.13) |
| A ticket number for each complaint | Support tickets, shown to the customer with their timeline (R1-43) | Built |
| Seller details on listings: name, registration, address, customer care, ratings | Materials list and order pages: legal name, GSTIN, registered address, rating, customer care through support (slice B) | Built |
| Each seller's own customer-care number | Seller Hub collects a care phone and email; the seller card shows them, with {Brand}'s support desk always (TC-01 CP1) | Built; required only with the setting on (§14.8) |
| Seller name and GSTIN or MSME number before purchase (Amendment Rules 2026) | Legal name with GSTIN, else Udyam number, else "not GST-registered", on the product page, cart, checkout and materials list (TC-01 CP3) | Built |
| The seller's name on invoices at the platform's size (Amendment Rules 2026) | The locked statutory partial prints the supplier's and {Brand}'s names at one inline size no template CSS can override (TC-01 CP4) | Built |
| Ranking parameters explained | `/policies/ranking` (2026-11-v1): every factor the code uses, in order, the buy box and product search included; each ranking function names the page (TC-01 CP5) | Built |
| "Prior price" is the lowest in the last 30 days (Amendment Rules 2026) | Offer price history (`commerce_offer_prices`); the buy box's reference price is the lowest in `commerce.prior_price.window_days`; MRP shown as a declaration, not struck (TC-01 CP6) | Built; lawyer to confirm (§14.8) |
| No bundling of unrelated fees; no drip pricing | Every amount shown line by line before payment, levies at checkout included (TC-01 CP7) | Built |
| National Consumer Helpline | `support.consumer_helpline.*`: the help page, a grievance's page and the complaint's copy name NCH (1915, its portal, e-Daakhil); Support logs complaints NCH forwards on channel `nch` with the docket, as grievances (TC-01 CP8) | Built; lawyer to confirm (§14.8) |
| The complainant's copy of the complaint as recorded | `/account/support/:id/copy`; the recorded words never change but by erasure (migration 0167's triggers) (TC-01 CP9) | Built |
| Yearly dark-pattern self-audit and its certificate | `/dark-patterns`: the latest certificate from `compliance.dark_patterns.certificates`, the next due date, and the Guidelines' thirteen patterns with what {Brand} does instead (TC-01 CP10) | Built; **Owner** records the first certificate |
| Return, refund, cancellation, delivery and payment information | `/policies/refunds`, the terms; numbers tested against the code | Built |
| No cancellation charges on consumers | None charged: the refunds policy (`/policies/refunds`) says so. A charge needs the platform to bear a similar one when it cancels (r.4(10)), which is not built (FG-01) | Built; lawyer to confirm |
| Country of origin and price break-up for goods | Catalogue captures the declarations and blocks activation without them; the order shows its GST break-up per line. Product pages that show the declarations come with the storefront (R1-16) | Built in part; Later (R1-16, Wave 2) |
| Seller undertakings that listings are accurate | Anchor sellers are onboarded by Ops in Wave 1 (D16); self-serve seller terms come with the Seller Hub (R1-30, Wave 2) | Later (Wave 2) |

## 6. Goods movement

| Requirement | Control | Status |
|---|---|---|
| E-way bill above ₹50,000 | Dispatch is refused without the e-way bill number (materials-orders.md C4); smoke and tests cover it | Built (captured) |
| Generating e-way bills | Logistics (R1-09) | Later (Wave 2) |

## 7. Product labelling and standards

| Requirement | Control | Status |
|---|---|---|
| Legal Metrology declarations on packaged goods | Catalogue requires them before a product is active (`legalMetrologyProblems`) | Built (captured); shown on product pages in R1-16 |
| BIS licences under Quality Control Orders | Catalogue requires the licence and its validity for listed categories (`bisProblems`); the Orders are a setting naming categories by slug (`catalogue.bis.qco_categories`: cement, steel bars, structural steel, wires and cables, switches, plywood and boards, LED lighting), and a seller's proposal in one gives the licence (FG-04, `bis-rera-listings.md`) | Built; CA/lawyer to confirm the list (§14.12) |

## 8. Terms and policies

| Requirement | Control | Status |
|---|---|---|
| Final terms and policy wording | Every policy is marked as a draft | Owner (legal review) |

## 11. Foreign investment

| Requirement | Control | Status |
|---|---|---|
| Marketplace model only (Press Note 2 of 2018) | D6: no inventory; sellers supply; the terms say so | Decided |

## 12. Advertising

| Requirement | Control | Status |
|---|---|---|
| Reviews genuine | Only the customer of an order reviews it, once; moderation only for published reasons, never a low rating (reviews.md R1–R7); stated on the ranking page. A business's reply, when `reviews.replies.enabled` is on, is moderated on the same reasons (reviews.md §11, §14.2) | Built; replies **lawyer to confirm** |
| Sponsored listings labelled; no dark patterns | No sponsored listings in R1 (stated on the ranking page); an ads platform comes later | Later |
| Promotional SMS and WhatsApp only with recorded consent; opt-outs honoured (TRAI TCCCPR 2018; WhatsApp business policy) | Every opt-in and opt-out on SMS and WhatsApp recorded with its proof (`consent_records`); marketing on them only with a stored opt-in; a STOP from a number stops offers to it on both channels (`docs/design/messaging-consent.md` MC1–MC5, TC-05) | Built; lawyer to confirm (§14.11); DLT consent template with the SMS provider (TF-21, owner) |

## 13. Owner actions (AWS, deferred by the owner)

Recorded once here; the code works locally without them.

- core-api's `crm.`, `commerce.` and `support.` events to `analytics-events` (R1-46), and Identity's `identity.consent.` events to `comms-events` (R1-47), with SQS send on those queues, in `infra/terraform/modules/platform/main.tf`.

## 14. Values a CA, a lawyer or the owner confirms (owner, 2026-10-31)

The single list of every rate, legal reference, threshold, document requirement and policy choice
the platform runs on that someone outside engineering must confirm (`PRODUCT_PLAN.md` §3.2,
the general rule). Each one is a setting, a rule-pack row or a definition item, never a hardcoded
value: the recommended value ships as the default, its description in the console says who
confirms it, and a change goes through the settings register and its two-person activation, with
audit, so any choice can be switched back. §1 to §12 (less §9 and §10) say which control meets each requirement;
this section lists the values those controls run on.

**Adding a row.** Every task that adds or changes such a value adds its row here in the same pull
request, in its section, and keeps the columns:

| Column | What it holds |
|---|---|
| **Key** | The setting key (`key@scope` when scoped), the rule-pack row, or the definition item (`kind:key`) |
| **Shipped** | The configurable core's default |
| **Default** | The value the default configuration runs on, and where it is set (a package, a rule pack, or "shipped") |
| **Legal basis or reason** | The provision, notification or decision it rests on |
| **Confirms** | `CA`, `lawyer` or `owner` |
| **Status** | `to confirm`, `confirmed (<who>, <date>)`, or `not a setting: <why>` for a choice that has no switch yet |
| **Task** | The task that made it configurable |

**Where the default values live.** Statutory values travel only in rule packs (`rule-packs/IN/`),
imported and activated in Ops under Settings › Rule packs; commercial and policy settings in the
configuration package `config-packages/default-choices.json`, imported under Customise ›
Packages. Both are drafts until a second person activates them.

### 14.1 Tax: TDS and TCS

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `tax.withholding.heads` | `ECOM_TDS`, `GST_TCS` | Shipped | Q-G2: TDS on payouts as an e-commerce operator, not contractor TDS (the 1961 Act's s.194C, 1%/2%) | CA | to confirm | TF-10 |
| `tax.tds.ecommerce.rate_bps` | 10 (0.1%) | 10, rule pack `IN-DEFAULTS-FY2026-27` | Income-tax Act 2025 s.393(1), Table Sl. 8(v) (ex s.194-O) | CA | to confirm | TF-10 |
| `tax.tds.ecommerce.no_pan_rate_bps` | 500 (5%) | 500, rule pack `IN-DEFAULTS-FY2026-27` | Income-tax Act 2025 s.397(2) (ex s.206AA(1A)) | CA | to confirm | TF-10 |
| `tax.tds.ecommerce.exemption_ceiling_paise` | 5,00,00,000 paise (₹5 lakh), individual or HUF with PAN | Same, rule pack `IN-DEFAULTS-FY2026-27` | Income-tax Act 2025 s.393(1), Table Sl. 8(v), its condition (ex s.194-O(4)) | CA | to confirm | TF-10 |
| `tax.tds.ecommerce.section_label` | `194-O` | `s.393(1) Table Sl. 8(v) (ex 194-O)`, rule pack `IN-DEFAULTS-FY2026-27` | Income-tax Act 2025, in force 1 April 2026 | CA | to confirm | TF-10 |
| `tax.withholding.act@head:ECOM_TDS` | `Income-tax Act, 1961` | `Income-tax Act, 2025`, rule pack `IN-DEFAULTS-FY2026-27` | Income-tax Act 2025, repealing the 1961 Act from tax year 2026-27 | CA | to confirm | TF-10 |

| `tax.tds.ecommerce.section_label` (shipped mapping) | `194-O` until 31 March 2026, then `s.393(1) Table Sl. 8(v) (ex 194-O)` (migration 0159) | Shipped | Income-tax Act 2025, in force 1 April 2026; the 1961 Act's label stays on earlier documents and a later dated row names it again | CA | to confirm | TC-02 |
| `tax.withholding.act@head:ECOM_TDS` (shipped mapping) | `Income-tax Act, 1961` until 31 March 2026, then `Income-tax Act, 2025` (0159) | Shipped | Income-tax Act 2025, repealing the 1961 Act from tax year 2026-27 | CA | to confirm | TC-02 |
| `tax.withholding.return_form@head:ECOM_TDS` | `TDS_26Q` until 31 March 2026, then `TDS_140` (0159) | Shipped | The quarterly TDS statement, Form 140 under the 2025 Act's rules (ex Form 26Q); the code reports group the head under | CA | to confirm | TC-02 |
| `tax.tds.ecommerce.return_form_label` | `Form 26Q` until 31 March 2026, then `Form 140` (0159) | Shipped, and in rule pack `IN-DEFAULTS-FY2026-27` | The quarterly TDS statement's name on Ops' tax report | CA | to confirm | TC-02 |
| `tax.tds.ecommerce.certificate_form_label` | `Form 16A` until 31 March 2026, then `Form 131` (0159) | Shipped, and in rule pack `IN-DEFAULTS-FY2026-27` | The payee's quarterly TDS certificate's name on Ops' tax report | CA | to confirm | TC-02 |

Since TC-02 the Income-tax Act 2025's mapping is the shipped one from 1 April 2026, so the default
rule pack's rows import unchanged; it stays as the record of Q-G2 and its golden cases. Switching
back to the 1961 Act's names is a dated, two-person row of the same keys. The Payments ledger
account `tds_194o_payable` keeps its chart name ("TDS under section 194-O payable"): chart accounts
are never renamed (payments-ledger.md §2), and the name is Finance's internal one.

### 14.2 Reviews and notifications

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `reviews.replies.enabled` | off | **on**, `default-choices.json` | Q13; a trader's response is allowed by IS 19000:2022 (online consumer reviews); replies moderated on the published review criteria | lawyer | to confirm | TF-10 |
| Review window | none | none | Q13; reviews.md Q1: unhappy late reviews are still taken (IS 19000) | owner | not a setting: no window is built, so none applies | TF-10 |
| External (Google) reviews shown | no | no | Q13; only verified reviews of orders placed here are shown (PRD §11, CCPA guidance on fake reviews) | lawyer | not a setting: showing them is not built | TF-10 |
| `comms.inbox.shown_days` | 180 | 180, `default-choices.json` | Q13: the notification centre's window; rows are kept for `privacy.retention.inbox_days` (366, DPDP Rules r.8(3)) | owner | confirmed (owner, 2026-10-31) | TF-10 |

### 14.4 Cash

The `tax.cash_receipts.*` settings (Income-tax Act 2025 s.186, ex s.269ST) stay registered with
the pricing module; nothing in this product applies them.

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| Cash paths into the platform | none | none | Customers pay through Payments' checkout or a bank transfer to a virtual account; no Ops screen marks a payment received in cash | owner | not a setting: no cash path is built | TC-02 |
| Seller Hub's counter (POS) cash tenders | not checked | not checked | A seller's own counter sale; the guard is not applied to POS bills yet (a bill rung offline is already printed when it syncs) | CA | not a setting: the counter has no check yet | TC-02 |

### 14.6 GST: e-invoicing and invoicing authority

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `tax.einvoice.applicable_from@state:<code>` | `none` (applies nowhere) | Shipped until the CA gives the date | E-invoicing applies once aggregate annual turnover in any financial year from 2017-18 exceeds ₹5 crore (CGST Rules r.48(4), Notification 10/2023-CT, from 1 August 2023); set the day it first applied, per registration | CA | to confirm | R3-18, TC-08 |
| `tax.einvoice.reporting_window_days` | 30 (0: no limit) | Shipped | GSTN advisory: from 1 April 2025 a taxpayer with aggregate annual turnover of ₹10 crore or more cannot report an invoice to the IRP more than 30 days after its date; Payments refuses such a document before the IRP does on its first attempt (`EINVOICE_WINDOW_PASSED`, on Finance's queue); a retry is sent, so a registration whose answer was lost is recovered. Turnover is the PAN's, so one value covers every registration; set 0 below ₹10 crore | CA | to confirm | TC-08 |
| `tax.einvoice.document_kinds` | adds `debit_note` to the platform's kinds (FG-05) | Shipped | A debit note is reported to the IRP as `DBN` (e-invoice schema INV-01) where the issuer's e-invoicing applies | CA | to confirm | FG-05 |
| `invoice.series.debit_note.prefix` | `DN` (a series per supplier GSTIN and financial year) | Shipped | r.46(b) and r.53(1A): a debit note is numbered in a consecutive series of its own, at most 16 characters | CA | to confirm | FG-05 |
| `tax.gstr1.b2cl_threshold_paise` | 10,000,000 (₹1,00,000) | Shipped | GSTR-1 Table 5 (B2C large): inter-state invoices to unregistered persons above ₹1 lakh (lowered from ₹2.5 lakh, Notification 12/2024-CT, from 1 August 2024) | CA | to confirm | FG-05 |
| `network.invoicing_authority.required` | off (an existing flow changes nothing) | **on**, set at launch in the settings console (a dated setting, which a configuration package may not carry), before sellers' first invoices | A tax invoice is the supplier's (CGST s.31, Rules r.46); the platform issues a seller's in its name only with its written authority. Off issues without it. On, a goods invoice in a seller's name waits until its owner accepts | lawyer | to confirm | TC-08 |
| `network.invoicing_authority.version` | `2026-11-v1` | Shipped | The version recorded with each acceptance (`YYYY-MM-vN`); a new text is a new version from the same start | lawyer | to confirm | TC-08 |
| `network.invoicing_authority.text` | A draft: the supplier authorises the platform to issue its tax invoices, credit notes and GST documents in its name and GSTIN at release, stays responsible for its tax, and may withdraw the authority in writing | Shipped draft | The authority itself; each acceptance records the text's SHA-256 and register row | lawyer | to confirm | TC-08 |
| `network.invoicing_authority.honour_earlier_versions` | off: a new version must be accepted before the next invoice in the seller's name | Shipped | Whether an acceptance of an earlier version still authorises once a new one is in force; on, Seller Hub still asks for the new one | lawyer | to confirm | TC-08 |
| Acceptance proof | the owner, signed in with OTP, ticks and accepts in Seller Hub; the record keeps the user, the time, the version, the text's SHA-256 and register row, and the request id; append-only, audited | Shipped | Written authority by electronic acceptance (IT Act 2000 s.10A) | lawyer | to confirm; not a setting: no IP address or device is kept (personal data), and no signed paper copy is uploaded | TC-08 |
| Sellers (goods invoices at dispatch, credit notes) | asked (FG-06): Commerce asks before a seller's goods invoice; credit and debit notes follow their invoice | asked | The same authority applies to invoices issued in a seller's name | lawyer | to confirm; not a setting | TC-08, FG-06 |
| `network.invoicing_authority.grace_until` | `none` | a day set when `required` goes on | Businesses already trading are still invoiced until this IST day; a withdrawal is never in grace (`seller-invoicing.md` §2.2) | lawyer | to confirm | FG-06 |
| `tax.einvoice.supplier_threshold_paise` | ₹5 crore (seeded by date from ₹500 crore in 2020) | Shipped | A supplier's own documents to a recipient with a GSTIN, issued on its behalf, get an IRN when its declared aggregate turnover band is above this (CGST Rules r.48(4), Notification 10/2023-CT); only a band edge | CA | to confirm | FG-06 |

### 14.8 Consumer protection: E-Commerce Amendment Rules 2026 (TC-01)

The amendment's text was not available to TC-01; the product plan's list is what was built
(`docs/design/consumer-protection-2026.md` Q1). Each value below is the lawyer's or the owner's.

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `brand.grievance_officer.designation`, `.phone` | `Grievance Officer`, the support line | Shipped until the owner names the officer | E-Commerce Rules 2020 r.4(4): the officer's name, designation and contact on the platform | owner | to confirm | TC-01 |
| `support.consumer_helpline.shown` | on | Shipped | Amendment Rules 2026: a hook to the National Consumer Helpline | lawyer | to confirm | TC-01 |
| `support.consumer_helpline.phone`, `.url`, `.commission_url` | `1915`, `https://consumerhelpline.gov.in`, `https://edaakhil.nic.in` | Shipped | The Government's helpline number and portals | lawyer | to confirm | TC-01 |
| Complaints NCH forwards (channel `nch`, docket required, a grievance) | as described | Shipped | NCH's convergence programme routes complaints to a company; it runs on the grievance deadlines | lawyer | to confirm; not a setting: a rule of the support desk | TC-01 |
| `compliance.dark_patterns.certificates` | none | **Owner** records each yearly certificate in the console (personal data: not carried by packages) | Guidelines for Prevention and Regulation of Dark Patterns 2023; the yearly self-audit (Amendment Rules 2026) | owner | to confirm the first certificate; lawyer the form | TC-01 |
| `compliance.dark_patterns.renew_months` | 12 | Shipped | A self-audit every year | lawyer | to confirm | TC-01 |
| The thirteen patterns and "what we do" on `/dark-patterns` | as written in `apps/web/src/lib/dark-patterns.tsx` | Shipped | The Guidelines' Annexure 1 | lawyer | to confirm; not a setting: page text, like the policies | TC-01 |
| `commerce.prior_price.basis` | `lowest_in_window` (`mrp`: the old struck MRP; `none`: MRP plain only) | Shipped | Amendment Rules 2026: a "prior price" shown is the lowest in the last 30 days; Dark Patterns Guidelines 2023 | lawyer | to confirm | TC-01 |
| `commerce.prior_price.window_days` | 30 | Shipped | As above. The reference is the lowest earlier price in the window (today's price left out, or it could never be above it); an offer younger than the window counts from its first price (design Q5) | lawyer | to confirm | TC-01 |
| Fee lines before payment (CP7) | every amount line by line before payment | Shipped | Amendment Rules 2026 (no bundling of unrelated fees); Dark Patterns Guidelines 2023 (drip pricing) | lawyer | to confirm; not a setting | TC-01 |
| `network.disclosure.require_care_contact` | off (existing parties and flows unchanged) | **on** (`config-packages/default-choices.json`) | Amendment Rules 2026: each seller's own customer-care contact collected (CP1; design Q3) | lawyer | to confirm | TC-01 |
| Udyam number shown when there is no GSTIN | optional field | Shipped | Amendment Rules 2026: name and GSTIN or MSME number before purchase (CP3; design Q4) | lawyer | to confirm; not a setting | TC-01 |
| Invoice party names in one class (`statutory-party`) | always | Shipped | Amendment Rules 2026: the seller's name at the platform's size (CP4) | lawyer | to confirm; not a setting | TC-01 |

### 14.11 Consent on SMS and WhatsApp (TC-05)

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `comms.consent.notice_version` | `channels-2026-11` | Shipped | The version of the words shown next to each SMS and WhatsApp choice, recorded with every choice made there (design Q3) | lawyer | to confirm the words | TC-05 |
| `comms.consent.phone_own_opt_in` | off (Identity's general marketing consent covers SMS and WhatsApp, its record the proof) | Shipped | TRAI TCCCPR 2018 (consent for promotional messages), WhatsApp business policy (opt-in before business-initiated messages): whether the general consent's words are enough (design Q1) | lawyer | to confirm | TC-05 |
| `comms.consent.stop_words` | `STOP`, `UNSUBSCRIBE` | Shipped | A number's reply stops offers to it on both phone channels (opt-out honoured across channels) | lawyer | to confirm | TC-05 |
| `comms.consent.start_words` | `START` | Shipped | A number's reply lifts its stop | lawyer | to confirm | TC-05 |
| Marketing on SMS and WhatsApp only with a stored opt-in | always | Shipped | Proof of consent kept (DPDP Act s.6(10): the platform proves the consent); opt-ins from before TC-05 have none and wait for a new one | lawyer | to confirm; not a setting | TC-05 |
| Transactional and lifecycle messages without an opt-in record | as shipped | Shipped | The number was given for orders and bookings; each can be switched off, recorded (design Q2) | lawyer | to confirm; not a setting | TC-05 |

### 14.12 Listing standards (FG-04)

The licences a service line needs of its vendors (TC-06) were the Projects product's; only the
BIS row applies here.

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `catalogue.bis.qco_categories` | cement (IS 269), steel bars (IS 1786), structural steel (IS 2062), wires and cables (IS 694), switches (IS 3854), plywood and boards (IS 303): ISI licence; LED lighting (IS 16102): CRS registration | Shipped | BIS Act 2016 s.16, s.17 and each Quality Control Order: goods under an Order carry the Standard Mark under a licence or registration (`bis-rera-listings.md` §7) | CA, lawyer | to confirm | FG-04 |

### 14.13 Intermediary Rules (FG-02)

An engineering reading of the IT (Intermediary Guidelines and Digital Media Ethics Code) Rules 2021,
not legal advice (`docs/design/intermediary-takedowns.md`).

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `support.deadlines.grievance.respond_hours` | 24 (cap 24; was 48) | Shipped | IT Rules 2021 r.3(2)(a): acknowledge a grievance within 24 hours, stricter than the E-Commerce Rules 2020 r.4(5)'s 48 | lawyer | to confirm | FG-02 |
| `support.deadlines.grievance.resolve_days` | 15 (cap 15; was 30) | Shipped | IT Rules 2021 r.3(2)(a): resolve within 15 days, stricter than r.4(5)'s one month | lawyer | to confirm | FG-02 |
| `takedowns.deadlines.order_hours` | 36 (cap 36) | Shipped | r.3(1)(d): remove or disable within 36 hours of actual knowledge, by a court's order or a notice from the appropriate Government or its agency | lawyer | to confirm | FG-02 |
| `takedowns.deadlines.complaint_hours` | 24 (cap 24) | Shipped | r.3(2)(b): content exposing a person's private area, nudity, a sexual act, or impersonation (morphed images included), removed within 24 hours of their complaint | lawyer | to confirm | FG-02 |
| `takedowns.evidence.retain_days` | 180 (at least 180) | Shipped | r.3(1)(g): removed content and its records preserved 180 days, longer when a court or agency asks; then the requester and the copy are erased (DPDP storage limitation) | lawyer | to confirm | FG-02 |
| Where orders and urgent complaints are sent | the Grievance Officer's email (`brand.grievance_officer.email`), stated on `/support#takedowns` | Shipped until the owner names the officer (and, if one is needed, a nodal contact) | r.3(2)(a), r.3(2)(c) | owner, lawyer | to confirm | FG-02 |

### 14.14 Personal-data breaches and adults only (FG-07)

An engineering reading of the DPDP Act 2023 and the DPDP Rules 2025, not legal advice
(`docs/design/dpdp-loose-ends.md`). The duties apply from 13 May 2027.

| Key | Shipped | Default | Legal basis or reason | Confirms | Status | Task |
|---|---|---|---|---|---|---|
| `breaches.clocks.board_intimation_hours` | 24 (1 to 72) | Shipped | Rules 2025 r.7(2)(a): an intimation to the Board "without delay"; 24 hours is a working reading | lawyer | to confirm | FG-07 |
| `breaches.clocks.board_report_hours` | 72 (cap 72) | Shipped | r.7(2)(b): the detailed report within 72 hours of becoming aware, or longer as the Board allows in writing (recorded on the breach) | lawyer | to confirm | FG-07 |
| `breaches.clocks.principal_notice_hours` | 72 (1 to 168) | Shipped | Act s.8(6), r.7(1): each affected data principal told "without delay"; 72 hours is a working reading | lawyer | to confirm | FG-07 |
| A notice may be recorded as not owed, with counsel's reason | always | Shipped | Before 13 May 2027, or when an incident is not a personal-data breach, counsel may decide no notice is owed (design D9) | lawyer | to confirm; not a setting | FG-07 |
| Adults only, by a declaration at account creation | a checkbox, no date of birth, no parental-consent path | Shipped | r.10: verifiable parental consent before processing a child's data; the platform declines children instead (design D1, D2) | lawyer | to confirm; not a setting | FG-07 |
| Breach records kept | indefinitely | Shipped | The Board may ask later; counsel to set a retention (design D12) | lawyer | to confirm; not a setting | FG-07 |
