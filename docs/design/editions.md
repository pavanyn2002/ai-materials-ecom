# Editions: this product is Materials — design

|                |                                                                                                                                                       |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**     | v1.1, 2026-11-30: the note for the Materials product (FE-07). The platform's two-product design (FE-01 to FE-06) is summarised here for this product only |
| **Plan task**  | Phase FE in `PRODUCT_PLAN.md`                                                                                                                         |
| **Inputs**     | [platform-mode.md](platform-mode.md) (the switch this one sits beside); [materials-tables.md](../product/materials-tables.md)                       |
| **Deployable** | `packages/kernel` (`edition.ts`), every service's start-up, `services/core-api` (`src/editions/`), the four apps, `scripts/gate.sh` and the smoke     |

The section numbers and the names E1 to E7, E-D1 to E-D10 and L1 to L18 are the ones the code's
comments cite.

---

## 1. Purpose and boundary

The platform was built as two businesses on one base. **Materials** sells building materials:
the store, suppliers in Seller Hub, delivery, returns and warranty on goods, and trade buying.
**Projects** sells and runs building work: hiring professionals, milestone projects with money
held in escrow, design engagements, and the contractor's tools in a Pro app. A company that runs
both takes the **Combined** platform.

This repository is the Materials product. It is the platform's code with the edition set to
`materials` and the Projects code removed (§8). The shared base (§2.3) is all here.

The edition does **not** split the database (every table stays, E3), change the mode
(`PLATFORM_MODE` still says marketplace or company, and combines freely with the edition), or
change who owes tax or holds money.

| #   | Invariant                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | The edition is read once at start from `PLATFORM_EDITION`: unset or empty is `materials` in this product; any other value not an edition stops the service |
| E2  | **An edition never loses data.** It hides and refuses; rows made under another edition stay and come back unchanged when it is switched                     |
| E3  | **Every edition keeps every table.** All migrations run; Projects' tables stay, empty. A table is dropped only by a migration written and tested for it (§6) |
| E4  | Combined is the whole platform: no gate, link or screen changes behaviour in Combined                                                                       |
| E5  | Nothing in Materials needs Projects to work. Every link (§5) has a defined answer when Projects is off                                                      |
| E6  | The shared base (§2.3) is in every product and is never cut                                                                                                 |
| E7  | This tree behaves as the Materials edition did in the full platform: the code removed is exactly the code that edition never reached                      |

## 2. The product

### 2.1 Apps and services

| Part                                       | In Materials                                                         |
| ------------------------------------------ | -------------------------------------------------------------------- |
| Customer site (`apps/web`)                 | The store, trade buying, orders, shared pages                        |
| Seller Hub (`apps/seller`)                 | Yes                                                                  |
| Ops (`apps/ops`)                           | Marketplace, catalogue of products, the shared modules               |
| CMS (`apps/cms`)                           | Shared collections, material guides, trade events                    |
| identity, payments, comms, workers, search | Yes                                                                  |
| core-api                                   | The Materials modules and the shared ones (§2.2)                     |
| Pro (the contractor's app)                 | **Not in this product.** Seller Hub and Pro were separate apps       |

### 2.2 core-api's modules

| Kind           | Modules                                                                                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Materials (9)  | commerce, listings, logistics, pos, sellerapi, ads, rooms, boards, rentals                                                                                                                    |
| Shared (20)    | settings, customise, pricing, gst, media, network, support, crm, reviews, privacy, cities, languages, templates, ai, automations, breaches, takedowns, providers, statement, scheduling          |
| Split (4)      | catalogue (products), financing (trade credit, invoice discounting), aftersales (goods warranties and returns), growth (recommendations, supplier invites; referrals, points and the style quiz are shared) |

A split module stays whole. Its tables hold rows of both products by a subject column, and its
Projects features answer `FEATURE_OFF`.

The folders of Projects' ten modules with tables (projects, design, costing, plant, labour,
permits, toolkit, scorecards, feedback, enquiries) are still in `src/modules/`, holding only their
tables and the pure rule files that type their columns (states, state machines, values) (§6).
They have no routes, settings, wiring or jobs.

### 2.3 The shared base

Identity (people, sign-in, businesses, staff), the payments service (ledger, holds, releases,
refunds, payouts, invoices, reconciliation), comms (messages, notifications, inbox), workers
(media, PDFs, exports, analytics), and the shared modules above.

## 3. Decisions

These settled where each shared or unsure part went.

