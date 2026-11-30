# Trade credit — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-24: **Built** in R2-20 against the defaults in §9 (migration core-api `0121_trade_credit`; Payments needs none); checks green on the gate VM (realestate-checks-20261025-004558-b7b202f6: lint, typecheck, contracts, authz and the focused tests, with module boundaries); the stack's e2e (`apps/web/e2e/trade-credit.spec.ts`) runs with the batch gate |
| **Plan task** | R2-20 |
| **Inputs** | R2 plan §6 row R2-20, U6, D29, §5.4; compliance note §2.9 (Digital Lending Directions: {Brand} as a lending service provider, consent, the key fact statement, no pooling, repayment between borrower and lender); `financing.md` (R2-18: the `LendingPartner` interface, consent, KFS, disbursals, the signed webhook and sweep, decisions 7–9 and the known limits); `trade-accounts.md` (R1-14: verified trade buyers, T1–T5, Q1, Q3); `trade-extras.md` (the business's monthly statement); `bank-transfers.md` (R2-22: B1–B4); `marketplace-orders.md` (split intents, M1–M3); `promotions.md` (the contribution leg) |
| **Deployable** | `services/core-api` modules `financing` (credit line applications, drawdowns, the lender's line and statements; routes) and `commerce` (paying a checkout with trade credit); `services/payments` (a lender-paid bank-transfer intent may carry shares); `packages/contracts` (the decided event's subject kind); `apps/web` (the trade credit page, checkout, the order page) |

---

## 1. Purpose and boundary

A verified trade account (R1-14) can buy on credit. Its owner applies to the **lending partner** (R2-18's) for a credit line, consenting first to what is shared; the lender decides and sets the limit and terms, shown as its key fact statement and accepted by the owner. At checkout an owner of the business chooses **trade credit**: the lender pays the checkout's intent on the business's behalf into a virtual account opened for that payment alone, so its money lands in **the same holds** a customer's payment funds, one per seller order, and from there the order holds, refunds and releases as any order. The business repays the lender on the lender's terms; the page shows the lender's figures, repayments and statements as the lender reports them.

It does **not**:
- lend, set a limit, keep a balance owed, record a receivable or collect a repayment (D29, U6): the limit and what is owed are the lender's, read from it when shown; repayments run between the business and the lender, never through {Brand};
- pool money: a drawdown pays one checkout's virtual account at the aggregator's escrow, never {Brand}'s bank;
- collect KYC: the lender's own journey does (`continueUrl`);
- let a member who is not an owner draw on the business's credit, or combine it with a no-cost EMI plan;
- build working-capital credit (R3 §9) or an Ops screen for lines (an API read is not added either; Ops see drawdowns in the audit log and Payments' intents).

| # | Invariant |
|---|---|
| TC1 | Nothing about the business goes to the lender before its owner's consent is recorded (the consent row commits first, `lsp-trade-consent-v1`); the lender receives only the consented fields: the owner's verified phone (when there is one), the business's purchase history over 12 months (the goods with GST its paid checkouts bought, and what of them was paid out to sellers), the limit asked for and the term. No name, GSTIN, PAN, address or line item |
| TC2 | A line is applied for only by an owner of a **verified** trade account (Network's party `verified`, kind `trade_buyer` or `vendor`, as T1); one open application per business |
| TC3 | A checkout is paid with trade credit only when it is bought for that business (T1), by one of its **owners** (the session's membership role), without a no-cost EMI plan, from the business's **accepted** line, and never for goods of a seller organisation the customer belongs to (`TRADE_CREDIT_OWN_GOODS`, working-capital-credit.md WC4) |
| TC4 | The lender pays the checkout's own intent: a bank-transfer intent with `payer: 'lender'` and a share per seller order (and installation); its one credit funds every share's hold at its own amount, as one capture does, with {Brand}'s promotion contribution posted beside it. Each hold is then held, refunded (to the account that paid, the lender's, B4) and released exactly as a captured checkout's |
| TC5 | A drawdown never exceeds what the line can pay: the lender's available limit (never above its sanction) less the drawdowns asked for that have not reached their order, checked before anything is held and again under the line's row lock in the checkout's transaction, so two checkouts at once never overdraw it |
| TC6 | {Brand}'s books show no receivable from the buyer: no ledger account, posting or table holds an amount the buyer owes; Payments posts the lender's credit as F1 (funds at the aggregator, held for the customer), the same as any payment |
| TC7 | A lapsed checkout, or a drawdown the lender reports failed, takes nothing from the line: the drawdown lapses or fails, the intent is given up (F7 of R2-18), and the checkout lapses as any unpaid checkout |

## 2. Data model

**core-api (`0121_trade_credit`).**

- `financing_applications` (R2-18's): `subject_kind` takes `trade_account` (its `subject_id` the business's organisation id), `product` `credit_line`, `tenure_months` 12 (the line's term before the lender reviews it), `consent_version` `lsp-trade-consent-v1`, `consent_fields` `phone`, `trade_history`, `amount`, `tenure`. `customer_id` is the owner who applied. No new column: the KFS jsonb gains an optional `interestFreeDays`.
- `financing_disbursals`: `milestone_id` and `hold_id` become nullable; new `checkout_id` (unique where set). A row is a milestone's disbursal (milestone and hold) or a checkout's drawdown (checkout, its intent; the shares' holds are Payments'), checked: `(milestone_id is null) <> (checkout_id is null) and (milestone_id is null) = (hold_id is null)`.
- `commerce_checkouts`: `pay_with` (`checkout` | `trade_credit`, default `checkout`), checked with the buyer (`trade_credit` needs `buyer_org_id` and no `emi_plan`). Added `NOT VALID` (every existing row has the default, and migrations run in one transaction, so a `VALIDATE` there would scan under the same lock); the next release may validate it.

No column holds a limit, balance or repayment (TC6). What a line can pay is computed from the lender's answer and the drawdowns `requested`.

**Payments.** No migration. `POST /v1/payment-intents` takes `payer: 'lender'` (bank transfers only); it is hashed with the request (only when given, so earlier keys replay) and audited on the intent's creation.

## 3. State machines

R2-18's, unchanged. **Application:** `submitted` → `approved` | `declined`; `approved` → `accepted` | `withdrawn` | `expired` | `declined`; `accepted` → `withdrawn` (only while no drawdown is `requested` or `paid`) | `declined` (the lender ends the line). **Drawdown** (a disbursal): `requested` → `paid` (the checkout is paid: its first share held) | `lapsed` (the checkout lapsed) | `failed` (the lender reported it; the intent is given up). Each move is audited (`financing.application.*`, `financing.disbursal.*` with `checkoutId`) in its transaction; the application's moves publish `financing.application.decided.v1` with `subjectKind: 'trade_account'`.

## 4. Money and the lender's figures

**Paying (TC3–TC5).** The checkout is priced as any (tier prices, promotions, installations); `payPaise` is what the lender pays. Before anything is held, core-api reads the lender's line (`creditLine`) and checks `min(available, sanctioned) − Σ requested ≥ payPaise`. Payments opens the intent with `method: 'bank_transfer', payer: 'lender'` and the shares, expiring with the checkout's own window (`checkout.payment.window_minutes`, not the 72-hour transfer window: stock is held for it, and the lender pays by API). The checkout and its seller orders commit with the drawdown (`requested`), checked again under the application's row lock. After the commit the lender is asked to pay the account (`disburse`, idempotent on the drawdown id); a lender that does not answer is asked again by R2-18's sweep every 15 minutes while the window is open.

**Funding.** The lender's credit is a bank transfer like any (B1–B3): F1 for its amount; while the intent is open, a credit of at least the amount funds every share's hold at its own amount (`payments.hold.held.v1` per share), its excess refunded; a short one is refunded at once; a late one (after the window) refunded in full with a `LATE_PAYMENT` break. A promotion's contribution posts with the credit that funds the holds (Dr `promotion_expense`), never with one that funds nothing.

**After.** The holds are a captured checkout's: sellers accept, deliver and are released after their windows with the same breakdown; returns and claims refund to source, which is the lender's account (B4), reducing what the business owes the lender. Nothing at {Brand} changes when the business repays the lender.

**The lender's figures.** `creditLine(partnerRef)` answers the limit, what is outstanding, what is available, the next repayment due and the repayments received; `statements(partnerRef)` the lender's statements (period, opening, drawn, repaid, closing, due date, its own copy). Both are read when the owner opens the page, never stored. "Left to use" is TC5's figure; "being paid now" the drawdowns `requested`.

## 5. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/{orgId}/trade-credit` | `org:money:read`, org-scoped | Whether offered (a lender and a verified business), the consent (version, text, fields, history window), the most one may ask (₹1 crore) and the term, the applications with their drawdowns and KFS, and the accepted line as the lender reports it (`line`, or `lineUnavailable`) |
| `POST /v1/orgs/{orgId}/trade-credit/applications` | `org:money:manage`, org-scoped | `amountPaise`, `consent: { accepted: true, version }` (`CONSENT_REQUIRED` otherwise). `TRADE_ACCOUNT_UNVERIFIED` (409), `FINANCING_OPEN` (409; the same ask the lender never received is sent again), `FINANCING_AMOUNT` (422), `FINANCING_UNAVAILABLE` (503, the consent kept) |
| `POST …/applications/{applicationId}/accept` | `org:money:manage` | By the owner who applied and consented only (`FINANCING_NOT_APPLICANT`, 403; review M2); `kfsVersion` as shown (`KFS_CHANGED`, `FINANCING_EXPIRED`). Another business's application answers 404 |
| `POST …/applications/{applicationId}/withdraw` | `org:money:manage` | Any owner of the business; refused while a drawdown is `requested` or `paid` (`FINANCING_IN_USE`). Another business's application answers 404 |
| `GET /v1/orgs/{orgId}/trade-credit/statements` | `org:money:read` | The lender's statements of the line accepted last; 503 while the lender cannot be read; documents as https links only |
| `GET /v1/cart/trade-credit` | user | For the checkout page: whether the cart's business can pay with its line now (`no_business`, `not_owner`, `none`, `unavailable`, `ready` with the lender and what is left) |
| `POST /v1/checkouts` | user | Gains `payWith: 'checkout' \| 'trade_credit'`. `TRADE_CREDIT_BUSINESS` (422), `TRADE_CREDIT_OWNER` (403), `TRADE_CREDIT_EMI` (422), `TRADE_CREDIT_OWN_GOODS` (422), `TRADE_CREDIT_NONE` (409), `FINANCING_INSUFFICIENT` (409, with `leftToUsePaise`), `FINANCING_UNAVAILABLE` (503); the answer's `payment` is the account the lender pays. Checkout views gain `payWith` |
| `POST /v1/checkouts/{id}/pay` | user | A trade credit checkout replays its lender-paid intent (the web uses it only for the development stand-in) |
| Payments `POST /v1/payment-intents` | service | Gains `payer: 'lender'` (bank transfers only, `PAYER_INVALID` otherwise), which allows `shares` on a bank transfer |
| `POST /v1/webhooks/lending/{provider}` | public, signed | R2-18's: the lender's decisions and failed drawdowns, matched by our id or its reference; unknown references answered non-2xx |

No new permission: the line is the business's money, as its monthly statement (`org:money:read`, `org:money:manage`, owners). No new public route.

## 6. Calls to other modules and providers

- **Financing → Network** (app.ts): `account(orgId)` from `network.tradeBuyers` (verified `trade_buyer` or `vendor`). **Financing → Commerce**: `history(orgId, since)` from `checkouts.tradeSpend` and `releasedTradeSpend` (as Ops' tier view reads them).
- **Commerce → Financing** through `TradeCreditPayments` (`commerce/ports.ts`), wired in app.ts: `forCheckout`, `prepareDraw` (before the checkout's transaction), `draw` (in it), `requestPayment` (after it), `onCheckoutPaid` and `onCheckoutLapsed` (in the payment event's transaction, as RFQs' hooks). Neither module imports the other.
- **`LendingPartner`** (R2-18) gains `creditLine(partnerRef)` and `statements(partnerRef)`; `apply` takes `purpose: { kind: 'trade', ref, history }` beside the project purpose; `disburse` pays any intent's account. The **mock** gives a credit line 30 interest-free days per drawdown in its KFS, counts what it paid out less the repayments recorded with `repay` (tests and the stand-in) as outstanding, and states each calendar month with activity; `failNext('read')` makes its reads fail.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The lender cannot be read at checkout | `FINANCING_UNAVAILABLE`; nothing is held; the buyer can pay another way. The checkout page does not offer the line |
| Two checkouts at once on one line | Each reads the lender, then the line's row lock serialises their drawdowns; the later one counts the earlier `requested` one and is refused if the line cannot pay both (TC5) |
| The lender has paid but its credit has not arrived | The drawdown is `requested` and counted, and the lender's outstanding counts it too: the line looks smaller for that moment, never larger |
| A drawdown is paid between the lender's read and the next checkout's commit | The lender's figure was read after the paid drawdowns were listed; one paid since is counted as on its way at the commit, so a stale figure never lets the line pay twice |
| The lender is down when asked to pay | The drawdown waits unasked; the sweep asks every 15 minutes while the window is open, never once the intent is paid, closed or within 5 minutes of closing (review M1, milestones too); the window's end lapses the checkout and the drawdown (TC7) |
| The lender reports a failed drawdown | The drawdown fails; the intent is given up at Payments, whose expiry events lapse the checkout; a transfer after that is late and refunded to the lender (B3) |
| The lender pays a different amount | B2: short refunded at once; excess refunded |
| The buyer pays the account themselves | It funds the checkout as a bank transfer would (B1); the lender's later transfer is late and refunded to it (as R2-18's known limit) |
| The owner leaves the business, or Ops suspend it | The checkout is refused as for any trade purchase (T1); an accepted line stays the lender's to end |
| A decision repeats or comes out of order | Applied once by state, as R2-18 |

## 8. Tests

- **Payments** (`test/lender-transfers.test.ts`, integration): a lender-paid intent opens one account with a hold per share, keeps the checkout window, replays by key (another payer is another request); a customer's transfer still pays one hold, and `payer` only with a bank transfer; one credit funds every share with its own held event; a promotion's contribution posts with the funding credit only; short and excess credits; the window lapsing every share, a late credit refunded with a break; a partial refund of a promoted share returning its contribution; a second credit after funding refunded as a duplicate with no second contribution; **the plan's verify**: a credit purchase refunds a return to the lender's account and releases another seller with the same breakdown and payout as a captured checkout, and every posting naming the buyer is on `customer_holds` or `refunds_payable` (liabilities), none on an asset account, and the chart has no account for credit to anyone.
- **core-api** (`test/trade-credit.test.ts`, integration with the mock lender): consent before the lender is called, exactly the consented fields (TC1), the KFS with interest-free days, the lender down after consent; refusals (unverified, another consent, too much, a member); **the plan's verify**: the lender pays a two-seller checkout into the same holds, the drawdown is paid when the holds are, the orders are released after delivery as any order, the lender's figures move with a repayment while {Brand}'s records do not, and the lender's statement; who may draw and a line too small, nothing held (TC3); a drawdown on its way counted against the line (TC5) and asked again by the sweep; a lapsed checkout and a failed drawdown (TC7); two checkouts at once on a line that covers one; the sweep not asking once the window is closing or closed; only the applicant accepting; another business's application answering 404. `test/financing-rules.test.ts`: TC5's figure (property).
- **Web**: `test/trade-credit.test.ts` (unit: the credit KFS rows, the lender's figures, dates, the checkout's choice); `e2e/trade-credit.spec.ts` (stack): a firm verified, a line applied for with the consent and accepted, a checkout bought for the firm paid with trade credit, the stand-in lender's transfer, the order paid, and the credit page showing the drawdown paid and what the firm owes the lender.

## 9. Open questions (built against the defaults; the owner confirms before deploy)

| # | Question | Default built against |
|---|---|---|
| Q1 | The lending partner for trade credit | R2-18's NBFC under the same LSP agreement, with a credit line product and a drawdown API that pays a named account at once (IMPS or its own rails); the mock until then |
| Q2 | Whether paying a checkout's virtual account at the aggregator's escrow is "direct to the borrower's beneficiary" under the Directions | Yes, as R2-18 decided for milestones: the money pays the business's purchase into escrow for its sellers, never {Brand}'s bank; counsel confirms with the LSP terms (R2-71) |
| Q3 | The line's term | 12 months, then the lender reviews it; the lender's KFS says its own |
| Q4 | Who may draw | The business's **owners**; members buy for it but pay another way. A per-member allowance is for later |
| Q5 | The history shared | 12 months of paid trade purchases and what of them was paid out to sellers; nothing that names the business or its clients |
| Q6 | The time the lender has to pay | The checkout's window (30 minutes by default): the stock is held for it. A lender that pays slower needs a longer window for credit checkouts (a setting) |
| Q7 | Consent text | `lsp-trade-consent-v1` (§10), reviewed by counsel with the LSP terms |
| Q8 | The most one may ask | ₹1 crore; the lender sets what it grants |

## 10. Consent text (`lsp-trade-consent-v1`)

"I ask {Brand} to send my verified mobile number, my business's purchases on {Brand} over the last 12 months (what it bought and what was delivered and paid out), and the credit limit and term I ask for to {lender}, a regulated lender, so it can assess a credit line for my business. {Brand} is the lender's lending service provider: it does not lend, set the limit, decide or collect repayments. The credit line, its key fact statement, any cooling-off period and its repayments are between my business and the lender."

## Known limits

- **The line looks smaller while drawdowns are in flight** (review 4): a drawdown the lender has paid but whose money has not reached the order is counted twice for that moment (in the lender's outstanding and as on its way), so "left to use" and a checkout's check are conservative until the credit lands.
- **A used line cannot be withdrawn** (review 7): once the lender has paid from it, closing it is the lender's (`FINANCING_IN_USE`), and while it stays `accepted` the business cannot apply again (one open application per business). Whether owners may close a repaid line here is an owner question (with procurement: the lender's close API).
- **The decided event widened in place** (review 8): `financing.application.decided.v1`'s `subjectKind` gained `trade_account` without a v2; nothing consumes it yet, so no consumer breaks. A consumer added later reads both kinds.
- **A credit between the lender's failure and the give-up** (review 9): if the lender reports a drawdown failed and its transfer still arrives before the intent is given up, the credit funds the checkout (B1) and the drawdown stays `failed` though paid; Finance sees the paid checkout against a failed drawdown in the audit. After the give-up such a transfer is late and refunded (B3).
- **Who is an owner** is read from the session's principal, which core-api caches for at most 60 seconds (`@platform/authz` `remoteAuthenticator`, `cacheMs` 60 000): an owner removed from the business can draw for up to a minute after. Short enough not to re-read Identity at draw time (review 6).

- The mock lender counts a drawdown as owed when it is asked to pay, whether or not its transfer arrives; a real lender's figures count what it paid out and got back.
- Credit lines are not in the data-rights export (as R2-18's applications); they hold the ask, the consent and the lender's terms, no KYC and no phone.
- A checkout's `payWith` is fixed when it is placed: a lapsed trade credit checkout is checked out again, by credit or otherwise.

## Owner follow-ups

- **Procurement:** a lender's credit line product with a drawdown API that pays a named account within the checkout window, `creditLine` and statement reads, and webhooks for decisions and failed drawdowns; its KFS for credit lines (interest-free days). The lender reports {Brand}'s app on CIMS. **Drawdowns must be paid gross** (review 5): a lender that nets its fee from the transfer pays short, which B2 refunds at once, so every such drawdown would fail; fees are billed to the business separately.
- **Owner question:** whether a repaid line may be closed (and a new one applied for) from {Brand}'s page (known limits, review 7).
- **Legal (R2-71):** the trade consent text; the LSP agreement's coverage of credit lines; Q2's reading of paying the aggregator's escrow on the borrower's behalf; the owner-only rule (Q4).
- **Configuration:** if the lender pays slower than the checkout window, a separate window for credit checkouts (Q6).

## Decisions taken unattended (R2-20, 2026-10-24)

1. **The lender's figures are read, never kept.** The limit, what is owed, repayments and statements come from `creditLine` and `statements` when shown; {Brand} stores only the application, consent, KFS and drawdowns (TC6).
2. **What a line can pay** is the lender's available (capped at its sanction) less drawdowns on their way, checked twice (before holding anything and under the row lock), rather than a running balance of {Brand}'s (TC5).
3. **Payments' gap closed with `payer: 'lender'`:** only a lender-paid bank transfer may carry shares, and it keeps the checkout's window; a customer's transfer still pays one hold, and R2-18's milestone and R2-66's escrow paths are untouched. No Payments migration was needed.
4. **Owners draw, members do not** (Q4), checked against the session's membership role; the routes use the business's money permissions, so no new permission.
5. **The drawdown follows the checkout**, through commerce hooks in the payment event's transaction (paid with the checkout, lapsed with it), rather than Payments' hold events, since a checkout's holds are its shares'.
6. **The KFS gains an optional `interestFreeDays`**; the rest of R2-18's KFS reads for a credit line as "if the whole limit is used".
7. **`payWith` is a column on the checkout**, so its replays (`pay`) open the same lender-paid intent and the order page says who pays.
8. **The owner who applied accepts the terms** (review M2): the consent and the KFS acceptance are the same person's; any owner may withdraw.
