# Compliance pack (India) — design

| | |
|---|---|
| **Status** | v0.2, 2026-10-16: built locally (§9); the legal review and AWS items are the owner's |
| **Plan task** | R1-47 |
| **Inputs** | R1 plan §5.9 (the compliance map), D10 (marketplace facilitator); `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` §2.5–§2.7, §5.6, §5.7; Consumer Protection (E-Commerce) Rules 2020 r.4–r.6; DPDP Act 2023 and Rules 2025; `support.md` (grievances), `content.md` Q3 (the attribution cookie), `identity.md` (consents), `network.md` (parties), `ui-direction.md` |
| **Deployable** | `apps/web` (policy pages, seller identity, the privacy page in the account), core-api (`crm` lead consent, `commerce` and `network` seller facts), Comms (marketing follows consent), `@platform/contracts` (policy versions) |

## 1. Purpose and boundary

R1 launches as a marketplace (D10): sellers supply the goods, and {Brand} runs the platform and orchestrates payments held by the payment aggregator. R1-47 makes the product say so and behave so: the policies a marketplace must publish, who sells each thing, how we rank, consent records for the personal data we use beyond the service itself, and a checklist that maps every §5.9 row to a control or an owner decision.

The legal review is the owner's (plan §3). This task writes plain, accurate drafts of every policy from how the product actually works, marks them **under legal review** on the site until the owner records the review, and lists each open legal question with the default the code follows meanwhile (§7).

## 2. Rules

| # | Rule |
|---|---|
| K1 | The site's policies (privacy notice, terms of use, refunds and cancellation, how we rank) are versioned in `@platform/contracts` (`POLICIES`). Identity records the privacy notice's version with every consent. A substantive change is a new version. A policy whose legal review is not recorded shows "Under legal review" on its page |
| K2 | Every place that collects personal data links the privacy notice at the point of collection: sign-in on `web` and the lead form |
| K3 | Wherever a customer chooses or holds a seller's goods, the listing shows who supplies it: the business's legal name, whether it is GST-registered (and its GSTIN), its address (§7 Q2), how to reach customer care, and its ratings with how they are counted |
| K4 | The ranking page states the parameters the code actually uses. The code that ranks (`commerce/price-list.ts`) names the page, so a change to either changes both. No one pays for position in R1 |
| K5 | Consent is recorded with its purpose, the notice version and the time, and can be withdrawn as easily as it was given: marketing (Identity; Comms follows it), contact about an enquiry (the lead form), and background checks (Network, R1-04) |
| K7 | No cancellation charge falls on a customer (E-Commerce Rules r.4(10)); refunds go to the original payment method |

## 3. Data model

- **`crm_leads`** gains `contact_consent_at` and `contact_notice_version` (both null for leads that did not come through the form: a missed call, WhatsApp, a Meta lead form).
- Identity's `consents` table (R0-05) is unchanged; its `NOTICE_VERSION` becomes the privacy notice's version from `POLICIES`.

## 4. API

| Route | Who | |
|---|---|---|
| Identity `GET`, `POST /v1/me/consents` (R0-05) | the user | Now used by the account's privacy page |

## 5. Events

No new events. Comms starts consuming `identity.consent.recorded.v1` (identity.md §5): a marketing consent given or withdrawn sets the user's marketing preference on every channel, so withdrawal stops marketing at once. Locally Identity routes `identity.consent.` to `comms-events`; the same route in Terraform is the owner's (`docs/compliance-checklist.md` §13).

## 6. Pages

- `web`: `/policies` (the list, with each version and date) and `/policies/privacy`, `/policies/terms`, `/policies/refunds`, `/policies/ranking`; the footer links them and the grievance officer; the sitemap lists them. `/account/privacy`: the notice version agreed to and when, marketing messages on or off, and how to ask for a copy or deletion of your data (a support request until the data-rights endpoints, compliance note §2.7).
- Seller identity: the materials list's offers and the order page.

## 7. Open questions for the legal review (owner)

| # | Question | Default until decided |
|---|---|---|
| Q1 | Final wording of every policy and of the contract template | The drafts here, marked "Under legal review" (K1) |
| Q2 | A seller's "geographic address" (r.5(3)(a)) | The GST registration's address |
| Q3 | Each seller's own customer-care number | Customer care runs through {Brand}'s support desk, which links every request to its order; sellers' own numbers are not collected yet |
| Q4 | Analytics on user ids (ADR-0016): consent or legitimate use | Only domain events with ids and amounts, no page tracking, no third-party trackers; the attribution cookie is set before consent and named in the privacy notice (content.md Q3). **R1-31:** sellers' analytics add anonymous daily counts per product and offer (listed, searched, viewed, carted), reported by the storefront's server for every visitor with no customer, cookie, address or PIN code (seller-analytics.md A3, Q2); the privacy notice should name them in R1-47's legal review (owner) |
| Q6 | The grievance officer, the legal entity and its address | Placeholders in brand config (support.md Q1) |

## 8. Slices

| | Scope |
|---|---|
| A | Policy versions, the four policy pages and the index, footer, sitemap, notice links at sign-in (`web`) and on the lead form |
| B | Seller identity on listings (K3) |
| C | Consents: lead contact consent, the account's privacy page, Comms following marketing consent |
| D | The §5.9 checklist, the verify on the stack |

## 9. Built (2026-10-16)

| Slice | What | Tests |
|---|---|---|
| A | `POLICIES` and `POLICY_FACTS` in `@platform/contracts/policies`; the four policies and `/policies` in `web`, each marked "Under legal review"; footer links on every page (and the Grievance Officer); sitemap; notice links at sign-in (`web`) and on the lead form; Identity's notice version from `POLICIES` | Policy rendering, versions, footer and sitemap (web); the published numbers against the enforcing constants (core-api `policy-facts.test.ts`, Payments' intent window) |
| B | The seller card (legal name, GSTIN, registered address, rating) on the materials list, before paying and on the order | core-api list and order; web views; Playwright in the materials journey |
| C | The lead form's consent on `crm_leads`; the account privacy page; Comms following marketing consent | core-api crm; web views; Comms preferences |
| D | `docs/compliance-checklist.md` mapping every §5.9 row | |

**The plan's verify on the local stack** (`apps/web/e2e/support.spec.ts`): a grievance is acknowledged, answered, resolved and rated. The policy pages and consents are covered by the unit tests above.

**Found on the way:** CMS image uploads failed on the stack (the media table lacked the S3 plugin's columns; fixed with a migration); the shared axe helper waited forever on the header's scroll-driven animation, which had kept `support.spec.ts` (R1-43) from ever passing on the stack.

**Built under R1-52:** Identity now erases sign-in codes, sessions and access logs after a year, as the notice says (`services/identity/src/retention.ts`, checklist §4). **Open:** the legal review and the AWS routes are the owner's (checklist §13).
