# BIS and RERA defaults on listings — design

| | |
|---|---|
| **Status** | v1.0, 2026-11-27 (FG-04) |
| **Plan task** | FG-04 (`PRODUCT_PLAN.md` §4 Phase FG) |
| **Inputs** | The FG-04 row; `catalogue.md` I4 and §9 Q1 (a category's BIS scheme, the product's licence; "Ops sets the rest per category"); `marketplace-operations.md` M4 (sellers' proposals); `market-pain-points.md` H6, D4 and `material-proof.md` (fake cement, TMT bars, ISI-marked wires and plywood); `service-licences.md` (TC-06: the agent's RERA registration, the platform's own); `adaptability.md` §5.2 (enquiry lines and offerings, D40's property sale); `configuration.md` (settings, C1); `docs/compliance-checklist.md` §5, §14.12 |
| **Deployable** | `services/core-api` (`catalogue`: the Quality Control Order setting, the tree, proposals; `enquiries`: offerings and the format setting; migration 0228); `apps/seller` (the proposal form); `apps/ops` (a category's BIS mark, a proposal's licence, an offering's RERA project); `apps/pro` (an offering's RERA project); `apps/web` (the listing) |

An engineering reading of the statutes, not legal advice. Every value they set is a setting marked "CA/lawyer to confirm".

---

## 1. Purpose and boundary

**BIS.** The catalogue already refused to publish a product in a category with a BIS scheme without a licence or registration in force (I4), but only plywood and lighting carried a scheme, and only when Ops set it on the category. Goods under a BIS Quality Control Order (the Order makes the ISI mark compulsory: BIS Act 2016 s.16, s.17) were listed freely in any category Ops made for them. FG-04 makes the list of Orders a setting, naming categories by slug, so a category Ops create for cement or TMT bars is under its Order at once, and a seller's proposal in such a category gives the BIS number that goes with the draft product.

**RERA.** A promoter must register a real estate project before advertising it (RERA Act 2016 s.3) and quote the registration number in every advertisement (s.11(2)). TC-06 checks the agent's registration (s.9) and shows the platform's own (s.10), but a property-sale listing said nothing of the project. FG-04 makes a listing on a property-sale line carry the project's registration number in its state's format, or say why it has none (a resale of a finished home; a project below s.3(2)(a)'s size), and shows it on the listing.

It does **not**:
- look a BIS licence or a RERA number up at BIS or the state authority (no provider: Ops check by hand; a provider is next version);
- seed new categories (cement, steel bars): the setting names them by slug, and a category is under its Order once Ops make it (Q2);
- take down products already active in a newly named category: a product is checked when it is published or saved (I4), as before (Q3);
- change the agent's licence (TC-06) or the line's required documents.

## 2. Invariants

| # | Invariant |
|---|---|
| BR1 | A category's BIS rule is the nearest one from the category up: a scheme set on the category, else a Quality Control Order the setting names for its slug. Its products and everything below follow it (I4) |
| BR2 | A product under a BIS rule is published only with a number of the rule's scheme (ISI licence `CM/L-…`, CRS registration `R-…`) in force on the day (unchanged I4, now for the setting's categories too) |
| BR3 | A seller's proposal naming a category under a rule gives a number of its scheme in force today (`PROPOSAL_BIS`, 422); one naming another category, or none, may give a number of either scheme, with its last day. Accepting the proposal copies both to the draft product |
| BR4 | An offering on a property-sale line names the promoter's RERA project registration in its state's format, or one exemption, never both, before it is published (`RERA_PROJECT_MISSING` 409, `RERA_PROJECT_INVALID` 422); once published it may not drop it. An offering on another line names neither |
| BR5 | A published property-sale offering that names neither (listed before FG-04), or whose number no longer fits its state's format, is not shown on the service page until it does, as an offering whose partner's licence lapsed (TC-06 SL5) |
| BR6 | A state without a format of its own takes a plain shape (5 to 80 letters, digits and `/ . - ( )` and spaces); a format's pattern is anchored, compiles, and matches its own sample (checked as a setting value, C1) |

