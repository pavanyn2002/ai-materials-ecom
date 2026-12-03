# Working-capital credit — design

| | |
|---|---|
| **Status** | v1.1, 2026-10-26: **Built** in R3-08 against the defaults in §9 (migration core-api `0129_working_capital`; Payments needs none), with Pro's screens; see "Decisions taken unattended" and "Review fixes (2026-10-26)" |
| **Plan task** | R3-08 |
| **Inputs** | R3 plan §2 W8, row R3-08; R2 plan U6, D29; compliance note §2.9 (Digital Lending Directions: {Brand} as a lending service provider, consent before data is shared, the key fact statement, the lender named, no pooling, repayment between borrower and lender); `trade-credit.md` (R2-20: the business's credit line, its drawdown paying a checkout's intent, TC1–TC7, the lender's figures read and never kept); `financing.md` (R2-18: the `LendingPartner` interface, consent, KFS, the signed webhook and sweep); `procurement.md` (R1-27: a contractor buys a job's materials in Pro, V1–V5); `pro-app.md` (owners alone see money, Q3; a Projects note, not in this tree); `data-rights.md` (§6 parts, the consent hold); `reviews.md` (R3: stats from published reviews only) |
| **Deployable** | `services/core-api` modules `financing` (working-capital applications, the history summary, its monthly sharing and the consent's withdrawal; routes; personal data) and `commerce` (a procurement purchase paid from the line); Pro, the Projects product's app, not in this tree (Money › Working capital, the order check, the purchase) |

---

## In this product

Working-capital credit is a link between the two products of the platform (L12 in
[editions.md](editions.md) §5): a Projects contractor's record pays for goods from the Materials
store. This product is Materials alone and has no vendors (E-D9), so working capital is refused:
its routes answer `FEATURE_OFF`, and no application of the product `working_capital` is made. A
trade buyer's credit line in this product is trade credit ([trade-credit.md](trade-credit.md)). The
code stays in the shared `financing` module, so the line works again when the Projects product is
added and the edition is Combined. The rest of this note is the design as built for that case.

## 1. Purpose and boundary

A **contractor** (a vendor business verified in Network, working through Pro) can ask the lending partner for a **working-capital line** to buy materials. Its owner first consents to share a defined **summary of its record on {Brand}** — the projects and quick jobs it completed, what {Brand} paid out to it over 12 months, its review ratings and how long it has been verified — and, while the line is open, the same summary again once a month so the lender can review the limit. Only then does anything leave {Brand}. The lender decides, sets the limit and its terms (its key fact statement, accepted by the owner who applied). The line is then **the business's credit line of R2-20**: an owner pays a job's materials with it at Pro's order check (or the shop's checkout), the lender pays that checkout's intent into the same holds a payment funds, and the lender's own figures, statements and the repayments it received are shown as it reports them. An owner may **withdraw the consent** at any time: nothing more is shared, and the lender is told.

