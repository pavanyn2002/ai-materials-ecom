# {Brand} — Product Requirements Document (PRD)

| | |
|---|---|
| **Status** | Draft v1.0 — reference for the build |
| **Date** | 2026-10-12 |
| **Product name** | `{Brand}` is a placeholder. The name, logo, colours, domains and sender names are configuration (see §13.3), not code |
| **Hosting** | AWS, region `ap-south-1` (Mumbai) |
| **Scope** | Release 1 (MVP) and Release 2 (beyond MVP) in detail; Release 3 outlined |
| **Inputs** | The product direction agreed in conversation |

**Release tags used throughout:** **R1** = MVP launch · **R2** = beyond MVP (in scope for this build) · **R3** = later / scale.

---

## Contents

1. [Vision and positioning](#1-vision-and-positioning)
2. [Goals and success metrics](#2-goals-and-success-metrics)
3. [Users, pain points and what we do about them](#3-users-pain-points-and-what-we-do-about-them)
4. [The applications](#4-the-applications)
5. [Storefront: materials e-commerce](#5-storefront-materials-e-commerce)
6. [Services: home projects](#6-services-home-projects)
7. [{Brand} Pro: vendors, contractors, designers](#7-brand-pro-vendors-contractors-designers)
8. [{Brand} Seller Hub: material suppliers](#8-brand-seller-hub-material-suppliers)
9. [{Brand} Ops: internal console](#9-brand-ops-internal-console)
10. [Templates and productivity system](#10-templates-and-productivity-system)
11. [Vendor and supplier acquisition](#11-vendor-and-supplier-acquisition)
12. [Business model](#12-business-model)
13. [Experience design and brand customisation](#13-experience-design-and-brand-customisation)
14. [Platform architecture](#14-platform-architecture)
15. [AWS deployment](#15-aws-deployment)
16. [Non-functional requirements](#16-non-functional-requirements)
17. [Third-party services (buy, don't build)](#17-third-party-services-buy-dont-build)
18. [Release plan](#18-release-plan)
19. [Out of scope](#19-out-of-scope)
20. [Risks, assumptions and open decisions](#20-risks-assumptions-and-open-decisions)

---

## 1. Vision and positioning

**One platform to plan, buy and build a home.**

{Brand} combines three businesses in one platform:

1. **A materials store** — a curated online store for surfaces and building materials (tiles, laminates, plywood, flooring, wallpaper, sanitaryware, lighting, hardware, paint), with samples, visualisation, trade pricing and delivery to site. Modelled on the "Material Depot" category.
2. **A home-projects marketplace** — homeowners get verified professionals, comparable quotes, and escrow-protected milestones from inspection to handover and warranty.
3. **A business toolkit for the trade** — contractors, interior designers and suppliers run their business on {Brand}: quotes, invoices, payments, orders, inventory. It is useful even for work that does not come from {Brand}, which is how we acquire them.

**The flywheel**

```
 Content & SEO ──▶ Homeowners & designers ──▶ Projects ──▶ Vendors earn
       ▲                     │                    │              │
       │                     ▼                    ▼              ▼
  Reviews &          Materials orders ◀── Installation ◀── Vendors buy materials
  portfolios               │                 services         at trade prices
       ▲                     ▼                                     │
       └──────────── Suppliers grow ◀──────────────────────────────┘
```

Every materials order can attach an installation service; every project generates a materials basket; every vendor is also a materials buyer. Each side makes the others more valuable.

**Positioning statements**
- *Homeowner:* "See it, price it, buy it, get it installed — with your money protected until the work is done."
- *Designer / architect:* "Every material you specify, at trade price, with samples, client boards and one order."
- *Contractor:* "Win better jobs, quote in minutes, get paid on time, and buy materials cheaper."
- *Supplier:* "A storefront, orders and payments without chasing anyone."

---

## 2. Goals and success metrics

| Goal | Metric | Notes |
|---|---|---|
| Grow transacting customers | Monthly transacting customers; repeat-purchase rate | North star: **monthly GMV (materials + services)** |
| Convert demand efficiently | Lead → inspection → contract conversion; median first-response time | Response time target: under 15 minutes in business hours |
| Make projects succeed | On-time milestone %; dispute rate; NPS at handover | |
| Make the store work | Search → add-to-cart rate; checkout conversion; sample → order conversion; return rate | |
| Make the trade successful | Active Pro accounts (weekly); quotes sent per vendor; vendor payout time | Payout target: within 2 working days of approval |
| Make suppliers successful | Active sellers; order acceptance time; fulfilment SLA %; catalogue completeness | |
| Run lean | Tickets per 100 orders; cost to serve; % of orders with zero human touch | |
| Be trustworthy | Zero fabricated data; payment reconciliation breaks = 0; security incidents | |

Targets are to be set by the business after the first 90 days of baseline data.

---

## 3. Users, pain points and what we do about them

### 3.1 Homeowner

| Pain point | What {Brand} does | Release |
|---|---|---|
| "I don't know what this will cost." | Instant cost estimators per service and room; price guides; material quantity calculators (tiles, paint, wallpaper, flooring) | R1 |
| "Too many options; I can't visualise it." | Curated collections by style and room; save to moodboards; room visualiser (place a tile/laminate on a room photo or preset room) | R1 collections · R2 visualiser |
| "I want to see and feel it first." | Order samples (sample box, fee adjustable against the order) | R2 |
| "Every vendor quotes differently." | Standardised quotes on {Brand} templates; side-by-side comparison with plain-language differences | R1 |
| "Can I trust this vendor?" | Verified GST/KYC, real completed-job count, on-time %, verified reviews with photos — no invented scores | R1 |
| "What if they take the money and vanish?" | Milestone escrow: money is held and released only when I approve the work | R1 |
| "I never know what's happening." | Project home with one "next action" card, timeline, photos from site, single chat thread | R1 |
| "Coordinating materials and the contractor is chaos." | Project materials list linked to the store; delivery scheduled to the project address and stage | R2 |
| "After handover, nobody picks up the phone." | Warranty wallet (every product and service warranty in one place); one-tap service request; AMC plans | R2 |
| "It's a big expense." | EMI / financing at checkout and for projects (via lending partners) | R2 |

### 3.2 Interior designer / architect (trade buyer and specifier)

| Pain point | What {Brand} does | Release |
|---|---|---|
| Sourcing from 15 suppliers, 15 price lists | One catalogue, trade pricing tiers, stock visibility | R1 |
| Samples take days and cost money | Trade sample programme, next-day sample delivery in metro cities | R2 |
| Presenting options to clients | Shareable client boards (moodboard + specs + prices, with or without margin); client approves items online | R2 |
| Turning a design into a BOQ | Board → BOQ → cart in one click; BOQ upload (Excel) with automatic product matching | R2 |
| Margin and commissions are opaque | Trade discount shown transparently; optional client-facing price with designer margin; monthly trade statement | R2 |
| Orders across many sites/clients | Orders grouped by client project; deliver-to-site; reorder | R1 |
| Finding reliable installers | Book {Brand}-verified installers for the items ordered | R2 |

### 3.3 Service vendor / contractor

| Pain point | What {Brand} does | Release |
|---|---|---|
| Inconsistent leads | Matched project leads by service, area, capacity and real performance; clear accept/decline with job details and photos | R1 |
| Quoting takes hours | Quote templates by service, room and tier; personal rate library; duplicate-and-edit; quote from site measurements; AI-drafted quote from photos and notes, always editable | R1 templates · R2 AI draft |
| Customers delay payment | Escrow milestones; release on approval; payout within 2 working days; payment links for off-platform clients | R1 |
| Buying materials eats margin and time | Trade prices, credit line, delivery to site at the right stage, reorder from past jobs | R2 |
| Running the site and team | Daily site diary (photos, notes), task checklist per milestone, crew assignment, attendance | R2 |
| GST invoices and paperwork | Auto GST invoices, receipts, statements; contract generated from the accepted quote | R1 |
| Disputes become word-against-word | Time-stamped photo proof, approvals and chat history attached to each milestone | R1 |
| No online presence | Free portfolio page with verified reviews; shareable profile link; style-tagged portfolio | R1 page · R2 style tags |
| Cash-flow gaps | Working-capital credit for materials (lending partner) | R3 |

### 3.4 Material supplier / seller

| Pain point | What {Brand} does | Release |
|---|---|---|
| Listing a catalogue is laborious | Bulk upload (Excel/CSV templates), AI extraction of specs from brochures and photos, match to the canonical catalogue | R1 upload · R2 AI extraction |
| Stock goes out of sync | Inventory sync via file, API, or the built-in POS; low-stock alerts | R1 file · R2 POS/API |
| Chasing payments; credit risk | {Brand} collects from the buyer and pays out on a fixed schedule | R1 |
| Logistics | Pickup booked automatically on order acceptance; delivery tracking | R1 |
| Walk-in customers need billing too | Free POS with GST billing, offline-capable | R2 |
| No visibility of demand | Demand insights: searches, add-to-carts, lost sales by SKU and area | R2 |
| Brand chains (manufacturer → distributor → dealer) | Supply-chain roles and upstream ordering | R3 |

### 3.5 Internal teams

| Team | Pain point | What {Brand} Ops does | Release |
|---|---|---|---|
| Sales / presales | Leads in five places; slow first response | One lead inbox (web, WhatsApp, calls, ads, referrals); auto-assignment; scripts and message templates; SLA timers | R1 |
| Relationship / project managers | Status lives in people's heads | Project board by stage with exceptions (delays, stuck milestones, disputes) first | R1 |
| Field staff (inspectors, supervisors) | Paper checklists, photos on personal phones | Field mode: inspection, QC, snag and handover checklists with offline photos | R1 inspection · R2 QC/snag/handover |
| Catalogue / merchandising | Messy supplier data | Moderation queue, AI-assisted attribute normalisation, collections and merchandising tools | R1 |
| Finance | Manual reconciliation; offline payments | Payment verification queue, payouts, refunds, daily reconciliation, accounting export | R1 |
| Support | No ticketing; no context | Tickets linked to the order/project/payment with full timeline; macros; SLAs; escalations | R1 |
| Marketing | Attribution unknown | Lead-source and campaign attribution; referral programme; promotion tools | R1 attribution · R2 referrals/promos |
| Leadership | No reliable numbers | KPI dashboards on a single warehouse | R1 |

---

## 4. The applications

Five applications plus a field mode. One account works across all of them; a person can belong to several organisations (e.g. a homeowner who is also a contractor) and switch context.

| # | Application | Users | Purpose | Form factor |
|---|---|---|---|---|
| 1 | **{Brand}** — website, store and customer app | Homeowners, guest shoppers, trade buyers browsing | Public site (services, ideas/content, SEO), **materials storefront**, and the logged-in customer area for orders, projects, warranty and support | Responsive web + installable PWA (R1); native Android/iOS (R3) |
| 2 | **{Brand} Pro** | Contractors, service vendors, interior designers, architects | Business toolkit: leads, quotes, jobs, milestones, payouts, trade buying, client boards | Mobile-first PWA (R1); native (R3) |
| 3 | **{Brand} Seller Hub** | Material suppliers, dealers, distributors | Catalogue, inventory, orders, payouts, POS, insights | Web (R1); tablet POS (R2) |
| 4 | **{Brand} Ops** | All staff | Internal console: CRM, presales, projects, vendors, catalogue, orders, finance, support, marketing, admin | Web |
| 5 | **Field mode** (part of Ops) | Inspectors, site supervisors, RMs | Inspections, QC, snag lists, handovers, photo evidence, offline | Mobile PWA |

**Not separate applications (become features):** quote comparison, taste/style quiz, WhatsApp bot (a channel), content/community (a section of the website), logistics booking (part of checkout and projects). **External:** drivers and dispatch belong to a logistics partner, chosen at procurement, integrated through the Logistics service.

---

## 5. Storefront: materials e-commerce

### 5.1 Catalogue and discovery

| Requirement | Release |
|---|---|
| Category tree: tiles, laminates & veneers, plywood & boards, flooring, wallpaper, louvers & panels, sanitaryware, faucets, kitchen & hardware, lighting, paints, adhesives & tools | R1 |
| Canonical product + variants (size, finish, thickness, colour) with multiple seller offers; buy box picks the best offer by price, stock, delivery time and seller rating | R1 |
| Fast search with typo tolerance, synonyms (e.g. "ply" = plywood), filters (size, finish, price, brand, colour, room, stock, delivery date) | R1 |
| Rich product page: gallery and zoom, real-life room photos, full specs, coverage per box, warranty, care, downloadable spec sheet | R1 |
| Quantity calculators (area → boxes with wastage %, paint coverage, wallpaper rolls) | R1 |
| Curated collections by style and room; "complete the look" and frequently-bought-together | R1 curated · R2 automated |
| Compare up to 4 products | R1 |
| Moodboards (save, organise, share) | R1 |
| Room visualiser: preset rooms and own-photo upload | R2 (preset) · R3 (own photo, AR) |
| Visual search: upload a photo, find similar products | R2 |
| Style quiz (2-minute swipe) that personalises collections and home feed | R2 |
| Reviews with photos, verified-purchase only | R1 |

### 5.2 Buying

| Requirement | Release |
|---|---|
| Guest browsing; OTP login at checkout | R1 |
| Cart priced on the server: offer price, trade tier, promotions, GST, freight | R1 |
| Delivery-date promise per item by pincode; split shipments by seller shown clearly | R1 |
| Freight quote and delivery slot; deliver to site with contact person and floor details | R1 |
| Payment: UPI, cards, net banking, wallet; COD for small orders (configurable) | R1 |
| EMI / pay-later via partners | R2 |
| **Samples:** order up to N samples; sample fee credited against a later order | R2 |
| **Request for quote** for bulk/project quantities: suppliers bid, buyer accepts | R2 |
| **BOQ upload** (Excel) → automatic product matching → editable cart | R2 |
| Add installation to eligible items (books a verified installer; becomes a mini-project) | R2 |
| GST invoice with buyer GSTIN for business purchases | R1 |
| Promotions: coupon codes, automatic discounts, bank offers, first-order offer | R2 |
| Saved addresses and projects; reorder; recurring orders for trade | R1 reorder · R2 recurring |

### 5.3 After purchase

| Requirement | Release |
|---|---|
| Order tracking with live delivery status and proof of delivery | R1 |
| Cancellation before dispatch; returns and replacements with photo evidence and pickup | R1 |
| Damage/shortage claims at delivery (photo + doorstep acceptance) | R1 |
| Refunds to source or wallet, with timelines shown | R1 |
| Warranty registration of purchased items into the warranty wallet | R2 |

### 5.4 Trade accounts (designers, architects, contractors)

| Requirement | Release |
|---|---|
| Trade sign-up with GST/business verification; trade price tiers by volume | R1 |
| Client boards with optional margin, client approval links, and convert-to-order | R2 |
| Orders grouped by client/project; monthly trade statement | R2 |
| Credit terms (approved accounts, via lending partner or own limits) | R2 |
| Referral and loyalty: trade points redeemable against orders | R2 |

---

## 6. Services: home projects

### 6.1 Customer journey

| Step | Requirement | Release |
|---|---|---|
| Discover | Service pages with price guides, project galleries, estimators | R1 |
| Request | 3–5 question guided request; optional style quiz for interiors; photos; address; budget and timeline | R1 |
| Consult | Book a call or video consult with an advisor (slot picker) | R1 |
| Inspect | Book a site inspection; inspection report with measurements and photos in the app | R1 |
| Match | System shortlists 2–3 verified vendors (service, area, capacity, performance, style); ops confirms | R1 |
| Quote | Vendors quote on standard templates; **side-by-side comparison** with highlighted differences and an AI summary | R1 compare · R2 AI summary |
| Contract | Generated from the accepted quote; e-signed by both parties; payment schedule = milestones | R1 |
| Deliver | Fund each milestone (escrow hold) → vendor executes with daily photo updates → customer approves (or raises an issue) → release | R1 |
| Materials | Project materials list from the quote; buy from the store; delivery per milestone | R2 |
| Change | Change requests with price impact and re-approval | R1 |
| Handover | Handover checklist, snag list with fix tracking, final sign-off | R2 |
| Aftersales | Warranty wallet; service requests; AMC plans; review and referral prompts | R2 |
| Support | Raise an issue from any step; disputes freeze the related escrow amount | R1 |

### 6.2 Rules

- **Escrow:** customer funds a milestone before work starts; funds are held in the ledger; release requires customer approval or auto-release after N days without objection (N configurable, default 7) unless a dispute is open.
- **Commission and fees** are configured per service and computed on the server; customers see the total first and a breakdown on demand.
- **Vendor matching** uses verifiable data only (completed jobs, on-time %, reviews, response time, capacity, distance).
- **Who selects the vendor** — customer choice from a shortlist (default), confirmed by ops. *(Open decision D3.)*

---

## 7. {Brand} Pro: vendors, contractors, designers

### 7.1 Home: "Today"

One screen with what needs doing now: new leads, site visits today, quotes due, milestones to complete, approvals pending, money incoming this week, materials deliveries due.

### 7.2 Modules

| Module | Requirements | Release |
|---|---|---|
| **Leads & jobs** | Job feed with scope, photos, budget, distance; accept/decline with reason; site-visit scheduling | R1 |
| **Quotes** | Templates (service × room × tier); personal rate library; line items by room; duplicate-and-edit; live totals computed by the server; send, revise, version history | R1 |
| | AI draft from site photos, measurements and voice notes (always editable, never auto-sent) | R2 |
| **Projects** | Milestone checklist, photo proof, daily site diary, crew assignment, change requests | R1 checklist/proof · R2 diary/crew |
| **Money** | Escrow status per milestone, payouts and statements, GST invoices, payment links for off-platform clients | R1 |
| **Materials** | Trade catalogue, buy for a job, deliver-to-site by milestone, reorder, credit line | R2 |
| **Client boards** (designers) | Moodboards + specs + prices, margin control, client approval, convert to order | R2 |
| **Profile & reputation** | Public portfolio page, verified reviews, certifications, service areas, capacity | R1 |
| **Team** | Invite staff with roles (owner, estimator, site supervisor, accountant) | R2 |
| **Off-platform work** | Use quotes, invoices and payment links for clients not from {Brand} (acquisition hook, §11) | R2 |
| **Learning** | Short courses and {Brand} Certified badges (installation standards, platform usage) | R3 |

---

## 8. {Brand} Seller Hub: material suppliers

| Module | Requirements | Release |
|---|---|---|
| **Onboarding** | Self-serve sign-up, GST/KYC verification, bank account, pickup addresses, category approval | R1 |
| **Catalogue** | Bulk upload templates per category; image upload; match to canonical products or propose new ones; listing-quality score with fix suggestions | R1 |
| | AI extraction of specs from brochures/photos; auto-translation of seller jargon to standard attributes | R2 |
| **Inventory & pricing** | Stock and price by variant and location; bulk edit; low-stock alerts; file sync | R1 |
| | API and Tally/ERP connectors; built-in POS keeps stock in sync | R2 |
| **Orders** | Accept/reject within SLA; pick list and packing slip; pickup auto-booked; delivery tracking | R1 |
| **RFQs** | Receive bulk RFQs, bid, win | R2 |
| **Returns & claims** | Return requests with evidence; accept/dispute | R1 |
| **Payouts** | Settlement schedule, statements, deductions explained (commission, fees, returns), GST reports | R1 |
| **POS** | Walk-in billing (cash, UPI, card, credit), GST invoices, offline mode | R2 |
| **Insights** | Views, searches, conversion, lost sales, price competitiveness by SKU and area | R2 |
| **Promotions** | Seller-funded discounts and sponsored placement | R3 |
| **Supply chain** | Manufacturer → distributor → dealer roles and upstream ordering | R3 |

---

## 9. {Brand} Ops: internal console

Work-queue design: each team opens the console to a list of things that need action, sorted by SLA risk. Every action is permission-checked on the server and written to the audit log.

| Module | Requirements | Release |
|---|---|---|
| **Lead inbox (CRM)** | All channels in one inbox (web, WhatsApp, calls, Meta/Google ads, referrals, walk-ins); dedupe by verified phone; auto-assignment rules; SLA timers; message and call scripts; follow-up reminders; pipeline view | R1 |
| **Presales** | Qualification forms, consult booking, inspection scheduling, brief and scope building, quote review | R1 |
| **Projects** | Board by stage; exceptions first (delays, stuck milestones, disputes, unhappy customers); vendor assignment; change-request approvals | R1 |
| **Vendors & sellers** | Application queue, verification, performance, warnings and suspensions | R1 |
| **Catalogue & merchandising** | Listing moderation, attribute normalisation, canonical product management, collections, homepage and category merchandising | R1 |
| **Orders** | Order exceptions (late, failed delivery, damage), manual interventions, cancellations | R1 |
| **Finance** | Offline payment verification, payouts, refunds, holds and releases, daily reconciliation, accounting export | R1 |
| **Support desk** | Tickets from every channel linked to customer/order/project/payment; macros; SLAs; escalations; dispute handling with escrow freeze; CSAT | R1 |
| **Aftersales** | Warranty claims, service requests, AMC schedules | R2 |
| **Marketing** | Attribution dashboards, promotions and coupons, referral programme, content publishing (headless CMS) | R1 attribution/CMS · R2 promos/referrals |
| **Field mode** | Inspection (R1), QC, snag and handover checklists (R2); offline photos; signatures | R1/R2 |
| **Admin** | Staff, roles and permissions, departments, configuration (fees, SLAs, templates), audit log | R1 |
| **Reporting** | KPI dashboards from the warehouse (§2) | R1 |

---

## 10. Templates and productivity system

Templates are a platform capability, not per-feature hacks: versioned, owned (platform / organisation / personal), shareable within an organisation, and usable from web and mobile.

| Template type | Used by | Example | Release |
|---|---|---|---|
| **Quote templates** | Vendors, ops | "2BHK modular kitchen — Mid tier" with rooms, line items, units, default rates | R1 |
| **Rate library** | Vendors, ops | Personal and platform rate cards per work item and city | R1 |
| **Project plan templates** | Ops, vendors | Milestone breakdown and payment schedule per service type | R1 |
| **Contract templates** | Ops (legal) | Per service, with clauses filled from the accepted quote | R1 |
| **Checklist templates** | Field staff, vendors | Inspection, QC per milestone, snag, handover | R1 inspection · R2 others |
| **Message templates** | Sales, support, system | WhatsApp/email/SMS for each lifecycle event; quick replies in the inbox | R1 |
| **Support macros** | Support | Canned resolutions with linked actions (refund, reschedule, escalate) | R1 |
| **Catalogue upload templates** | Sellers | Per-category spreadsheet with required attributes and validation | R1 |
| **BOQ templates** | Designers, contractors | Room-wise BOQs that convert to carts | R2 |
| **Moodboard / client-board templates** | Designers, homeowners | Style starters per room | R2 |
| **Saved filters and views** | Everyone | "My overdue follow-ups", "Orders at risk today" | R1 |

**Other productivity features**
- Global search (people, orders, projects, products) and keyboard shortcuts in Ops (R1).
- Bulk actions: assign, approve, export, price updates (R1).
- Smart defaults: pre-fill from the last similar job/order; reorder (R1).
- Duplicate anything: quote, project plan, board, order (R1).
- AI assists that save typing, never decide: quote drafts, listing attribute extraction, ticket summaries, lead summaries — always editable and labelled (R2).
- Offline capture for field and site work with background sync (R1 photos · R2 full checklists).
- Notifications that deep-link to the exact screen and action (R1).

---

## 11. Vendor and supplier acquisition

The strategy: **give the trade tools they need for all their work, then give them demand and better material prices.** Tools bring them in; leads and savings keep them.

| # | Lever | What it is | Who it attracts | Release |
|---|---|---|---|---|
| 1 | **Free business toolkit** | Quotes, GST invoices, payment links and a client list for *any* client, not only {Brand} leads | Contractors, small firms | R2 |
| 2 | **Trade prices on materials** | Contractors and designers save on every purchase; the store becomes their default supplier | Contractors, designers, architects | R1 |
| 3 | **Free storefront + POS for suppliers** | Online catalogue, orders, payouts and walk-in billing at no fixed cost | Dealers, distributors | R1 storefront · R2 POS |
| 4 | **Guaranteed lead trial** | New verified vendors get a set number of matched leads in their first 60 days | Service vendors | R1 |
| 5 | **Fast, reliable payouts** | Escrow-backed payment within 2 working days of approval | All vendors | R1 |
| 6 | **Portfolio page + verified reviews** | A shareable profile that wins work off-platform too | Vendors, designers | R1 |
| 7 | **Supplier-led onboarding** | Suppliers invite the contractors who already buy from them (they get better tracking; contractors get trade prices) | Contractors via suppliers | R2 |
| 8 | **Installer jobs from store orders** | Every material order with installation creates a paid job | Installers, small contractors | R2 |
| 9 | **Vendor referral rewards** | Vendors earn credit for referring vendors who complete their first job | Vendors | R2 |
| 10 | **Working-capital credit** | Material credit via lending partners, based on platform history | Contractors | R3 |
| 11 | **Certification & training** | "{Brand} Certified" installation standards; badges raise ranking | Vendors | R3 |
| 12 | **Trade community & events** | Content for pros, product launches, experience-centre events, associations | Designers, contractors | R2 |
| 13 | **WhatsApp onboarding** | Start sign-up and upload documents over WhatsApp | All | R2 |

**Acquisition funnel to measure:** visit → sign-up → verified → first activity (lead accepted / listing live) → first transaction → monthly active.

---

## 12. Business model

| Revenue line | Mechanism | Release |
|---|---|---|
| Materials margin / commission | Commission on seller offers (marketplace) or margin on own inventory (decision D6) | R1 |
| Services commission | Percentage of project value, taken at each milestone release | R1 |
| Platform/convenience fee | Configurable fee per order/milestone, shown upfront | R1 |
| Delivery fees | Freight charged at cost or with margin | R1 |
| Sample fees | Paid samples, credited against later orders | R2 |
| Installation services | Commission on installation jobs attached to orders | R2 |
| Pro subscription (optional) | Free tier for the toolkit; paid tier for team seats, advanced templates, priority leads | R3 |
| Financing referral | Fees from lending partners for EMI/credit | R2–R3 |
| Sponsored placement | Seller-funded promotion in search and collections, clearly labelled | R3 |

All fee formulas are configuration in the Catalogue & Pricing service and are computed on the server.

---

## 13. Experience design and brand customisation

### 13.1 Principles

1. **One primary action per screen.** Every home screen answers "what do I need to do next?"
2. **Price and money first, detail on demand.** Totals before breakdowns; escrow status in plain words ("₹40,000 held for Milestone 2 — released when you approve").
3. **Visual commerce.** Large, real imagery; room context; consistent product photography standards enforced in listing quality.
4. **Progressive disclosure.** Start a project in 3–5 questions; ask more only when needed.
5. **Mobile-first, fast on 4G.** LCP under 2.5 s on mid-range Android; offline where work happens on site.
6. **Plain language.** No internal jargon (no "EOI", "vault", "pre-milestone"); consistent status words everywhere.
7. **Trust by evidence.** Only real numbers; label AI-generated text; show who verified what.
8. **Designed states.** Every empty, loading, error and success state is designed, with a next step.
9. **Accessible.** WCAG 2.1 AA; touch targets ≥ 44 px; works with screen readers; respects reduced motion.
10. **Languages.** English at launch; Hindi and Kannada in R3 with professional translation; Indian number formatting (lakh/crore) from R1.

### 13.2 Design system

- One component library and token set for all five applications (colours, type scale, spacing, radius, elevation, motion).
- Product-specific patterns: product card, offer/buy box, quote line editor, milestone card, escrow status, timeline, checklist item, work-queue row with SLA badge.
- Light theme at launch; dark theme in Ops (R2).

### 13.3 Brand customisation (name to be decided)

The name and brand are **configuration, not code**:

| Configurable | Where |
|---|---|
| Product names (`{Brand}`, `{Brand} Pro`, `{Brand} Seller Hub`, `{Brand} Ops`) | `brand.config` (single source, read at build and runtime) |
| Logo, favicon, app icons, splash | Brand asset bucket, referenced by config |
| Colours, typography | Design tokens package; regenerate themes from a few seed values |
| Domains and sub-domains | Infrastructure config (Route 53, CloudFront, certificates) |
| Email sender, WhatsApp sender name and templates | Communications config (SES identity, WhatsApp provider profile) |
| Legal entity name, GSTIN, addresses on invoices | Finance config |
| Copy and tone | Content strings file / CMS |

Acceptance criterion: renaming the product requires no code change, only config, assets and a redeploy.

---

## 14. Platform architecture

### 14.1 Domain services

Each service owns its data and exposes a typed API and events. No service reads or writes another's tables.

| Service | Owns |
|---|---|
| **Identity & Accounts** | OTP login, sessions, users, organisations and memberships, staff SSO, roles/permissions, addresses |
| **CRM & Leads** | Leads, sources/attribution, assignment, activities, SLAs, pipeline |
| **Catalogue** | Canonical products, variants, attributes, categories, services and work items, collections |
| **Search** | Product and content search index, ranking, synonyms |
| **Pricing & Promotions** | Offer pricing, trade tiers, promotions, fees, commissions, taxes, quote totals, market-rate intelligence |
| **Commerce** | Carts, orders, offers/inventory, samples, RFQs, returns |
| **Projects** | Requests, inspections, quotes, contracts, milestones, change requests, handover, snags |
| **Vendor & Seller Network** | Applications, verification, capabilities, coverage, capacity, performance, payout accounts |
| **Payments & Ledger** | Double-entry ledger, wallet, escrow holds/releases, payments, payouts, refunds, invoices, reconciliation |
| **Logistics** | Freight quotes, bookings, tracking, proof of delivery (wraps the logistics partner and other carriers) |
| **Support & Aftersales** | Tickets, disputes, warranties, service requests, AMC |
| **Communications** | Notifications, templates, preferences, conversation inbox, channel adapters (WhatsApp, email, SMS, voice, push) |
| **Scheduling** | Availability, consults, site visits, slots |
| **Documents & Media** | PDFs, images, file storage, e-sign orchestration |
| **Templates** | Versioned templates of every type in §10 |
| **Growth** | Referrals, loyalty/trade points, style profiles, recommendations |
| **Analytics** | Event pipeline, warehouse, KPI models |
| **AI Gateway** | Provider routing, prompts, quotas, safety, logging (shared utility) |

### 14.2 Deployment units

Domain boundaries are strict from day one; deployment starts consolidated and splits only for a measured reason (scale, security, team ownership).

| Deployable | Contains | Why separate |
|---|---|---|
| `core-api` | CRM, Catalogue, Pricing, Commerce, Projects, Vendor Network, Logistics, Support, Scheduling, Templates, Growth (as modules) | One team-friendly unit with strict module boundaries |
| `payments` | Payments & Ledger | Security perimeter, audit, least-privilege access to money |
| `identity` | Identity & Accounts | Every app depends on it; separate scaling and security |
| `comms` | Communications (+ workers) | High-volume async; flaky external providers |
| `search` | Search indexer + query API | Different scaling profile; rebuildable from events |
| `workers` | Outbox consumers: notifications, AI jobs, PDFs, projections, reconciliation | Background load isolated from APIs |
| Web apps | Storefront/customer, Pro, Seller Hub, Ops | Independent release cycles |

Services communicate synchronously via typed internal APIs and asynchronously via events from a transactional outbox.

### 14.3 Engineering rules (non-negotiable)

1. Server-side, deny-by-default authorization on every endpoint, with a CI test that fails any unprotected route.
2. Money in integer paise (`Money` type); every movement is a ledger entry with an idempotency key; the server computes every amount; prices are snapshotted on quotes and orders.
3. One owner per aggregate with an explicit state machine and audit trail.
4. OpenAPI-first contracts with generated clients and contract tests.
5. Side effects through the outbox and queue with retries and dead-letter queues.
6. No fabricated data in production; AI output labelled.
7. No secrets in code or git; per-environment credentials in Secrets Manager.
8. CI gates: tests, type checks, lint, secret scan, dependency scan, contract tests; coverage required on money, auth and state machines.

**Stack:** TypeScript (NestJS or Fastify), PostgreSQL (schema per service), Redis, Next.js (App Router), React Query, Drizzle or Prisma, Terraform. Python allowed for ML workers only.

---

## 15. AWS deployment

### 15.1 Topology

```
 Users ─▶ Route 53 ─▶ CloudFront (+ AWS WAF, Shield Standard)
                         ├─▶ S3 (static assets, public images via signed/cached URLs)
                         ├─▶ Web apps (Next.js on ECS Fargate, or Amplify Hosting)
                         └─▶ ALB ─▶ ECS Fargate services: identity · core-api · payments · comms · search-api
                                         │
            ┌────────────────────────────┼──────────────────────────────┐
     RDS PostgreSQL (Multi-AZ,     ElastiCache Redis         Amazon OpenSearch
     schema per service; RDS       (cache, rate limits,      (catalogue & content
     Proxy)                        sessions, queues)         search)
            │
     Outbox ─▶ SQS / EventBridge ─▶ ECS worker services ─▶ SES (email), WhatsApp/SMS providers,
                                                           Razorpay/RazorpayX, logistics partner, LLM providers
     Analytics: event stream ─▶ S3 data lake ─▶ warehouse (Redshift Serverless or Athena) ─▶ BI dashboards
```

### 15.2 Services and choices

| Concern | AWS service | Notes |
|---|---|---|
| Accounts | AWS Organizations: separate accounts for `prod`, `staging`, `dev`, `shared` (CI, logs) | Blast-radius isolation; no environment crossing |
| Region | `ap-south-1` Mumbai (primary); backups replicated to `ap-south-2` Hyderabad | Data residency for Indian users (DPDP Act) |
| Compute | ECS Fargate (APIs, workers, web) | No servers to manage; autoscaling per service |
| Database | RDS PostgreSQL Multi-AZ + RDS Proxy; automated backups and PITR | Aurora PostgreSQL is an option when scale requires |
| Cache / queues | ElastiCache Redis; SQS (+ DLQs); EventBridge for event routing | |
| Search | Amazon OpenSearch Service | Catalogue search with synonyms and facets |
| Storage / CDN | S3 (private by default) + CloudFront signed URLs; image resizing at the edge | |
| Email | Amazon SES | WhatsApp/SMS via an Indian provider |
| Secrets / keys | Secrets Manager, KMS (encryption at rest everywhere) | |
| Edge security | AWS WAF (managed rules + rate limits on OTP and auth), Shield Standard | |
| Observability | CloudWatch logs/metrics/alarms, OpenTelemetry → X-Ray or a managed APM, Sentry for apps | PII redaction in logs |
| CI/CD | GitHub Actions with OIDC to AWS (no static keys) → ECR → ECS blue/green | Per-environment approvals for prod |
| Infrastructure as code | Terraform, one workspace per account/environment | |
| Backups / DR | RDS PITR (≥ 14 days), S3 versioning + cross-region replication | RPO ≤ 15 min, RTO ≤ 4 h (R1 targets) |

---

## 16. Non-functional requirements

| Area | Requirement |
|---|---|
| Performance | Storefront LCP < 2.5 s (p75, 4G); API p95 < 300 ms for reads, < 800 ms for writes; search p95 < 200 ms |
| Availability | 99.9% monthly for customer-facing apps and payments; graceful degradation when a provider fails |
| Scalability | Handle 10× launch traffic on sale days without code changes (autoscaling, caching, queueing) |
| Security | OWASP ASVS L2 for all apps; server-side authorization; OTP attempt caps and rate limits; MFA/SSO for staff; quarterly external penetration test |
| Privacy | DPDP Act compliance: consent capture, purpose limitation, data export and deletion, PII minimisation and masking in Ops, retention policies |
| Payments | No card data stored (gateway-hosted); daily reconciliation with zero unexplained breaks |
| Auditability | Immutable audit log of staff actions and all money movements |
| Accessibility | WCAG 2.1 AA |
| Observability | Tracing across services; alerts on SLOs, payment failures, queue backlog, provider errors |
| Data quality | Every metric shown to users is real and traceable; no synthetic data in production |
| Testing | Unit, integration and end-to-end tests for critical flows (checkout, escrow funding/release, payouts, login); ≥ 80% coverage on money, auth and state machines |

---

## 17. Third-party services (buy, don't build)

Vendor names are examples of the category; final choices are procurement decisions.

| Capability | Category / examples |
|---|---|
| Payments, payouts, virtual accounts | Razorpay, RazorpayX |
| WhatsApp, SMS | An Indian WhatsApp Business provider (e.g. MSG91, Gupshup) |
| Voice, IVR, call tracking | e.g. Exotel, Ozonetel |
| E-signature (Aadhaar e-sign) | e.g. Leegality, Digio |
| GST / KYC verification | e.g. Attestr (current) |
| EMI / pay-later / credit | Lending partners (NBFCs) |
| Maps, places, distance | Google Maps Platform |
| Logistics | A logistics partner, chosen at procurement, + other carriers for long-distance |
| Video consults | Google Meet / Zoom |
| Headless CMS for content | e.g. Payload (self-hosted on AWS), Sanity, Strapi |
| Marketing automation | e.g. WebEngage, MoEngage, CleverTap |
| Product analytics / BI | e.g. PostHog, Mixpanel; Metabase or QuickSight on the warehouse |
| Accounting / GST filing | e.g. Zoho Books, Tally (fed by ledger exports) |
| HR / payroll | e.g. Keka, Zoho People |
| Error monitoring | e.g. Sentry |

---

## 18. Release plan

| Release | Theme | Scope highlights | Exit criteria |
|---|---|---|---|
| **R0 — Foundations** | Platform | AWS accounts and Terraform, CI/CD, design system, Identity, Payments & Ledger, Communications, Templates service, Ops shell, analytics pipeline | Login, ledger and notifications live in staging with tests; brand config working |
| **R1 — MVP launch** | Buy and build, safely | Storefront (catalogue, search, PDP, calculators, cart, checkout, delivery, returns, trade accounts); services journey (request → inspection → quotes → comparison → contract → escrow milestones); Pro (leads, quote templates, milestones, payouts, profile); Seller Hub (onboarding, catalogue upload, inventory, orders, payouts); Ops (lead inbox, presales, projects, vendors, catalogue, orders, finance, support, admin, field inspections) | First 100 orders and 20 projects end to end with zero reconciliation breaks; payouts within SLA |
| **R2 — Beyond MVP** | Delight and stickiness | Samples, room visualiser (presets), visual search, style quiz; RFQ and BOQ upload; installation add-on; client boards and trade credit; EMI; promotions and referrals; AI assists (quote drafts, listing extraction, ticket summaries); site diary and crew; handover, snag, warranty wallet, AMC; Seller POS, API/Tally sync, insights; free off-platform toolkit for vendors; WhatsApp onboarding | Repeat purchase and Pro weekly activity targets met; support tickets per 100 orders trending down |
| **R3 — Scale** | Reach | Native apps, own-photo visualiser/AR, multi-city, Hindi/Kannada, sponsored placement, Pro subscription, working-capital credit, certification, supply-chain roles | Set after R2 |

**R1 launch order (owner, 2026-10-13).** R1 ships in two waves, demand first. Wave 1 is project execution and quick jobs in one city, with materials from a few anchor sellers. Wave 2 opens the marketplace to many sellers. Two R2 items move into R1: the daily site diary (as construction updates) and seller insights (as seller analytics). R1 also adds background checks for vendors, a handover retention, service packages and quick jobs. Sponsored placement, credit and multi-city stay later. `R1_IMPLEMENTATION_PLAN.md` (D16, §1, §6) has the details.

**R2 and R3 (owner, 2026-10-18).** Both are built and verified locally before anything is deployed. Native apps are dropped: the installable PWAs are the apps (D20). `R2_IMPLEMENTATION_PLAN.md` and `R3_IMPLEMENTATION_PLAN.md` have the details.

Timelines depend on team size and are set at R0 kickoff.

---

## 19. Out of scope

- Fabricated trust scores, fake reviews, synthetic users or activity, AI personas that do not change outcomes.
- Gamification points that do not convert to value (trade points redeemable against orders are in scope).
- Standalone apps for taste profiling, quote comparison or bots; an ecosystem switcher.
- Knowledge graphs, "living intelligence", or an enterprise API without a paying customer.
- In-house accounting, payroll, marketing automation, e-sign or CMS editor tooling (bought instead).
- Forums, webinars and learning platforms until usage data justifies them (content publishing via the CMS is in scope).
- Long-distance/inter-city freight network ownership (carriers are integrated).

---

## 20. Risks, assumptions and open decisions

### 20.1 Risks

| Risk | Mitigation |
|---|---|
| Two-sided cold start (store needs sellers; projects need vendors) | Seed with anchor vendors and suppliers signed before launch; acquisition levers §11; curated catalogue first |
| Catalogue data quality | Canonical catalogue, listing-quality score, moderation queue, photography standards |
| Escrow and payouts are regulated money flows | Use the payment partner's escrow/nodal structures; legal review before R1 |
| Scope creep from R2/R3 into R1 | Release tags in this document are the contract; changes go through the product owner |
| Team size unknown | Domain boundaries allow parallel squads; deployment kept consolidated |

### 20.2 Assumptions

- Launch city: Bengaluru, then other metros.
- Homeowners, designers and contractors all buy materials from the storefront; trade buyers get tier pricing.
- Drivers and dispatch belong to a logistics partner, chosen at procurement.

### 20.3 Open decisions

| # | Decision | Needed by | Status (2026-10-13) |
|---|---|---|---|
| D1 | Product name and brand | Before R1 marketing; does not block engineering | Open; placeholder `Brand` in `brand.config.ts`, rename rehearsed (R0-16) |
| D2 | Identity strategy for moving existing users | R0 | **Withdrawn 2026-10-21:** there are no existing users to move; Identity has no import |
| D3 | Vendor selection rule (customer from shortlist vs ops assignment) | R1 | Open |
| D4 | Authoritative pricing, commission, GST and TDS formulas | R0 | **Decided 2026-10-13:** ledger chart v1 and the payout formula (`PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` §5.4, §5.8); rates are R1 Pricing configuration |
| D5 | Escrow and payout model (release triggers, auto-release window, payout schedule) | R0 | **Decided 2026-10-13:** the authorised PA holds customer money; holds, releases and refunds are settlement instructions mirrored in the ledger; release on approval or 7 days after completion unless disputed; one milestone funded ahead (compliance note §5.1) |
| D6 | Store model: pure marketplace (3P sellers), own inventory (1P), or hybrid | R1 | Open |
| D7 | Experience centres / store pickup | R2 | Default proposed 2026-10-18: pickup from a seller's location; experience centres an owner business decision (`R2_IMPLEMENTATION_PLAN.md` D27) |
| D8 | Native apps timing | R3 | **Decided 2026-10-18 (D20):** PWA only, no store apps; R3 strengthens the PWAs instead |
| D9 | Whether RFQ and e-way bills are in R1 | R1 | Open |