## 3. Data

core-api migration **0228** (reserved for FG-04; chained on 0225's snapshot):

- `catalogue_proposals.bis_number` text null, `bis_valid_until` date null: as the seller gave them.
- `enquiry_offerings.rera_project_number` text null (5 to 80 characters), `rera_exemption` text null (`resale`, `small_project`); a check keeps at most one of them.

## 4. Routes and permissions

No new route. Changed:

| Route | Who | Change |
|---|---|---|
| `POST /v1/orgs/:orgId/proposals` | seller owner (`org:offers:manage`, seller org) | `bisNumber`, `bisValidUntil` (BR3) |
| `GET /v1/orgs/:orgId/proposals`, `GET /admin/catalogue/proposals[/:id]` | seller; Ops `catalogue:read` | the two fields |
| `GET`, `POST`, `PUT` `/admin/catalogue/categories…` | Ops `catalogue:read` / `catalogue:manage` | `bis` (the effective rule: scheme, standard, the Order or null) |
| `POST`, `PATCH` `/v1/orgs/:orgId/enquiry-offerings[/:id]` | partner (`org:network:manage`) | `reraProjectNumber`, `reraExemption` (BR4) |
| `POST /v1/orgs/:orgId/enquiry-offerings/:id/publish` | partner | refused without them on a property sale |
| `GET /v1/enquiry-lines/:code/offerings` (public), the partner's and Ops' offerings | anyone; partner; Ops `crm:read` | the two fields; BR5 |

## 5. Events

None new. The audit rows of proposals and offerings carry what they did before (an offering's update lists its fields, never the number).

## 6. Screens

- **Seller Hub, the proposal form** (proposals page and the upload report's rows): "BIS licence or registration" and "valid until", with the hint naming the goods under an Order; `PROPOSAL_BIS`, `bis` and `bis_date` in words.
- **Ops, a category:** a "BIS mark" fact: the scheme and standard, and whether it is set on the category or comes from the Order in the settings.
- **Ops, a proposal:** "BIS licence or registration" with its last day.
- **Ops, offerings to review:** "RERA project" on a property sale: the number, the exemption, or "not shown to customers until it is".
- **Pro, an offering:** on a property-sale line, "RERA project registration" (the number, with Karnataka's sample) or "why it has none"; publishing stays closed until one is given (`publishReraMissing`); the read-only view shows it. en, with hi and kn machine drafts.
- **Web, the service page's listings:** "RERA project registration: <number>", or "A resale: not a RERA-registered project" / "Below the size RERA registers". en, hi, kn.

## 7. Settings

| Key | Default | Timing, approval | Confirms |
|---|---|---|---|
| `catalogue.bis.qco_categories` | `cement` (ISI licence, IS 269, Cement (Quality Control) Order, 2003); `steel-bars` (IS 1786) and `structural-steel` (IS 2062), Steel and Steel Products (Quality Control) Order; `wires-cables` (IS 694) and `switches` (IS 3854), Electrical Wires, Cables, Appliances and Protection Devices and Accessories (Quality Control) Order, 2003; `plywood-boards` (IS 303), Plywood and Wooden Flush Door Shutters (Quality Control) Order; `lighting` (CRS registration, IS 16102), Electronics and IT Goods (Requirements for Compulsory Registration) Order, 2012 | immediate, two people, `catalogue:manage` drafts; not public | **CA/lawyer to confirm** the list, standards and schemes |
| `enquiries.rera.project_formats` | Karnataka (29) `PRM/KA/RERA/<4>/<3>/PR/<6>/<6>`; Maharashtra (27) and Telangana (36) `P` and 11 digits; Tamil Nadu (33) `TN/<2>/Building` or `Layout/<3–5>/<year>`; Gujarat (24) `PR/GJ/<district>/<taluka>/<authority>/<file>/<6>`; each with a sample | immediate, two people, `customise:manage` drafts; public (the sample) | **lawyer to confirm** the formats and the exemptions |

## 8. Tests

- Pure (`bis-qco-rules.test.ts`): the nearest rule by slug and below, a category's own scheme first, the shipped list fits its type, a number's scheme and day, a property test that only the scheme's shape passes. (`rera-project-rules.test.ts`): number or exemption, not both or neither; each state's format with its sample in the refusal; a plain shape elsewhere; a property test that nothing past 80 characters or with markup passes; the shipped formats fit their samples; a format that does not is refused.
- Postgres (`bis-qco.test.ts`): Ops' category list shows the Order for `cement` and below and follows a change of the setting; a proposal in cement is refused without a licence, with a CRS registration or one run out, and its licence goes with the accepted draft; a product in cement is not published without one. (`enquiries.test.ts`): the property line refuses publishing without the project, refuses Karnataka's listing with Maharashtra's format, lists with the right one, shows it, keeps it; an exemption lists; both are refused; another line names neither; an old listing naming neither is hidden.
- Apps: Seller Hub (`proposals.test.ts`), Ops (`catalogue.test.ts`, `enquiries.test.ts`), Pro (`enquiries.test.tsx`: the form's reading, publishing, the fields shown only on a sale), web (`enquiries.test.tsx`: the listing's line).

## 9. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| BR-D1 | The Orders are one setting naming categories by **slug**, read into the category tree | A category's id differs per deployment; a slug is what Ops type, and the shipped list then works for any deployment that names its categories plainly. A scheme set on a category still wins, so Ops can mark one the list misses or differs on |
| BR-D2 | The shipped list: cement, steel bars, structural steel, wires and cables, switches, plywood and boards, LED lighting | The Orders the existing docs already name (market-pain-points H6 and D4: cement, TMT bars, ISI-marked wires and plywood; catalogue.md Q1: plywood and lighting), with their best-known standards; the CA or lawyer confirms the rest (pipes, water heaters, sanitary fittings) |
| BR-D3 | No seed categories for cement or steel | Seeding changes every deployment's tree; the setting covers a category once Ops make it, which is the step a deployment takes anyway |
| BR-D4 | Products already active in a newly named category are not taken down | I4 is checked when a product is published or saved; a sweep that hides live stock on a settings change needs Ops' review first. Ops see the rule on the category page |
| BR-D5 | A seller's proposal in a named category must carry the licence; one elsewhere may | The seller holds the certificate, so asking at the proposal saves Ops a round trip; a proposal without a category ("not sure") cannot be checked and is completed by Ops before publishing (BR2) |
| BR-D6 | A property sale may say why it has no RERA project: `resale` or `small_project` | s.3 registers a promoter's project being sold; a resale of a finished home is not one, and s.3(2)(a) exempts small projects. Refusing those would close the line to them |
| BR-D7 | The formats are a setting of patterns per state with a sample, and other states take a plain shape | States print different formats and change them; a lawyer's or Ops' reading changes a value, not code. The sample shows the partner what is expected and proves the pattern |
| BR-D8 | Published property-sale offerings naming neither are hidden from the service page, not taken down | s.11(2) asks for the number on every advertisement; hiding keeps the partner's offering and enquiries, as TC-06 does for a lapsed licence |
| BR-D9 | Only a property-sale line takes a RERA project; any other refuses one | A number on a rental or venue listing would mislead |

## 10. Open questions

| # | Question | Default until decided |
|---|---|---|
| BR-Q1 | Which other Orders apply to the categories a deployment sells (PVC pipes, water heaters, sanitary fittings, cement varieties' own standards) (**CA/lawyer**) | The shipped seven |
| BR-Q2 | Whether the platform should check a RERA number at the state authority (**owner**, a provider) | Ops check by hand |
| BR-Q3 | Whether a resale through an agent must quote the original project's registration (**lawyer**) | Not asked |