It does **not**:
- lend, set or keep a limit, record what the contractor owes, or collect a repayment (U6, D29): repayment runs between the contractor and the lender;
- take anything from the contractor's payouts: releases and payouts are computed as before and never read Financing (W8);
- add a second kind of line or a second way to draw: a business has one open line at a time, a trade credit line (R2-20) or a working-capital line, and both draw through R2-20's path (`payWith: 'trade_credit'`);
- collect KYC (the lender's own journey does), send names, GSTIN, PAN, addresses, clients, job sites or any single job or payout;
- build the real lender's integration, an Ops screen for lines, or a {Brand}-side limit review.

| # | Invariant |
|---|---|
| WC1 | Nothing about the contractor goes to the lender before an owner's consent to `lsp-wc-consent-v1` is committed (the application row and its `financing.application.consented` audit, with the fields named); the lender receives only the consented fields: the applicant's verified phone (when there is one), the summary (counts, one payout total, the rating count and average, tenure in months), the limit asked for and the term |
| WC2 | After the application, the summary is sent again only while the line is `accepted` and its consent stands, at most once in 30 days. Withdrawing the consent stops it at once: a send in flight holds the application's row lock, so the withdrawal waits for it (at most the lender's 10-second deadline), and none starts after |
| WC3 | Only an owner (`org:money:manage`) of a **verified vendor** applies; one open application per business, shared with trade credit (`financing_applications_open_uq`) |
| WC4 | The line pays materials only by R2-20's path (TC3–TC7): bought for the business, by one of its owners, the lender paying the checkout's own intent into each share's hold, checked against what the line can pay twice (TC5). Never for goods of a seller organisation the buyer also belongs to (any membership in the session): 422 `TRADE_CREDIT_OWN_GOODS` before anything is held, so a line is not drawn to pay oneself |
| WC5 | {Brand} holds no receivable (TC6): no column, ledger account or posting holds an amount the contractor owes; the limit, what is owed, repayments and statements are read from the lender when shown |
| WC6 | Nothing is netted from payouts: a contractor's milestone and quick-job releases carry the same breakdown with a line as without one, and nothing at {Brand} changes when it repays the lender |
| WC7 | A declined, withdrawn, expired or never-applied contractor keeps the normal payment path: procurement and the shop pay as before (`payWith` defaults to `checkout`); paying with a line it does not have answers `TRADE_CREDIT_NONE` and holds nothing |

## 2. Data model

**core-api (`0129_working_capital`).** `financing_applications` (R2-18's, R2-20's):

