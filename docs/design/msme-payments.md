# MSME 45-day payments — design (FG-03)

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built on `feat/FG-03-msme-payments` against the defaults in §7 and §10 (migration core-api `0227_msme_payments`); light checks only, waits for the lane's batch gate |
| **Plan task** | FG-03 in `PRODUCT_PLAN.md` Phase FG (compliance, batch 21) |
| **Inputs** | [supplier-credit.md](supplier-credit.md) (TD-17: accounts, entries, due days D8, reminders D13, the buyer's acceptance Q7); [consumer-protection-2026.md](consumer-protection-2026.md) CP3 (a party's Udyam number, `network_parties.udyam_number`); [purchasing.md](purchasing.md) (purchase orders, paid before the supplier is asked); `docs/compliance-checklist.md` |
| **Deployable** | `services/core-api` module `commerce` (`msme-payment-*.ts`, `supplier-credit-msme.ts`, the supplier-credit accounts, ledger and reminders, migration 0227); `packages/contracts` (the reminder event's `msme`); `services/comms` (two templates chosen); `apps/web` (the business's MSME dues), `apps/seller` (written agreement on an account, the supplier's MSME dues) |

**Not legal advice.** Everything below is an engineering reading of the Micro, Small and Medium
Enterprises Development Act 2006 (MSMED Act) s.2(b), s.15 and s.16, and of the Income-tax Act
1961 s.43B(h) (inserted by the Finance Act 2023, from assessment year 2024-25). Every number the
law sets is a setting marked "CA or lawyer to confirm" (§7).

---

## 1. Purpose and boundary

A buyer that pays a micro or small supplier later than the MSMED Act allows loses its income-tax
deduction for the purchase in that year: s.43B(h) allows such a sum only in the year it is
actually paid. The Act's limit (s.15) is the day agreed in writing, never more than **45 days**
from the day the goods are accepted, or **15 days** when nothing is agreed in writing. Late
payment also carries compound interest at three times the RBI bank rate (s.16), which the buyer
cannot deduct either (s.23).

On the platform, a buyer owes a supplier money later in one place only: an order placed on the
supplier's own credit (TD-17). Every other way to buy is paid in full into the platform's hold
before the supplier is even asked to accept the order (at checkout, by bank transfer, or by a
lender who then becomes the creditor), so the buyer has paid before the goods are accepted and no
45-day exposure arises (D1). FG-03 therefore:

- **caps** the days a supplier with a Udyam number may give on a credit account: 45 with a
  written agreement, 15 without; and caps each order's own days, whatever the account says;
- **records** on the credit account whether the days are agreed in writing (part of the terms
  the buyer accepts), and on each order whether it was placed under the Act and with an agreement;
- **warns** the buyer before the due day, with words that say the tax at stake;
- **lists** the MSME orders still unpaid, for the buyer (web) and the supplier (Seller Hub), with
  where each stands for the buyer's income tax, in plain words.

It does **not**: decide whether a Udyam-registered supplier is micro, small or medium (the
certificate says; D2), compute s.16 interest, file the MSME-1 half-yearly return, or chase anyone
for money (the platform keeps the book, never the money: TD-17 SC1).

## 2. Invariants

| # | Invariant |
|---|---|
| MP1 | A supplier is under the Act's days when the check is on (`commerce.msme_payments.enabled`) and its party has a Udyam number (CP3). Its cap is `max_days_with_agreement` when the account says the days are agreed in writing, else the lower of `max_days_without_agreement` and that |
| MP2 | Opening or changing an account's days, or what it says of the agreement, above the cap is refused (`SUPPLIER_CREDIT_MSME_DAYS`, 422, with `maxDays` and `writtenAgreement`); opening with no days takes the supplier's default capped. An order placed on credit takes the account's days capped (never more), with the supplier's Udyam number and the agreement as they stood, kept on its entry; its due day is its delivery day plus those days (D8), the Act's day |
| MP3 | The agreement is part of the terms: changing it is a new terms version the buyer accepts again (Q7). A pause, a close or a new limit of an account whose days predate the supplier's Udyam number is not refused; its orders are capped by MP2 |
| MP4 | An MSME order is reminded on the supplier's offsets (none when it switched reminders off) and also `warn_days_before` days before its due day, each once (D13). Its reminder carries `msme: true` and Comms sends words that say the Act's day and the tax at stake |
| MP5 | The buyer's list holds its own accounts' open, delivered MSME orders with something owed, soonest due first, each with where it stands for income tax: `in_time` (to the due day), `late` (past it, within the financial year the goods were accepted in), `moved` (that year ended unpaid) |
| MP6 | The supplier's list is the same from its side. Each party sees only its own accounts (the route's `orgId`, org-scoped permission); nothing here writes |

## 3. Data

Migration **0227** (`0227_msme_payments.sql`, chained from 0225):

- `commerce_supplier_credit_accounts.written_agreement` boolean, not null, default false (MP1, MP3).
- `commerce_supplier_credit_entries.udyam_number` text, null when the order is not under the Act
  (checked against `UDYAM-XX-00-0000000`); `written_agreement` boolean, not null, default false
  (MP2). Existing rows: not MSME, which is what they were placed as.

The Udyam number is a business registration, not personal data.

## 4. Routes

