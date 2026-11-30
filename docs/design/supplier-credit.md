# Supplier-funded buyer credit

Task TD-17 (2026-11-18). **Status: the P0 slice is built (2026-11-23), its screens
(2026-11-25) and its statements (2026-11-27, §12); §11 says what is built, how it differs from this
design and what is left.** The owner answered every question of
§10 on 2026-11-20: all are customisable and the defaults stand, so D1 is option (a), built as
written below.

Builds on [trade-credit.md](trade-credit.md) (lender-funded credit and the checkout's `payWith`
seam), [purchasing.md](purchasing.md) (TD-05: a business's purchase approvals),
[payment-visibility.md](payment-visibility.md) (TD-12: the buyer's and supplier's money views and
the check), [material-bank-transfer.md](material-bank-transfer.md) (TD-13: the latest way to pay
added to that seam), [invoice-matching.md](invoice-matching.md) (TD-15: M10, blocking findings hold
the payout, "TD-17 reads `holdsPayout`") and [seller-pos.md](seller-pos.md) (D26: a counter sale's
credit is the seller's own receivable, recorded and never collected). Acceptance criteria:
[procurement-roadmap.md](procurement-roadmap.md), TD-17. The owner's choice: `PRODUCT_PLAN.md`,
"Conditional rows decided (owner, 2026-11-11)".

FG-03 (2026-11-27) caps the days a supplier with a Udyam number may give, records the written
agreement and lists MSME dues: [msme-payments.md](msme-payments.md).

## 1. Purpose and boundary

A dealer lets a contractor it knows buy now and pay in 30 days, up to ₹5 lakh. Today that deal
cannot be placed on the platform: every material checkout is paid before the supplier is asked to
accept it (at the aggregator, by the buyer's bank transfer, or by a lender's transfer).

TD-17 lets a **supplier** open a **credit account** for a **buying business**, with a limit and
terms in days. An owner or purchaser of that business may then place a checkout of that supplier's
goods **on the supplier's credit**: the order is accepted, delivered, received, matched, returned
and disputed as any order, the amount is counted against the limit from the moment it is placed,
it falls due by the terms, the supplier records what the buyer paid, and the platform reminds the
buyer of what is due.

**Who is who.**

| | Lender-funded trade credit (R2-20) | Supplier-funded credit (TD-17) |
|---|---|---|
| Creditor | The lending partner (a regulated NBFC) | The supplier itself |
| Whose books carry the receivable | The lender's | The supplier's |
| Who carries the risk of a buyer not paying | The lender | The supplier |
| Who sets the limit and terms | The lender (its KFS) | The supplier, per buying business |
| What the supplier receives, when | The whole amount at checkout, through the hold | Nothing through the platform; the buyer pays the supplier directly, by the terms |
| What the platform collects | The lender's transfer, into holds | **Nothing.** No buyer money for the order reaches the aggregator or {Brand} |
| What the platform keeps | The application, consent, KFS, drawdowns; never a balance | The account, limit, terms, each order's exposure, due date, the payments the supplier records, reversals, reminders sent |
| Regulation | RBI's digital lending directions ({Brand} is an LSP) | A trade credit between two businesses: no lending by {Brand}, no LSP role, no KFS |
| Exposure | The lender's line | The supplier's account; **never added to or netted with a lender's line** |

It does **not**: fund, guarantee, insure, collect or chase the debt beyond reminders; charge
interest or late fees (a supplier's own matter, off the platform); report to a credit bureau; give
a person (a household buyer) credit; let a supplier's credit pay another supplier's goods, an
installation, a sample fee or freight a third-party carrier bills; build a general partial-payment
model (TD-16, §9).

| # | Invariant |
|---|---|
| SC1 | No ledger account, posting, payout or refund at Payments moves money for an order on supplier credit; nothing is collected from the buyer for it |
| SC2 | Exposure is taken once, under the account's row lock, in the checkout's transaction: two checkouts at once, from any site of the buyer and against any outlet of the supplier, never together exceed the limit (or the over-limit approval used) |
| SC3 | Exposure is given back once: an order cancelled, refused, lapsed, returned or credited reduces what is owed by exactly its amount, keyed by the reversal's idempotency key |
| SC4 | A lender's line and a supplier's account share nothing: no figure of one is read, shown or checked with the other's; a checkout uses one way to pay |
| SC5 | An over-limit approval is the supplier's (the creditor's), for one checkout's amount, used once; it is not the buying business's purchase approval (TD-05), which is still asked first when the business's policy wants it |
| SC6 | A reminder states the balance as it stands when sent; none is sent for an entry paid, reversed in full or disputed |
| SC7 | Another business's or another supplier's account, entries and payments are absent (404), on every route |

## 2. Decisions

| # | Decision |
|---|---|
| D1 | **OPEN, blocks the build: how an order with no money behind it lives.** Found while building: a marketplace order's whole life is anchored on its Payments **hold**, not only its payment. The seller's GST invoice and every credit note are issued by Payments for a hold that is `held` (`invoices/goods.ts`: "A requested hold is not invoiced"); a return and a claim refuse to settle an order "never invoiced" (`returns.ts`, `work.ts`); the e-way bill quotes that invoice; receiving's and matching's blocks are Payments disputes on the hold; delivery ends in Payments' release, whose event marks the order `released`; a cancellation and a return end in Payments' refund event. An order on supplier credit has no money to hold, so it has no hold, and none of these work. Three ways were weighed. **(a) A hold in the supplier's custody at Payments (recommended).** Payments' holds already name where the money is (`custody`: `pa`, `escrow_bank`). A third custody, `supplier_credit`, is a hold that is `held` from creation with **no ledger posting**: its invoice, credit notes, disputes, auto-release and refund events work unchanged; release makes no payout and posts nothing; a refund completes at once with no aggregator call and posts nothing. Commerce's order code is then untouched apart from the checkout, and the credit book in core-api follows Payments' events like every other consumer. Cost: Payments migration 0038 (the custody value) and a guard in each money path (intent creation, release postings and payouts, refund instruction and completion, the customer's held totals, reconciliation, escrow statements): about seventeen files name `escrow_bank` today and each needs reading. **(b) core-api stands in for Payments for these orders** (a wrapper over `OrderPayments`, `CheckoutPayments` and `OrderInvoices` that answers for credit orders itself). Refused: it would have to imitate Payments' events after the caller's own transaction commits, and it cannot issue a GST invoice or credit note, so the supplier would bill outside and returns, claims and e-way bills would each need their own branch. **(c) The buyer pays through the platform later** (the hold funded on the due date). Refused: it contradicts the owner's choice (the platform would collect), and an order shipping against an unfunded hold meets the same gaps as (b). Option (a) raises three questions only the owner and the CA can answer (§10, Q1 to Q3), which is why it was not built unattended into the money service. |
| D2 | **The account is the supplier's organisation and the buying business** (`supplier_org_id`, `buyer_org_id`, unique), whatever outlet ships and whatever site receives: one limit across the supplier's branches and the buyer's sites (roadmap: "treat limits across branches of the same creditor consistently"). Only a **verified** business (T1) can hold one; a person cannot. |
| D3 | **Opt-in at three levels.** The feature's switch (`commerce.supplier_credit.enabled`, off as shipped); the supplier's own switch (scope `party:<supplier org>`, off until the supplier opts in from Seller Hub); and an `active` account for that buyer. A supplier may pause or close an account at any time: no new order is placed on it, what is owed stays owed. |
| D4 | **The checkout seam is trade credit's.** `POST /v1/checkouts` takes `payWith: 'supplier_credit'` beside `checkout`, `trade_credit` and `bank_transfer`; `commerce_checkouts.pay_with` and its check gain the value; `GET /v1/cart/supplier-credit` tells the cart whether to offer it, as `GET /v1/cart/trade-credit` and `/bank-transfer` do. No parallel checkout route. |
| D5 | **Who may place on credit**: one who may place the business's purchases (`org:purchases:place`), for a cart bought for that business, all of whose goods are one supplier's, with no installation, sample, no-cost EMI plan, shared trip or {Brand} promotion (a {Brand} promotion is {Brand}'s money paid into a hold; a seller's own discount applies as usual). Refusals come before anything is priced or held: `SUPPLIER_CREDIT_UNAVAILABLE` (422, a switch off or no active account), `SUPPLIER_CREDIT_BUSINESS` (422), `SUPPLIER_CREDIT_ONE_SUPPLIER` (422), `SUPPLIER_CREDIT_NOT_WITH` (422, naming what to take off), `SUPPLIER_CREDIT_OVERDUE` (409, D9), `SUPPLIER_CREDIT_OVER_LIMIT` (409, with `availablePaise` and whether an approval may be asked). |
| D6 | **Exposure** of an account is the sum over its entries of amount less reversed less paid, for every entry not ended. **Available** is the limit less exposure, never below zero. It is read for the cart, and decided under the account's row lock in the checkout's transaction (SC2), as TC5 does for a line. The entry is written in that transaction with the order, so a checkout that does not commit takes nothing. |
| D7 | **Over the limit** (SC5). The buyer asks the supplier for an approval of this cart's amount (`POST …/over-limit`); the supplier's member whom the supplier's setting names decides it (`over_limit_approver`: `owner`, `money` (`org:money:manage`) or `nobody`; default `owner`); approved, it lets one checkout of at most that amount through within `over_limit_valid_hours` (72), and is used up in the checkout's transaction under its own row lock. The limit itself does not change. A business whose policy asks for a purchase approval (TD-05) still needs that one first; the two are separate records, routes and people. |
| D8 | **Due date.** An entry falls due `terms_days` (the account's; default from the supplier's setting, 30) after the day the order was delivered in full, by the buyer's receiving record where there is one (TD-10) and the delivery otherwise. Until then it is exposure, not yet due. The supplier's own invoice date is not used: with D1(a) the platform issues the supplier's invoice as for any order, at dispatch. |
| D9 | **Overdue blocks new credit** (`block_when_overdue_days`, per supplier; default 0 days past due, on): a buyer with an undisputed entry past due cannot place another order on that account until it is paid; a setting, since some suppliers will not want it. |
| D10 | **Payments are the supplier's word.** The supplier records each payment it received (amount, the day, how, its reference); the platform never sees the money. A payment is **allocated** to the account's entries oldest due first, or to the entries the supplier names; what is left over stays on the account as unallocated credit and is applied to the next entry that falls due. A payment recorded wrongly is reversed by the supplier with a reason (its allocations undone), never edited. The buyer sees every payment and allocation and may flag one as not theirs (a note to the supplier and an Ops exception; nothing changes by itself). |
| D11 | **Disputes.** An entry is `disputed` while its hold carries an open dispute at Payments (receiving's, a claim's, a return's, or TD-15's blocking match: M10's "block the payable"). A disputed entry is not due, takes no reminder and does not count as overdue for D9; it still counts as exposure. Clearing the dispute restores its due date (not extended). |
| D12 | **Reversals.** Payments' refund event for the order's hold (a cancellation, a refused or unaccepted order, a return, a shortfall or claim credit) reduces the entry by that amount, once, by the refund's id. If the entry was already paid beyond what is left, the difference becomes the account's unallocated credit (the supplier owes the buyer; shown to both). The seller's credit note is issued by Payments as today. |
| D13 | **Reminders** (SC6). Per supplier: `reminder_offsets_days`, a list of days relative to the due date (default `-3, 0, 3, 7, 14`), and `reminders_enabled` (on). A daily sweep sends, for each entry and offset once, `commerce.supplier_credit.reminder.v1` to the buying business's owners and purchasers through Comms' routing (in-app and email, WhatsApp by the buyer's preferences), stating the supplier, the order, what is still owed on it and the due date, and that it is paid to the supplier directly. The balance is read under the entry's lock when the reminder is written to the outbox. |
| D14 | **Erasure and personal data.** The tables hold organisations, amounts and the user ids of who recorded what; a payment's free-text reference and note may name a person, so both are registered for erasure (blanked for an erased user's rows, the amounts kept as the supplier's accounting record, as TD-15 keeps supplier documents). |
| D15 | **Ops** read every account and entry (`commerce:read`) and can pause an account (`commerce:manage`, with a reason); they never record a payment or change a limit: the book is the supplier's. |

## 3. Data (core-api migration 0193; Payments 0038 under D1(a))

- `commerce_supplier_credit_accounts` (`sca_`): `supplier_org_id`, `buyer_org_id` (unique
  together), `status` (`active`, `paused`, `closed`), `limit_paise`, `terms_days`,
  `unallocated_paise`, `opened_by`, `paused_reason`, `version`, timestamps. Row-locked for every
  change to its entries.
- `commerce_supplier_credit_entries` (`sce_`): `account_id`, `order_id` (unique), `checkout_id`,
  `hold_id`, `amount_paise` (the order's goods, freight and GST), `reversed_paise`, `paid_paise`,
  `status` (`open`, `due`, `paid`, `reversed`), `disputed`, `delivered_on`, `due_on`,
  `over_limit_id`, `reminded` (the offsets sent), `version`, timestamps. Checked:
  `reversed_paise + paid_paise <= amount_paise`.
- `commerce_supplier_credit_payments` (`scp_`): `account_id`, `amount_paise`, `received_on`,
  `method` (`bank_transfer`, `upi`, `cheque`, `cash`, `other`), `reference`, `note`,
  `allocations` (jsonb: entry and paise), `unallocated_paise`, `status` (`recorded`, `reversed`),
  `recorded_by`, `reversed_by`, `reverse_reason`, `request_key` (unique per supplier). Kept as
  written by a trigger (only its reversal changes it), as branch transfers are.
- `commerce_supplier_credit_over_limits` (`sco_`): `account_id`, `amount_paise`, `status`
  (`asked`, `approved`, `refused`, `used`, `expired`, `withdrawn`), `asked_by`, `decided_by`,
  `reason`, `expires_at`, `checkout_id`.
- `commerce_checkouts.pay_with` gains `supplier_credit` (needs `buyer_org_id`, no `emi_plan`).
- Payments (D1(a)): `holds.custody` gains `supplier_credit`.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/cart/supplier-credit` | the customer | `status` (`off`, `no_business`, `several_suppliers`, `no_account`, `overdue`, `ready`), the supplier, `availablePaise`, `termsDays`, what must leave the cart |
| `POST /v1/checkouts` | the customer | `payWith: 'supplier_credit'` (D5), optional `overLimitId` |
| `GET /v1/orgs/:orgId/supplier-credit` | `org:purchases:read`, org-scoped | The business's accounts: supplier, limit, exposure, available, overdue, entries, payments |
| `POST /v1/orgs/:orgId/supplier-credit/:accountId/over-limit` | `org:purchases:place` | D7 |
| `POST /v1/orgs/:orgId/supplier-credit/payments/:paymentId/flag` | `org:purchases:approve` | D10 |
| `GET /v1/orgs/:orgId/credit-accounts` | `org:money:read` (the supplier's) | Its buyers' accounts with the same figures |
| `PUT /v1/orgs/:orgId/credit-accounts/:buyerOrgId` | `org:money:manage` | Open or change: `limitPaise`, `termsDays`, `status`; audited with before and after |
| `POST /v1/orgs/:orgId/credit-accounts/:accountId/payments` | `org:money:manage`, idempotent | D10 |
| `POST /v1/orgs/:orgId/credit-accounts/:accountId/payments/:paymentId/reverse` | `org:money:manage` | D10 |
| `POST /v1/orgs/:orgId/credit-accounts/over-limit/:id/decide` | by `over_limit_approver` | D7 |
| `GET /admin/supplier-credit`, `POST /admin/supplier-credit/:accountId/pause` | `commerce:read`, `commerce:manage` | D15 |

TD-12's buyer view gains `method: 'supplier_credit'` with the due date and what is still owed; the
supplier's payout view says "On your credit: paid to you by the buyer" in place of a payout.

## 5. Settings (Commerce's; each a shipped default for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.supplier_credit.enabled` | off | default | The feature's switch; on once its gate passes |
| `commerce.supplier_credit.offered` | off | `party:<supplier org>` | D3: the supplier's opt-in |
| `commerce.supplier_credit.default_terms_days` | 30 (1 to 180) | default, `party:<supplier org>` | D8 |
| `commerce.supplier_credit.max_limit_paise` | ₹50,00,000 | default, `party:<supplier org>` | The most one account may be given |
| `commerce.supplier_credit.over_limit_approver` | `owner` | default, `party:<supplier org>` | D7 |
| `commerce.supplier_credit.over_limit_valid_hours` | 72 (1 to 720) | default, `party:<supplier org>` | D7 |
| `commerce.supplier_credit.block_when_overdue` | on | default, `party:<supplier org>` | D9 |
| `commerce.supplier_credit.block_when_overdue_days` | 0 (0 to 90) | default, `party:<supplier org>` | D9 |
| `commerce.supplier_credit.reminders_enabled` | on | default, `party:<supplier org>` | D13 |
| `commerce.supplier_credit.reminder_offsets_days` | `-3, 0, 3, 7, 14` | default, `party:<supplier org>` | D13 |
| `commerce.supplier_credit.writes_per_hour` | 120 | default | A person's account changes and payments an hour |

The limit and terms of one account are the supplier's data on the account row, not settings.

## 6. Screens (English first; Hindi and Kannada catalogues as machine drafts for review)

- **Web cart and checkout:** "Buy on <supplier>'s credit" among the ways to pay when offered,
  with what is available and when it falls due, and the sentence "You pay <supplier> directly;
  {Brand} does not collect or lend this money." Over the limit: what is available and "Ask
  <supplier> to approve this order".
- **Web account, "Supplier credit"** (`/account/purchases/credit?for=<business>`): each supplier's
  limit, used, available, overdue; the orders with their due dates; the payments the supplier
  recorded, with "This is not ours".
- **Seller Hub, "Credit accounts"**: opt in; open an account for a verified buyer; limit, terms,
  pause; what each buyer owes by age; record a payment; over-limit requests to decide.
- **Ops**: a read of accounts and entries beside the order's "Money".

## 7. Tests (to write first)

- `supplier-credit-rules.test.ts` (unit, with properties): available never negative; allocation
  oldest due first conserves the amount; a reversal past what is unpaid becomes unallocated
  credit; due dates; which offsets are due on a day; overdue with and without a dispute.
- `supplier-credit.test.ts` (integration): each refusal of D5 holding nothing; **two checkouts at
  once on an account that covers one** (SC2); two sites and two outlets sharing one limit; an
  order placed, delivered and due; a cancellation and a return giving exposure back once (SC3);
  an over-limit approval asked, decided by the named person only, used once, expired; a payment
  allocated, replayed by its key, reversed; a dispute pausing the due date and the reminder; the
  reminder sweep sending each offset once with the balance at that moment and none after payment
  (SC6); another business's and supplier's reads answering 404 (SC7); a lender's line untouched by
  any of it (SC4).
- Payments (D1(a)): a `supplier_credit` hold posts nothing through creation, invoice, dispute,
  refund and release, makes no payout, is absent from the customer's held totals, and every
  existing custody behaves as before.

## 8. Where TD-16 (partial payments and allocation) meets this

TD-17 needs only this of partial payment: one supplier-recorded payment split across the entries
of one account, oldest due first or as named, with its remainder kept on the account (D10). It is
a record of money that moved elsewhere. TD-16 models part payments of money **the platform
collects** against one order's holds. They do not share a table. If TD-16 defines an allocation
rule module (payment, open items, order of application), D10 should use its ordering function
rather than its own; the entry's `paid_paise` stays here. Invoice reminders without credit belong
to TD-15/16 (roadmap); D13 covers credit entries only.

## 9. Left

Interest and late fees; a credit application or scoring; credit insurance; statements as PDFs
(TD-18 distributes statements); a buyer's "I have paid" claim with proof; credit for call-offs,
RFQ orders and a job's purchase in Pro (the cart's checkout only, as bank transfer began);
several suppliers in one credit checkout; lender credit and supplier credit on one checkout.

## 10. For the owner

| # | Question | Recommended default |
|---|---|---|
| Q1 | **D1: may Payments carry a hold in the supplier's custody that holds no money**, so a credit order keeps its invoice, credit notes, disputes and release? | Yes (option (a)); nothing else gives a credit order a GST invoice from the platform |
| Q2 | **{Brand}'s commission on a credit order.** No money passes, so nothing can be deducted at release | Recorded with the release's breakdown and billed to the supplier monthly as a platform service invoice (Payments has these since 0035); a per-supplier setting to waive it |
| Q3 | **Section 194-O TDS and TCS on a credit order** ({Brand} facilitates the sale but neither credits nor pays the supplier) | For the CA; built against "not deducted by {Brand}, the sale reported in the supplier's statement" |
| Q4 | Platform-arranged freight on a credit order (today the order's freight is {Brand}'s fee, taken at release) | Credit orders only with the supplier's own delivery or pickup until Q2's billing exists |
| Q5 | Whether overdue blocks new credit (D9) and the reminder schedule (D13) | As shipped above, each per supplier |
| Q6 | Who may open an account and decide over-limit orders at the supplier | Owners (`org:money:manage`); the setting allows others |
| Q7 | Whether the buyer must accept the supplier's terms before the first order (a click-through of limit and days) | Yes, once per account and again when terms change |

## 11. Built (TD-17, 2026-11-23) and what is left

**Built, P0.** Payments (migration 0038): custody `supplier_credit` and intent method
`supplier_credit` (`POST /v1/payment-intents` with shares, then
`POST /v1/payment-intents/{id}/supplier-credit/settle`, services only). A settled credit hold is `held`
with no ledger posting (SC1); its refund completes at once with no aggregator call and no posting; its
release posts nothing and pays nothing out (the breakdown is kept as sent, with the sentinel
`supplier_credit` for its entry and sub-merchant); it is left out of the customer's held totals and
statement, of the payee's payout statement and of the reconciliation; a platform-funded refund of it is
refused. core-api (migration 0193): the supplier's own switch, accounts, entries, payments and
over-limit approvals (§3); 17 routes (§4, with `PUT /v1/orgs/:orgId/credit-offer` for D3's switch);
the checkout on `payWith: 'supplier_credit'` (D4, D5); exposure taken under the account's lock (SC2);
due days from delivery (D8, by the delivery hook and a sweep); overdue blocking (D9); disputes (D11,
read from Payments where it matters: before a new order is blocked and before a reminder); reversals
by a refund's id (D12, SC3) and by a lapse; payments recorded, allocated, replayed by their key and
reversed (D10); the over-limit approval (D7, SC5); the reminder sweep (D13, SC6) with the event
`commerce.supplier_credit.reminder.v1`, two templates (due, overdue) with Hindi and Kannada drafts and
a link target; erasure of the free text (D14). Eleven settings (§5), each per supplier with the
design's default. Tests: the rules (with properties), a Postgres suite for core-api and one for
Payments.

**Where the build differs from the design above.**

- The supplier's opt-in (D3) is a row (`commerce_supplier_credit_suppliers`) the supplier sets itself
  with `PUT /v1/orgs/:orgId/credit-offer`, not a setting: a setting is edited by staff only.
- An entry's stored status is `open`, `paid` or `reversed`; `due` and `overdue` are read from its due
  day (they change with the date, not with a write). An entry has no due day until its order is
  delivered.
- D10: unallocated money is applied to a new order when its entry is created (the next order the buyer
  places), not "when it falls due": it reduces exposure at once, and an excess given back by a
  reversal becomes unallocated again on the payment that paid it.
- Q7 is built: the account has a terms version (bumped when the limit or days change) and the buyer
  accepts the one in force (`POST .../accept`); `commerce.supplier_credit.require_acceptance` (default
  on) switches it off per supplier. It is a setting beside those of §5, and the design's
  `offered` row is not a setting (above): eleven settings in all.
- D13's reminders go to the buying business as an organisation (Comms resolves its people); a separate
  reminder per role (owners and purchasers) is left.
- An over-limit approval asked of a supplier whose approver setting is `nobody` is refused (409
  `SUPPLIER_CREDIT_NO_APPROVER`), and the checkout's refusal then says `mayAsk: false`.

**Screens built (TD-17's screens, 2026-11-25).** No migration.

- **Web checkout** (`/account/checkout`): for a cart bought for a business, the cart's one supplier's
  credit is one of the ways to pay ("Buy on <supplier>'s credit: <available> available, paid within
  <days> days of delivery", with "You pay <supplier> directly; {Brand} does not collect or lend this
  money"), sent as `payWith: 'supplier_credit'`; the order page then says it was placed on credit.
  When it is not offered, a "Credit from <supplier>" panel says why and what to do: place the
  checkout as the business (the session is made the business's), accept the terms in force (Q7,
  a ticked box), pay what is overdue (D9, with a link to the account), or, over the limit, ask the
  supplier to approve this order with an optional note (D7) or withdraw the request waiting. An
  approved, unexpired approval that covers the order is offered as "<supplier> approved this order
  above the limit" and sent as `overLimitId`.
- **Web account** (`/account/purchases/credit?for=<business>`, linked from the business's saved
  purchases): each supplier's account with its state, limit, owed, available, overdue, due now,
  paid ahead and days, why no new order may be placed, and the terms to accept; each account's page
  (`/account/purchases/credit/<account>`) lists its orders with amount, owed, due day and standing,
  the disputed ones apart, the payments the supplier recorded with "This is not ours" (D10), and
  the requests above the limit with "Withdraw".
- **Seller Hub** ("Credit accounts", under Money): the supplier's own switch (D3); what its buyers
  owe in all, due and overdue; opening an account for a business it supplies (from its business
  buyers, TD-27, or by the business's ID); each account's page with what it owes by age (not due,
  due, overdue, disputed), its orders, recording a payment (its form's key replays it) and reversing
  one with a reason, the requests above the limit to approve or refuse, and the limit, days and
  state (pause with a reason, reopen, close).
- **Ops** (marketplace order): a read-only "Supplier credit" card beside "Money" for an order on
  credit: the account's state and figures, this order's entry, the account's other open orders and
  its recent payments. "Money" says the buyer pays the supplier directly in place of its states.
- **TD-12's payment views**: `BuyerPaymentDto` and `SupplierPayoutDto` gain `supplierCredit`
  (account, amount, paid, given back, owed, standing, delivered and due day; null for any other
  order). The buyer's order page says "On the supplier's credit: <owed> owed, due on <day>" (or not
  yet delivered, overdue, disputed, paid, given back) with the amounts paid to the supplier and
  owed, in place of "paid"; the supplier's payout panel says "On your credit: <owed> owed to you,
  due on <day>. The buyer pays you directly."
- Tests: core-api (the payment views of a credit order), web (the checkout's offer for each answer,
  its words, the order's payment panel, the forms), Seller Hub (states, owed by age, the forms,
  the payout sentence), Ops (words and lines); e2e specs for web and Seller Hub (not run locally).

| Decisions taken unattended (screens) | Why |
|---|---|
| The checkout reads the account's approvals only when the order is over what is available | One read in the common case; the approval offered is the one core-api will accept (approved, unexpired, at least the order's amount) |
| A checkout whose session is not the business's offers "Place as <business>" rather than switching by itself | The checkout page does not change a session on view (TD-04's rule); the customer chooses |
| The supplier opens an account from its TD-27 business buyers or by the business's ID | No route lists a supplier's buyers otherwise; core-api refuses an unverified business |
| Seller Hub's money changes are for owners; deciding an approval is open to whom the setting names | As the routes (`org:money:manage`) and D7; core-api answers 403 to others |
| An order's entry is shown by its order id; the web links nowhere for it | An entry carries no checkout id, and the business's order pages are by purchase order |
| The flag's note and the request's note are 3 to 500 characters | core-api's bounds |

**Left (not built).**

- ~~TD-18's supplier statements still leave a credit order out~~: built 2026-11-27 as the credit
  book (§12). The accountant's view of how a receivable the platform never collects is stated stays
  open (§12, "Left").
- The buyer's "This is not ours" does not open an Ops exception (below), and Ops cannot pause an
  account from its card (the route exists; the card is read only, as asked).
- Q2 (the platform's commission billed monthly as a service invoice) and Q3 (the TDS under section
  194-O and TCS, the CA's): a credit order's release posts nothing, so neither is deducted or billed.
  Q4 (platform-arranged freight on a credit order) is not refused: the freight is part of the entry.
- D10's "an Ops exception" when the buyer flags a payment: the flag is a note the supplier sees,
  audited; no exception is opened.
- A buyer's own "I have paid" claim, credit for call-offs, RFQ orders and a job's purchase, and several
  suppliers in one credit checkout (§9), unchanged.
- Security review (2026-11-23), left: **M6** any service holding `payments:intent:create` (core-api and
  Projects) may open and settle a credit intent, which makes a held hold with no money; a dedicated
  permission (`payments:supplier_credit:settle`, core-api's client only) needs the owner to rotate
  the client in AWS, so it is an owner decision. The buyer's acceptance does not name the terms
  version it saw (a change between view and click is accepted), the release breakdown of a credit
  order is not checked against the hold (nothing moves), a buyer's dispute lifts the overdue block by
  design (D11), and a payment's immutability is by the service, not a trigger (D10).
- Fixed in review: the supplier cannot lift Ops' pause (`ops_hold`, `POST /admin/supplier-credit/:id/resume`);
  an entry keeps the days the buyer accepted; an over-limit approval is only for an order that does
  not fit and within `max_limit_paise`; a purchase approval names supplier credit as its own terms;
  the order is locked before its account on a refund event; a reversal's reason is erased too.
- The batch gate (the stack, smoke and every e2e suite): only the checks have run against this branch.

## 12. Statements: the credit book (TD-17's last part, 2026-11-27)

### Purpose and boundary

TD-18's statement is an account of *what {Brand} keeps for a supplier's orders*. An order on the
supplier's credit puts nothing there (SC1), so its sweep skips it, and until now neither side could
see, for a month, what was drawn on a credit account, what was given back, what the buyer paid and
what it owed at the start and end. This part adds that as a **second book**, the **credit book**:
one per credit account, in rupees *owed by the buying business to the supplier*, with dated,
append-only movements. It is read three ways: the account's statement (the buying business, the
supplier and Ops, each line with its running balance), and a section of the supplier's TD-18
statement with the month's totals by buyer. It moves no money and changes nothing in TD-18's own
account, which still holds only money {Brand} keeps.

TD-12's payment views were already covered by the screens part (`supplierCredit` on the buyer's and
supplier's views of one order) and its check (Y4 to Y7) reads a credit order's hold like any other
(held from creation, refunds completed at once, a release with no payout): nothing there skips a
credit order, so nothing changes.

### Invariants

| # | Invariant |
|---|---|
| CB1 | For every account, at every commit: the sum of its movements = what is owed on its orders (each entry's amount less reversed less paid) less what is paid ahead (`unallocated_paise`), to the paisa |
| CB2 | For any period: opening (every movement before it) + the period's movements = closing; each line's running balance is the one before it plus its amount, and the last one listed is the closing balance when nothing is left out |
| CB3 | A movement is written once and kept as written (a trigger refuses UPDATE and DELETE); its key is the account, the kind and the record it comes from |
| CB4 | A movement is written in the same transaction, under the account's lock, as the change it records (an order placed, given back, a payment recorded or reversed); a change that does not commit writes none |
| CB5 | The credit book and TD-18's account are never added together: the supplier's statement shows the credit book in its own section with its own opening and closing |
| CB6 | The buying business reads its own accounts' statements only, the supplier its own: another's answers 404 (SC7) |

### Movements (signed: + adds to what the buyer owes)

| Kind | Sign | When it is dated | Its record (`ref`) | Written by |
|---|---|---|---|---|
| `drawn` | + | the order placed on credit | the entry | the checkout's `take` |
| `given_back` | − | when Payments' refund event or the lapse was applied | `<entry>:<refund or lapse key>` | `reduce` (D12, SC3) |
| `paid` | − | the day the supplier says it received the money (IST, start of day) | the payment | `record` (D10) |
| `payment_reversed` | + | when the supplier reversed it | the payment | `reverse` (D10) |

A payment counts whole when recorded, whatever share of it is applied to orders: the part no order
takes is paid ahead, which the book holds as a lower balance (it may go below zero: the supplier owes
the buyer). Applying money paid ahead to a new order moves nothing in the book (owed and paid ahead
fall together), and so does the part of a payment that a reversal hands back to paid ahead. A
`given_back` is the change in owed less what went to paid ahead, so CB1 holds even then.

### Data (core-api migration 0225)

- `commerce_supplier_credit_movements` (`ccm_`): `account_id` (FK accounts), `supplier_org_id`,
  `buyer_org_id`, `kind`, `amount_paise` (signed, never 0; + for `drawn` and `payment_reversed`
  only), `occurred_at`, `order_id` (FK orders; set for `drawn` and `given_back`), `payment_id` (FK
  payments; set for `paid` and `payment_reversed`), `ref`, `posted_at`. Unique
  `(account_id, kind, ref)`; indexed by account and by supplier with the time. A trigger keeps rows
  as written. No personal data (ids and amounts; a payment's free text stays on the payment).
- Backfill in the same migration, from the rows there: each entry `drawn` on its creation, its
  reversed amount `given_back` on its last change, each payment `paid` on its day and each reversed
  one `payment_reversed` when reversed. It meets CB1 exactly; the day of a reversal before this
  migration is approximate (the entry's last change). The feature ships off, so none is expected.

### Routes

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/supplier-credit/:accountId/statement` | `org:purchases:read`, the buying business | The account's statement: `?month=` or `?from=&to=` (IST days, TD-18's `range_days_max`) |
| `GET /v1/orgs/:orgId/credit-accounts/:accountId/statement` | `org:money:read`, the supplier | The same |
| `GET /admin/supplier-credit/:accountId/statement` | `commerce:read` | The same, for Ops (D15) |
| `GET /v1/orgs/:orgId/supplier-account/statement` (TD-18's) | `org:money:read` | Gains `credit`: the book's opening, totals by kind and closing over all the supplier's accounts, and the same by buyer; `null` with `locationId` (a payment has no pickup address) |

An account's statement: the account (supplier, buyer, names), the period, opening, the totals by
kind, closing, the lines (oldest first, at most TD-18's `lines_max`, each with its running balance,
when it was dated and when it was written, and the order or payment it names), how many more there
are, and the account's figures now (owed on orders, paid ahead), which make the book's balance today
(CB1). No events; no settings of its own (TD-18's `lines_max` and `range_days_max` apply).

### Screens

- **Web** (`/account/purchases/credit/<account>`, English, Hindi and Kannada drafts): a "Statement"
  panel with the month (earlier and later), opening, what was ordered on credit, given back, paid
  and reversed, closing ("You owe <supplier>" or "<supplier> owes you"), and each line with its
  running balance.
- **Seller Hub** (English): the credit account's page gains the same statement for the buyer;
  `/statement` gains "On your credit: owed to you by buyers", the month's book over all accounts and
  a row per buyer linking to its account, with a note that the platform holds none of this money.
- **Ops**: none (the route is there; Ops' order card stays as built).

### Tests

- `supplier-credit-book-rules.test.ts` (pure, with properties): a statement of any movements cut
  anywhere keeps opening + movements = closing, its running balances step by each amount, two
  periods back to back chain (one's closing is the next one's opening), the totals by kind add to
  the movement; `given_back` is the change in owed less what went to paid ahead; a payment is dated
  at the start of its IST day.
- `supplier-credit-statements.test.ts` (Postgres): an order drawn, part given back by a refund, a
  payment recorded with money paid ahead, a second order taking it, a payment reversed: after each
  step the book agrees with the entries and paid ahead (CB1); the buyer's and the supplier's
  statements of the month with their running balances, the next month's opening; another
  business's and supplier's read answering 404; the supplier's TD-18 statement with the credit
  section by buyer and its held money untouched; the movement kept as written.
- `apps/web/test/supplier-credit.test.tsx`, `apps/seller/test/supplier-credit.test.ts`: the words
  for each kind, the balance's sentence either side of zero, each language for the web.

| Decisions taken unattended (statements) | Why |
|---|---|
| A separate book (`commerce_supplier_credit_movements`) rather than new kinds in TD-18's `commerce_supplier_account_entries` | TD-18's account is per order and per pickup address and means money {Brand} keeps; a payment here is the account's, not an order's, and has no pickup address. Mixing them would break TD-18's I2 by origin and SC1's meaning; two books each reconcile on their own (CB5) |
| The book's balance is owed on orders less paid ahead (may go below zero) | It is the one figure both sides recognise from a supplier's ledger card; CB1 ties it to the rows that decide credit, so it cannot drift |
| A payment is dated on the day the supplier says it received it | The buyer reconciles against its bank by that day. A payment recorded late (up to 400 days back, D10) restates the period it is dated in; each line shows when it was written |
| A `given_back` is dated when the refund or lapse reached the book | That is when the exposure was given back (SC3); Payments completes a credit hold's refund at once |
| The supplier's TD-18 section is per supplier, `null` with a pickup address chosen | A payment names no pickup address, so a per-origin book would not reconcile |
| Lines are capped by TD-18's `lines_max`, and the running balances of those listed stay exact | They are listed oldest first from the opening; the totals always cover every movement |
| Ops get the account's statement route but no new screen | D15 gives Ops reads; the order's card already shows the account, and the card was asked to stay read only |
| Backfill from existing rows in the migration | CB1 holds from the first deployment; the feature ships off, so the approximate day of an older reversal touches no real account |
| No payments migration (0042 unused) | Payments holds nothing for a credit order; the book is Commerce's |

### Left

- The accountant's view of how this receivable, which the platform records and never collects, is
  stated in the supplier's books (and Q2, Q3 above); the book is the supplier's ledger card for each
  buyer, not a tax document.
- A PDF of the account's statement, sending it to the buyer monthly, and a CSV of the credit book
  (TD-18's CSV stays its own account's).
- An e2e test of the statement panels (the existing specs are not extended).