| #     | Item                                                                                       | Decision                                    |
| ----- | ------------------------------------------------------------------------------------------ | ------------------------------------------- |
| E-D1  | Machine hire (rentals)                                                                     | Materials: owners list in Seller Hub, customers hire on the site |
| E-D2  | Scheduling                                                                                 | Shared                                      |
| E-D3  | Feedback, enquiries                                                                        | Projects (not in this product)              |
| E-D4  | Boards (client boards, saved boards)                                                       | Materials                                   |
| E-D5  | Trade procurement (budgets, site stock, purchase orders, outside purchases, GSTR-2B matching, approvals) | Materials                     |
| E-D6  | The style quiz                                                                             | Shared                                      |
| E-D7  | The EMI calculator                                                                         | Shared                                      |
| E-D8  | Coupons and promotions (pricing module)                                                    | Materials features of a shared module       |
| E-D9  | Business kinds a person may open                                                           | Materials: household, trade buyer, seller   |
| E-D10 | A project's materials list, the price-variation term                                       | Links, off here (§5)                        |

## 4. How the edition works

### 4.1 The switch

`packages/kernel/src/edition.ts`, beside `platform-mode.ts`: `PLATFORM_EDITIONS = ['combined',
'materials', 'projects']`, `DEFAULT_EDITION = 'materials'`, `parseEdition` (E1), `EDITION_PARTS`
(every part and the product it belongs to), `partOn(edition, part)` and `assertPartOn`, which
answers `FEATURE_OFF` (403). Every service reads `PLATFORM_EDITION` at start; `scripts/db-reset.ts`
writes it beside `PLATFORM_MODE`. Core-api's public settings carry it, and Ops' Features page
shows it beside the mode, read-only.

### 4.2 core-api

- `src/app.ts` builds the shared modules, then loads each product's builder by name
  (`src/editions/load.ts`): `materials.ts` is here; `projects.ts` and `both.ts` (the links between
  the products) are not. In their place `projects-off.ts` gives the shared modules and Materials
  readers that find nothing.
- An edition that needs a missing builder refuses to start: "The projects product is not part of
  this build." So `PLATFORM_EDITION=combined` or `projects` stops core-api in this tree until the
  Projects code is back (§8.1).
- Routes of Projects' features in the split modules answer `FEATURE_OFF`. Projects' own routes are
  not registered.
- Projects' event consumers and jobs do not exist here, so the shared consumers receive nothing
  from it.
- Shared modules that read both products (statement, support, reviews, takedowns, cities, network,
  pricing, aftersales, growth, approvals, custom records, privacy) read Projects through
  `projects-off.ts`: it answers empty, and its subject kinds are refused.

### 4.3 The other services

- **Identity**: the self-serve kinds follow E-D9 beside the mode's `partnerSelfOnboarding`; staff
  open only seller partners.
- **Payments**: one service. Projects' hold purposes and features are refused at intent
  (`milestone`, `quick_job`, `inspection`, `design_fee`, `enquiry_booking`, `payment_link`, escrow
  bank, Pro billing, wage payouts, labour levies). The ledger, holds, releases, payouts and
  invoices are shared.
- **Comms**: Projects' routing cases stay but never fire (no events arrive); project threads are
  off; Ops hides Projects' templates.
- **Workers**: as in every edition, plus room segmentation.
- **Search**: deployed.

### 4.4 The apps

Each app reads the edition from core-api's public settings (cached as the settings are).

- **Customer site**: a table of path prefixes per part (`apps/web/src/lib/edition.ts`, used by
  `src/proxy.ts`) answers not found for pages the edition leaves out; the header, menu, footer,
  account strip, home sections and search follow it. "Your account" lands on orders.
- **Ops**: each module in `apps/ops/src/modules.ts` names its product and `modulesFor` filters by
  edition; hidden pages answer not found; the global search drops Projects' sections.
- **Seller Hub** starts with Materials or Combined; in another edition it answers one page saying
  it is not part of this product.
- **CMS**: Projects' collections (service pages, cost guides, galleries, courses) stay registered
  and are hidden from editors (`apps/cms/src/build-config.ts`); their tables stay (E3).

## 5. Links to Projects

Each link has one answer here, with Projects off. "Not reached" means only Projects starts it.