| Route | Auth | |
|---|---|---|
| `PUT /v1/orgs/:orgId/credit-accounts/:buyerOrgId` | `org:money:manage`, org-scoped (as before) | Takes `writtenAgreement?: boolean`; refuses `SUPPLIER_CREDIT_MSME_DAYS` (MP2) |
| Every account read (buyer, supplier, Ops) | as before | The account adds `writtenAgreement`, `udyamNumber`, `msmeMaxDays` (null: not capped); each entry adds `termsDays`, `msme` |
| `GET /v1/cart/supplier-credit` | signed-in user (as before) | `termsDays` is what an order placed now gets: capped (MP2) |
| `GET /v1/orgs/:orgId/supplier-credit/msme-dues` | `org:purchases:read`, org-scoped | MP5: `{ dues: MsmeDue[] }`, at most 200 |
| `GET /v1/orgs/:orgId/credit-accounts/msme-dues` | `org:money:read`, org-scoped | MP6: the same, for the supplier |

`MsmeDue`: account, entry, order, both org ids, the other party's name, Udyam number, written
agreement, days, owed (paise), delivered on, due on, standing, days past due, `deduction`
(`in_time | late | moved`, described in the contract), purchase year (`2026-27`) and its last day.

## 5. Events

`commerce.supplier_credit.reminder.v1` gains an optional `msme` boolean (absent on reminders
written before it). Comms routes `msme: true` to `marketplace.supplier_credit_msme_due` or
`marketplace.supplier_credit_msme_overdue` (English, with Hindi and Kannada drafts), with the same
variables as the existing two; the link opens the business's MSME dues.

## 6. Screens

- **web**, `/account/purchases/credit/msme?for=<org>` (linked from the business's credit page and
  from each MSME account's panel): what is owed to MSME suppliers, overdue first, each with its
  due day, days past it, and one sentence on its income tax: pay by the day; or pay before 31 March
  to keep it in this year's accounts; or it is now an expense only of the year it is paid. A short
  explanation of s.43B(h) and s.16 in plain words, marked as general information, not tax advice.
  Each account panel says "registered MSME: pay within N days" when capped. English, Hindi,
  Kannada.
- **Seller Hub**: opening and changing an account has "These days are agreed with the buyer in
  writing" and says the cap; `/credit-accounts/msme` lists what buyers owe you past or near the
  Act's day, with the supplier's rights in plain words (interest under s.16, MSME Samadhaan).

## 7. Settings

| Key | Default | |
|---|---|---|
| `commerce.msme_payments.enabled` | on | Two people, `config:manage`. CA or lawyer to confirm |
| `commerce.msme_payments.max_days_with_agreement` | 45 (1–180) | s.15 proviso. CA or lawyer to confirm |
| `commerce.msme_payments.max_days_without_agreement` | 15 (1–180) | s.2(b), s.15. CA or lawyer to confirm. A group check keeps it at most the days with an agreement |
| `commerce.msme_payments.warn_days_before` | 5 (0–30) | MP4; 0 sends no extra warning. Owner to confirm |

## 8. Tests

- `test/msme-payment-rules.test.ts`: the cap, capped days (property: never above the cap nor the
  days asked), the warning offsets, the financial year, the income-tax standing (property: never
  moves back as days pass).
- `test/msme-payments.test.ts` (Postgres): refusals at 15 and 45, the default capped, the
  settings followed, no cap without a Udyam number, the agreement as new terms, an order capped on
  a pre-existing account, the warning with the supplier's reminders off, both lists with their tax
  standing as the days pass, and each party's own only.
- `services/comms/test/units.test.ts`: the MSME templates chosen.
- `apps/web/test/msme-dues.test.tsx`, `apps/seller/test/supplier-credit.test.ts`: the screens'
  words, grouping and forms.

## 9. Left

- Whether a Udyam-registered supplier is micro or small (s.43B(h) and s.15 do not cover medium
  enterprises, nor traders registered only for priority-sector lending): Network records no
  category today (D2).
- s.16 interest is not computed; the screens say it may be charged.
- Purchases off the platform (FG-23) and running bills (FG-20) will need the same cap when built.
- An Ops view of MSME dues across businesses.

## 10. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | **Only supplier credit is capped**; checkouts paid into the platform's hold are not | They are paid in full before the supplier accepts the order, so nothing is owed to it after acceptance; a lender's purchase makes the lender the creditor. Holdbacks under a works contract (TP-08) are a vendor's, not a goods supplier's |
| D2 | **Any Udyam number counts**, without micro/small/medium | The Udyam number is what CP3 captures; capping a medium enterprise too is the safe side for the buyer, and the supplier can still agree 45 days in writing. Left for the CA (§9) |
| D3 | **The supplier declares the written agreement**, and the buyer accepts it as part of the terms | The supplier holds the paper; the buyer's acceptance (Q7) puts both parties on record. The platform's acceptance alone is not treated as the written agreement (CA or lawyer to confirm) |
| D4 | **Refuse days above the cap when set; cap orders silently** | A supplier choosing days must see the limit; an order on an older account still falls due within the Act without blocking the buyer's purchase |
| D5 | **Commercial-kind keys, two people** rather than statutory-kind | Statutory keys have no default to fall back on (C6), so the cap would fail until Ops entered a row; two-person approval still guards a change |
| D6 | **The warning is sent even when the supplier switched its reminders off** | It protects the buyer's own tax position, not the supplier's collection |
| D7 | **The due day counts from full delivery** (TD-17 D8) as the day of acceptance | The Act counts from acceptance or deemed acceptance; full delivery is the platform's nearest fact. A receipt dispute (D11) already stops the order being due |
| D8 | **The tax standing uses the financial year of delivery** as the purchase's year | The expense is booked when the goods are accepted; the CA confirms against the buyer's books |
