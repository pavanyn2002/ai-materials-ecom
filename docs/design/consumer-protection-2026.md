# Consumer Protection (E-Commerce) Amendment Rules 2026 — design

| | |
|---|---|
| **Status** | v1.0, 2026-11-03 (TC-01) |
| **Plan task** | TC-01 (`PRODUCT_PLAN.md` §4 Phase FC; in force 1 January 2027) |
| **Inputs** | The TC-01 row (the owner's list of what the amendment asks); product plan §3.2 (owner, 2026-10-31: every rate, legal reference, threshold, document requirement or policy choice is a setting with the recommended default, "lawyer to confirm"); `compliance.md` K1–K7 and Q2, Q3, Q6; `support.md` (tickets, entries, grievance deadlines); `offers.md` O5, O10 (buy box, MRP); `invoices-and-tax.md`; `configuration.md` (settings, C7 policy versions); `docs/compliance-checklist.md` §5, §14; the Guidelines for Prevention and Regulation of Dark Patterns 2023 (Annexure 1) |
| **Deployable** | `services/core-api` (`network`, `commerce`, `support`, settings registry; migrations 0165–0167); `services/payments` (the invoice's party names); `packages/templating` (the invoice's statutory partial); `packages/brand-config` (the grievance officer); `apps/web`, `apps/seller`, `apps/ops` |

---

## 1. Purpose and boundary

The amendment tightens what a marketplace shows a consumer before and after a purchase. TC-01 makes the platform meet the TC-01 row's list with each legal value a setting, so a lawyer's later reading changes a value, not the code.

The wording of the amendment itself was not available to this task: the row's list is the requirement, and each value below is marked **lawyer to confirm** (checklist §14.8). It does **not**:
- change who supplies what (D10: the seller supplies; {Brand} is the platform and payment facilitator);
- add consents, a new marketing flow or new personal data beyond the seller's own care contact and an unregistered party's address, both business contacts the rule asks for;
- move money: every fee keeps its amount; only how it is shown changes (§2 CP8).

## 2. Rules

| # | Rule |
|---|---|
| CP1 | **Seller's own customer care.** A seller may give its own customer-care phone and email (`network_parties.care_phone`, `care_email`); Seller Hub's onboarding asks for them. Wherever K3 shows who supplies (the seller card), the care line shows the seller's own contact when given, and {Brand}'s support desk always (it links every request to its order). `network.disclosure.require_care_contact` (shipped off, so existing parties and flows are unchanged; on in the shipped defaults package) refuses a submission without one |
| CP2 | **An unregistered party's geographic address.** `registered_address` holds the business's address for every party: the GST registration's for a registered one, the address it works from for an unregistered one. Submission asks for it when the party is unregistered and `network.disclosure.require_care_contact` is on. `network.disclosure.unregistered_address` says how much is shown: `full` (shipped, as the rule reads) or `locality` (city, state and PIN code only; a home address is personal data, lawyer to confirm) |
| CP3 | **Name and GSTIN or MSME number before purchase.** A party may record its Udyam registration number (`network_parties.udyam_number`, `UDYAM-XX-00-0000000`). Before a customer commits (product page, cart, checkout, the materials list), the seller is shown by legal name with its GSTIN when registered, else its Udyam number when given, else "not GST-registered" |
| CP4 | **The seller's name on invoices at the platform's size.** On every invoice issued in a seller's name, the supplier's name and {Brand}'s name are printed by the locked statutory partial each with an inline `font-size:12px !important` that no template stylesheet can override, so they share one size; a custom template's CSS may not style their class `statutory-party` either (refused at activation) |
| CP5 | **Ranking factors.** `/policies/ranking` states every factor the ranking code uses, in order, including the paid one, the buy box's order (landed price, delivery, seller rating, stock) and product search's order (exact SKU, then matches in title, brand, category and description; newest without words; the shopper's chosen sort). Each ranking function names the page in its comment (K4). The policy moves to `2026-11-v1` |
| CP6 | **Prior price.** Wherever a reference ("was") price is shown against today's price, it is the lowest earlier price of that offer, while it was on sale, in the last `commerce.prior_price.window_days` (30) days, from an append-only price history (`commerce_offer_prices`). A price set while the offer could not be bought (withdrawn, taken down by Ops, its location closed) never counts. `commerce.prior_price.basis`: `lowest_in_window` (shipped), `mrp` (the old struck MRP, to switch back) or `none`. MRP stays shown as the statutory declaration ("MRP ₹X, inclusive of all taxes"), not struck and not used for a saving unless the basis is `mrp`. A reference price is shown only when it is above today's price |
| CP7 | **No bundling of unrelated fees.** Every amount a customer pays is shown, line by line, before they pay: the goods with GST, delivery, {Brand}'s platform fee with its GST, any other levy, and the total. A fee is never folded into another line's figure or shown only after payment. No optional add-on is pre-selected (checked today: none is) |
| CP8 | **National Consumer Helpline.** The help page, a grievance's page (which its acknowledgement links) and the complaint's copy tell the customer they may also approach the National Consumer Helpline (`support.consumer_helpline.*`: shown, phone 1915, the NCH portal, and e-Daakhil for a consumer commission). Complaints NCH forwards to {Brand} (its convergence programme) are logged by Support on channel `nch` with NCH's docket number (`support_tickets.external_ref`), with a grievance's deadlines |
| CP9 | **The complainant's copy.** A complaint is recorded once and never edited: the `created` entry's body and the ticket's subject change only by erasure under the data-rights path (a database trigger allows only `[erased]`). The customer can open and print `/account/support/:id/copy`: the reference, kind, channel, who recorded it and when, the subject and text exactly as recorded, the links, the deadlines, the grievance officer and the helpline. The request's page links it (the acknowledgement message links the request), so a complaint Support logged from a call reaches the customer as recorded |
| CP10 | **Yearly dark-pattern self-audit.** `/dark-patterns` publishes the latest self-audit certificate from settings (`compliance.dark_patterns.certificates`, one record per year: period covered, date, signatory and designation, statement, link to the signed copy; earlier ones listed below it) and the Guidelines' thirteen specified dark patterns with how the platform avoids each. Without a certificate the page says none is published yet; once older than `compliance.dark_patterns.renew_months` (12) it says the next is due. Linked from the policies list and the footer |
| CP11 | **Grievance officer.** The officer's name, designation, email and phone are brand settings (`brand.grievance_officer.*`), placeholders until the owner names them; shown on `/support#grievance`, the footer's link target, a grievance's page and the complaint copy |

## 3. Data model

core-api, one migration per area (reserved 2026-11-03: **0165** network, **0166** commerce, **0167** support; Payments **0036** if the invoice needs a column):

- **0165 `network_parties`**: `care_phone text` (`^\+?[0-9 -]{8,20}$`), `care_email text`, `udyam_number text` (`^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$`), each nullable with a check.
- **0166 `commerce_offer_prices`** (`cop_…`): `offer_id` (the `commerce_price_items` row), `price_paise`, `mrp_paise`, `on_sale` (active, not taken down, its location open), `recorded_at`; append-only (trigger), indexed (`offer_id`, `recorded_at`). One row on each change of the price, the MRP or the on-sale state (a save, a price list, Ops taking it down or restoring it, its location closing or reopening); the migration seeds one row per existing offer at its `updated_at`. Today's price is left out (counted, the lowest could never be above it); the lowest in the window is the minimum of the on-sale rows in it and the last row at or before its start (the price in force then), counted only if on sale. Not recorded: a seller's eligibility in Network (verification, payout account) and a variant's sellability in Catalogue, which change outside Commerce; an offer kept off sale by them alone still counts as on sale in its history (post-v1).
- **0167 `support_tickets`**: `channel` gains `nch`; `external_ref text` (an outside docket number, ≤ 40). A trigger on `support_ticket_entries` refuses `DELETE` and any `UPDATE` other than setting `body` to `[erased]`; one on `support_tickets` refuses a change of `subject` other than to `[erased]`.

## 4. Settings

| Key | Shipped | Timing, approval | Who confirms |
|---|---|---|---|
| `brand.grievance_officer.designation`, `.phone` | `Grievance Officer`, the support phone | immediate, one (brand) | owner |
| `network.disclosure.require_care_contact` | off (on in the shipped defaults) | immediate, two | lawyer |
| `network.disclosure.unregistered_address` | `full` | immediate, two | lawyer |
| `commerce.prior_price.basis` | `lowest_in_window` | immediate, two | lawyer |
| `commerce.prior_price.window_days` | 30 | immediate, two | lawyer |
| `support.consumer_helpline.shown` | on | immediate, two | lawyer |
| `support.consumer_helpline.phone`, `.url`, `.commission_url` | `1915`, `https://consumerhelpline.gov.in`, `https://edaakhil.nic.in` | immediate, two | lawyer |
| `compliance.dark_patterns.certificates` (records: `audited_on`, `period`, `signed_by`, `designation`, `statement`, `certificate_url`) | none (none published) | immediate, two | owner |
| `compliance.dark_patterns.renew_months` | 12 | immediate, two | lawyer |

Public where an app reads them (`support.consumer_helpline.*`, `compliance.dark_patterns.*`; `network.disclosure.unregistered_address` is read by core-api). The officer's and signatory's names are not carried by configuration packages (personal data, as `brand.grievance_officer.*` today).

**Messages.** The acknowledgement and resolution templates are unchanged: their link opens the request, whose page carries the helpline (a grievance) and the copy. Naming the helpline in the message text itself would change seeded templates in every language, which `seed-upgrades.ts` cannot carry to a database seeded before; left for Ops to add through the templates console if the lawyer asks for it (Q8).

## 5. Slices

| | Scope |
|---|---|
| A | CP1–CP4: network columns and settings (0165), Seller Hub's forms, the seller card; the invoice partial and the activation check |
| B | CP6–CP7: offer price history and the buy box's prior price (0166); fee lines before payment, and the levy row |
| C | CP5, CP8–CP11: ranking page, helpline, complaint copy and its triggers (0167), dark-pattern page, the officer |

## 6. Open questions (lawyer, owner)

| # | Question | Default until decided |
|---|---|---|
| Q1 | The amendment's own text: does the list in TC-01 match it? | The list as written, each value a setting |
| Q2 | Is a home address shown in full for an unregistered party? | `full`; `locality` available |
| Q3 | Must every seller give its own care number, or may {Brand}'s desk stand in? | Collected and shown when given; required only with the setting on |
| Q4 | Is the Udyam number required of an unregistered party that has one? | Optional |
| Q5 | Is the 30-day lowest the prior price when an offer is younger than 30 days? | The lowest since the offer began |
| Q6 | The self-audit's form, signatory and where it is filed | A certificate on the site, from settings |
| Q7 | The grievance officer (support.md Q1) | Placeholders |
| Q8 | Must the acknowledgement and resolution messages name the helpline themselves? | The request's page does; Ops can edit the templates |