| #   | Link                                                                                   | In Materials                                                                                       |
| --- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| L1  | Installation add-on on a cart line                                                     | No installation offered (core-api answers `installation: null`); the category card is hidden       |
| L2  | Stage deadlines counted with logistics' holidays                                       | Not reached                                                                                        |
| L3  | Project schedule need-by dates on a business's BOQ                                     | Not reached                                                                                        |
| L4  | Running bills borrow BOQ rows                                                          | Not reached                                                                                        |
| L5  | Design quantities drafted into a buyer's BOQ                                           | Not reached                                                                                        |
| L6  | A contractor's site buying from the store                                              | Procurement contexts are standalone only; vendors do not exist (E-D9)                               |
| L7  | Job costing's material costs                                                           | Not reached                                                                                        |
| L8  | Contractor reports' payables                                                           | Not reached                                                                                        |
| L9  | Machine hire from Pro                                                                  | Hire on the customer site only                                                                     |
| L10 | Matching uses the style profile                                                        | Not reached                                                                                        |
| L11 | Commerce reads project facts and milestones                                            | Project lookups answer none, routes refused; Seller Hub's project orders section and page hidden   |
| L12 | Trade credit and invoice discounting beside project financing                          | Project financing, working capital and milestone discounting refused                               |
| L13 | One warranty wallet for goods and work                                                 | Goods warranties and returns only; AMC refused                                                     |
| L14 | Payments client and keys used by Commerce                                              | A shared module: no link left                                                                      |
| L15 | Spend panels on Pro's pages                                                            | Not reached                                                                                        |
| L16 | Ops' projects board and the project page's Materials card                              | Not reached                                                                                        |
| L17 | Ops vendor page links to outside purchases                                             | Not reached                                                                                        |
| L18 | Support tickets, the statement, reviews and takedowns naming records of both           | Projects' kinds refused or listed as text                                                          |

## 6. Data (E3)

Every migration of every service runs: core-api 240, payments 43, comms 14, identity 12, and the
CMS's. core-api has 397 tables; Materials uses 249 of them and Projects' 148 stay empty. The
list, and the unused tables of the other services, is
[docs/product/materials-tables.md](../product/materials-tables.md).

This tree keeps the definitions of Projects' tables: `services/core-api/src/editions/projects/schema.ts`
exports them from the ten tables-only module folders, and `drizzle.config.ts` reads it beside
`src/db/schema.ts`. So `db:generate` sees every table and never writes a migration that drops
them by accident.

Dropping the unused tables is optional and is done only by a migration written and tested for it,
never by hand: [materials-tables.md](../product/materials-tables.md#dropping-the-unused-tables)
has the steps.

## 7. Tests and gates

- **Smoke.** `scripts/smoke.ts` runs the shared steps and the Materials steps (catalogue and
  search, marketplace) for the edition. Every app's e2e global setup runs it.
- **Specs tagged.** Each e2e and guide spec carries the editions it runs in (`@materials`,
  `@projects`, untagged = every edition). Specs of Projects alone, and those that crossed both
  products, are not in this tree.
- **Gate.** `bash scripts/gate.sh` runs with `EDITION=materials` by default: the apps it builds and
  starts, the smoke, the specs, the screens report and the guide follow it. Unit tests cover E1
  to E5 over `EDITION_PARTS`.

## 8. How this tree was made

The tree was cut from the platform's full code by a packaging script, which:

1. Removed Projects' core-api modules (keeping their tables, §6), its builder and the links
   between the products (`src/editions/projects.ts`, its folder but `schema.ts`, `both.ts`), the
   Pro app, Projects' pages in the customer site and Ops, its specs, design notes, runbooks and
   guide pages.
2. Kept every migration, every contracts event, `src/editions/projects-off.ts`, the CMS
   collections (hidden by the edition) and search.
3. Set `DEFAULT_EDITION` to `materials` and dropped Pro from the workspace, CI, the gate, the
   lockfile and the screen and guide lists.
4. Shipped the full platform's contracts: core-api's OpenAPI document and client still list
   Projects' operations, which answer `FEATURE_OFF`. `contracts:check` holds the routes this tree
   serves to that document (`scripts/product-tree.mjs`).

### 8.1 Switching on Projects later

Projects is not a setting here; it is code this tree does not have. To run both products:

1. Get the Projects code: the Combined tree of the platform, at the same version as this one or
   later. It brings back what step 1 above removed.
2. Carry this repository's own changes over to it, or copy Projects' files into this tree.
   Projects' builder must be at `services/core-api/src/editions/projects.ts`, with `both.ts`
   beside it, for `load.ts` to find them.
3. Set `PLATFORM_EDITION=combined` for every service and app (the root `.env` locally;
   `EDITION=combined pnpm db:reset` for a local run).
4. Run the migrations as usual. Projects' tables already exist (E3), empty, so nothing is created
   unless the newer code adds migrations. Rows made in Materials stay as they are (E2).
5. Run the checks and `EDITION=combined bash scripts/gate.sh` before deploying.

If a migration has dropped Projects' tables (§6), a new migration must create them again before
step 4.