- `product` takes `working_capital`; `subject_kind` stays `trade_account` with the business's organisation id, so the line is found, drawn and announced exactly as a trade credit line; `tenure_months` 12; `consent_version` `lsp-wc-consent-v1`; `consent_fields` `phone`, `job_history`, `payouts`, `ratings`, `platform_tenure`, `amount`, `tenure`.
- New `shared_at` (timestamptz): when the lender last received the consented data, for any product (set when it first receives the application, and by each monthly send).
- New `share_attempted_at` (timestamptz): when the sweep last tried a monthly send, whether it went or not (set before the summary is read, outside the send's transaction). The sweep skips a line tried in the last 6 hours and takes the longest untried first, so lines that keep failing never crowd the others out of its batch of 50.
- New `consent_withdrawn_at` (timestamptz): the consent withdrawn; nothing is sent after it (WC2).
- New `consent_notice_at` (timestamptz): when the lender was told of the withdrawal (the sweep tells it if the first try failed).
- New index `financing_applications_share_idx (product, status, shared_at)` for the sweep.

No value of the summary is stored: the fields are named, never kept with their values (as F4). No column holds a limit, balance or repayment (WC5).

**Payments.** No change.

## 3. State machines

The application and drawdown machines are R2-18's and R2-20's, unchanged. The **consent** of a working-capital line: `standing` → `withdrawn` (any owner, while the line is `accepted`; one way; a repeat answers the same). Before acceptance the owner withdraws the application instead, which ends every sending too. Each move is audited in its transaction: `financing.application.consented`, `.sent`, `.shared` (a monthly send, with the fields), `.consent_withdrawn`, `.consent_notice_sent`.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/{orgId}/working-capital` | `org:money:read`, org-scoped | Whether offered (a lender and a verified vendor), the lender's name, the consent (version, text, fields, history window, how often it is sent again), the most one may ask (₹1 crore) and the term, the business's applications of either product (with `product`, `sharedAt`, `consentWithdrawnAt`, the KFS and drawdowns), and the accepted line as the lender reports it (`line`, or `lineUnavailable`) |
| `POST /v1/orgs/{orgId}/working-capital/applications` | `org:money:manage` | `amountPaise`, `consent: { accepted: true, version }`. `CONSENT_REQUIRED` (422), `CONTRACTOR_UNVERIFIED` (409), `FINANCING_OPEN` (409; the same ask the lender never received is sent again), `FINANCING_AMOUNT` (422), `FINANCING_TOO_MANY` (429), `FINANCING_UNAVAILABLE` (503, the consent kept). At most 10 a minute per person (429 `RATE_LIMITED`, PAY-4), as are the consent withdrawal and trade credit's apply: a retry of the same ask reaches the lender without counting against the daily allowance |
| `POST …/working-capital/applications/{applicationId}/consent/withdraw` | `org:money:manage` | Any owner; an accepted working-capital line only (`INVALID_TRANSITION`, 409, otherwise; another business's or product's application answers 404). Idempotent |
| `POST /v1/orgs/{orgId}/trade-credit/applications/{id}/accept`, `…/withdraw`, `GET …/trade-credit/statements` | R2-20's | Act on the business's line whichever product; their application view gains `product` |
| `POST /v1/orgs/{orgId}/projects/{projectId}/procurement/orders` | `org:money:manage` | Gains `payWith: 'checkout' \| 'trade_credit'` (default `checkout`) with R2-20's refusals (`TRADE_CREDIT_OWNER`, `TRADE_CREDIT_OWN_GOODS` (422, WC4), `TRADE_CREDIT_NONE`, `FINANCING_INSUFFICIENT`, `FINANCING_UNAVAILABLE`); the answer's `payment` is then the account the lender pays, and the lender is asked to pay it after the commit |

No new permission: the line is the business's money, as procurement and trade credit (`org:money:read`, `org:money:manage`, owners). No new public route.

## 5. Events

None new. A working-capital application's decisions publish `financing.application.decided.v1` with `subjectKind: 'trade_account'`, as R2-20's. Payments' hold events settle drawdowns through the checkout's hooks, as R2-20's.

## 6. Calls to other modules and providers

- **Financing → `WorkingCapitalPorts`** (wired in app.ts from `working-capital-ports.ts`): `contractor(orgId)` from Network's party (a verified `vendor`); `history(orgId, now)` from Projects (completed projects; quick jobs released), Reviews (`summary`: published reviews only), Network (`verifiedAt`) and Payments through Network's money gateway (the last 12 IST months' statements, `totals.paidOut`).
- **Commerce → Financing**: R2-20's `TradeCreditPayments`, now also from procurement: `prepare` takes `payWith` and the owner's organisations; the route asks the lender after the commit (`requestCredit`).
- **`LendingPartner`** gains `updateHistory({ partnerRef, applicationId, history, signal })` (the consented summary again; called under the application's row lock with a 10-second deadline, `LENDER_DEADLINE_MS`, and the adapter aborts its request when `signal` does) and `consentWithdrawn(partnerRef)` (also bounded by the deadline); `apply`'s product gains `working_capital` and its purpose `{ kind: 'working_capital', ref, history }`. The **mock** gives a working-capital line the credit line's terms (30 interest-free days per drawdown), records each summary it receives (`shared`) and each withdrawal notice (`consentWithdrawals`); `failNext('share')` makes those two fail. For tests it has three hooks: `onApply` (called as an application arrives), `beforeShare` (awaited as a summary arrives, holding it in flight; an aborted call is not recorded) and `onConsentWithdrawn`.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Payments cannot be read for the payouts at application | `FINANCING_UNAVAILABLE`; the consent is kept and nothing is sent; applying again with the same ask sends it |
| The lender is down at application | As R2-18: `FINANCING_UNAVAILABLE`, the consent kept, the same ask sent again |
| The lender or Payments is down at a monthly send | Nothing is sent and `shared_at` stays (it and the `.shared` audit are written in the send's transaction before the lender's call, the last step before the commit, and roll back with it); `share_attempted_at` records the try, and a sweep at least 6 hours later tries again; logged without personal data |
| The lender does not answer a monthly send | The call is abandoned after 10 seconds (`LENDER_DEADLINE_MS`) as the lender being unavailable: its signal aborts the adapter's request, the transaction rolls back and the row lock is released. A drawdown, acceptance or withdrawal waiting for the lock goes on then |
| The consent is withdrawn while a monthly send is in flight | The send holds the row lock; the withdrawal commits after it (or after the deadline abandons it), and nothing is sent after the withdrawal. A send abandoned at the deadline may already have reached the lender: it began while the consent stood, and the withdrawal's notice follows it |
| A checkout's drawdown or a withdrawal waits on the row lock | It waits at most 15 seconds (`LINE_LOCK_WAIT_MS`, `lock_timeout` for that statement only, longer than any lender call under the lock), then fails cleanly with `FINANCING_UNAVAILABLE` (503, "try again in a minute"); nothing is held |
| The lender cannot be told of a withdrawal | The withdrawal stands (nothing more is sent); the sweep tells the lender later (`consent_notice_at`). A notice that fails to be recorded is logged and the sweep goes on with the others |
| Two identical procurement orders at once (the same idempotency key) | The second replays the first purchase and lets its own stock and promotion holds go at once, as the shop's checkout does |
| The business already has a trade credit line | `FINANCING_OPEN`: one line per business; Pro shows that line and pays materials with it |
| The contractor is suspended or no longer verified | No new application (`CONTRACTOR_UNVERIFIED`); drawing follows R2-20 (a suspended business buys nothing on trade terms); an accepted line stays the lender's to end |
| Paying with the line fails at the order check | Nothing is held (R2-20's checks come first); the owner pays the normal way |
| A drawdown is late, lapses or fails | R2-20's TC7: the checkout lapses and takes nothing from the line |

## 8. Tests

- **core-api `test/financing-rules.test.ts`** (unit and property): the months whose payouts the summary counts (12 distinct, consecutive, ending with the IST month); whole months of tenure (never negative, monotone in time); when a monthly send is due (accepted, consent standing, 30 days on; never after a withdrawal, for any dates); the purpose sent carries exactly the summary's keys (WC1, property).
- **core-api `test/working-capital.test.ts`** (integration, the mock lender): the consent before the lender is called and exactly the consented summary from Projects, Reviews, Network and Payments (WC1), with the application row and its `consented` audit already committed when the lender's `apply` runs (read on another connection in the mock's hook); refusals (not a vendor, unverified, another consent, too much, a member, an accountant who reads) with nothing sent; Payments down, and the lender down, at application (the consent kept, the same ask sent again); one open line per business across both products (`FINANCING_OPEN` both ways), the consent route answering 404 for the business's trade line and 403 for an accountant; the monthly send, its audit, and the consent's withdrawal stopping it, telling the lender (again by the sweep when it was down), refused before acceptance; the withdrawal held back while a send is in flight and nothing sent after it (WC2's race); a lender that never answers abandoned at the deadline, with a drawdown made meanwhile going through and nothing recorded as sent; a failing send not tried again within 6 hours; one notice that cannot be recorded not stopping the others; **the plan's verify**: a job's materials bought in Pro's path paid by the lender into the holds, the drawdown paid with the checkout, the lender's figures and statement moving with a repayment while {Brand}'s records do not (WC5); a declined, a withdrawn and a never-applied contractor buying for the job the normal way and refused the line with nothing held (WC7); a milestone released with the same breakdown while the contractor owes the lender, the lender's figures untouched (WC6). The data-rights part's export, blockers, held consent records, and a consent still in force held to a year after its line's term.
- **core-api `test/procurement.test.ts`** keeps its cases on the shared `procurement-fixtures.ts`, and two identical orders at once hold stock once.
- **Pro `test/working-capital.test.ts`** (unit; Projects, not in this tree): the line's state in words, the KFS rows, the consent's state, when the order check offers the line and how it names it (a working-capital line, or R2-20's credit line), the rupee amount asked for.

## 9. Open questions (built against the defaults; the owner confirms before deploy)

| # | Question | Default built against |
|---|---|---|
| Q1 | The lending partner for working capital | R2-18's NBFC under the same LSP agreement, with a working-capital line product, a drawdown API that pays a named account at once, a history-update endpoint and a consent-withdrawal notice; the mock until then |
| Q2 | What the summary shares | Projects completed and quick jobs released (all time), payouts settled to the contractor's bank over 12 months (one total), the published reviews' count and average, whole months since verification. No names, clients, sites, single jobs or payouts |
| Q3 | How often it is shared again | Every 30 days while the line is open and the consent stands; never after a withdrawal |
| Q4 | Who may withdraw the consent | Any owner of the business (it is the business's record); the applicant's phone goes only with the application |
| Q5 | The most one may ask, and the term | ₹1 crore (as trade credit) for 12 months; the lender's KFS says what it grants |
| Q6 | A minimum record before applying | None at {Brand}: the lender decides on the summary |
| Q7 | Consent text | `lsp-wc-consent-v1` (§10), reviewed by counsel with the LSP terms (R2-71) |

## 10. Consent text (`lsp-wc-consent-v1`)

"I ask {Brand} to send my verified mobile number, a summary of my business's record on {Brand} (the projects and quick jobs it completed, what {Brand} paid out to it over the last 12 months, its review ratings and how long it has been verified), and the limit and term I ask for to {lender}, a regulated lender, so it can assess a working-capital line for materials; and to send the same summary again once every 30 days while the line is open, until an owner of my business withdraws this consent. {Brand} is the lender's lending service provider: it does not lend, set the limit, decide or collect repayments, and never takes repayments from my payouts. The line, its key fact statement, any cooling-off period and its repayments are between my business and the lender."

## Known limits

- The mock lender counts a drawdown as owed when it is asked to pay (R2-20's limit); a real lender's figures count what it paid out and got back.
- Pro has no stand-in for the lender's transfer: in the local stack a purchase paid with the line waits until the mock's transfer is posted to Payments' mock webhook (tests do); the purchase says the lender is paying it.
- Payouts in the summary take 12 calls to Payments' monthly statement (one per month); a summary endpoint at Payments would make it one.
- The withdrawal of consent is per application: a later application asks for consent again.

## Owner follow-ups

- **Procurement (Q1):** a lender's working-capital product, its history-update and consent-withdrawal endpoints, and its KFS for the product; the lender reports {Brand}'s app on CIMS. Drawdowns paid gross (R2-20's review 5).
- **Legal (R2-71):** the consent text (§10), its monthly re-sharing, and the summary's fields (Q2, Q3).

## Decisions taken unattended (R3-08, 2026-10-26)

| # | Decision | Why |
|---|---|---|
| D-R3-08-1 | **A working-capital line is the business's credit line of R2-20** with its own product (`working_capital`), consent and summary: same table, subject kind, open-line index, drawdowns, KFS acceptance, withdrawal, statements and checkout hooks | Generalise rather than copy: drawing, TC5, the lender's figures and the lapse paths are already proven; the lender still learns the product |
| D-R3-08-2 | **One open line per business**, of either product | Two lines would need a choice at every checkout and two limits to keep apart; a contractor with a trade line already pays materials with it |
| D-R3-08-3 | **No new `payWith` value**: `trade_credit` means "the business's credit line" | No change to the checkout's check constraint or its views; the line's product is the application's |
| D-R3-08-4 | **The summary is computed when sent, never stored** (counts, one payout total, rating count and average, tenure in months) | WC1's minimum; as F4, the fields are named and their values not kept |
| D-R3-08-5 | **Sharing again monthly while the line is open**, the purpose of the consent's withdrawal; the send holds the application's row lock so a withdrawal never races it | W8's "the partner sets a limit" needs a current record; "no data shared without consent" needs the stop to be exact |
| D-R3-08-6 | **The consent is withdrawn on an accepted line only**; before that the application is withdrawn | Before acceptance nothing is sent again except the same ask the lender never received, which withdrawing the application ends |
| D-R3-08-7 | **The lender is told of a withdrawal**, retried by the sweep (`consent_notice_at`) | The withdrawal must reach the lender even when it is down at that moment |
| D-R3-08-8 | **Pro's order check offers the line** (procurement gains `payWith`), and the shop's checkout already does | W8: "used for materials at checkout"; contractors buy materials for jobs in Pro |
| D-R3-08-9 | **No new permission, event or id prefix** | The business's money permissions, R2-20's decided event and the `fin`/`fdb` ids cover it |
| D-R3-08-10 | **Financing's data-rights part** exports the person's applications (what they consented to, when, and its withdrawal) and holds them on erasure as consent records (`HOLD_REASONS.consent`, a year after the consent ends) | Proof of consent given and withdrawn (DPDP Act s.6(10)) is the record a lending service provider must keep; nothing in it names anyone else |
| D-R3-08-11 | **Payouts read through Network's money gateway**, Payments' statement per month | Payments needs no change; the cost is twelve reads at application and once a month |
| D-R3-08-12 | **A consent still in force is held as its own class**, `financing consents in force`, while it stands; its until-date is a year after the latest it can stand as known at the erasure: the end of its line's (or loan's) term counted from acceptance (from the offer's end, or now, while the terms wait), never before now. A withdrawn consent, or one whose application closed, is held a year from the withdrawal or the closing (`financing consents`) | The data-rights contract's `LegalHold` has no open-ended form (an until-date is required) and no purge acts on it yet (its Q7); a separate class tells Ops the hold lasts while the consent stands, and the date is the best bound known rather than "now", which the review found would understate it |
| D-R3-08-13 | **A 10-second deadline on lender calls made under the application's row lock**, and a 15-second `lock_timeout` for the drawdown, the application's withdrawal and the consent's withdrawal waiting on that lock | A hung lender must not block the business's checkouts; the waiters fail cleanly with `FINANCING_UNAVAILABLE` instead of hanging, and WC2 holds (a send in flight still blocks a withdrawal; none starts after it) |
| D-R3-08-14 | **A failed monthly send waits 6 hours** (`share_attempted_at`), the longest untried first | Fair to every line in a batch without a queue; a line that keeps failing costs twelve Payments reads per try at most four times a day |
| D-R3-08-15 | **The order check names the line by its product**: "your working-capital line" or "your credit line"; the purchase waiting for the lender says "your business's credit line" | One line per business of either product (D-R3-08-2) pays materials; a trade credit business is never told it has working capital |

## Review fixes (2026-10-26)

The code review of R3-08 found seven points; all are fixed on `feat/r3-08`:

1. **A hung lender under the row lock** (medium): the monthly send's lender call has a 10-second deadline with an abort signal, failing as `FINANCING_UNAVAILABLE` and rolling back; the drawdown and both withdrawals wait at most 15 seconds for the lock (D-R3-08-13, §7).
2. **Order of the send's writes**: `shared_at` and the `.shared` audit are written first and the lender's call is the last step before the commit, so a failure rolls all back (§7).
3. **The sweep**: each withdrawal notice is tried on its own (one failure is logged and the rest go on), and a failed monthly send waits 6 hours by the new `share_attempted_at` (0129; D-R3-08-14).
4. **Erasure of a consent in force**: held as its own class to a year after the line's term instead of as if it ended at the erasure (D-R3-08-12).
5. **A replayed procurement order** lets its own holds go, as the shop's checkout does (§7).
6. **Pro's order check** names the line by its product (D-R3-08-15).
7. **Tests** for WC2's race, the deadline, WC1's commit order, `FINANCING_OPEN` across products, the consent route's 404 and 403, the lender down at application, WC7 on the procurement path, the notice loop and the retry wait (§8).
