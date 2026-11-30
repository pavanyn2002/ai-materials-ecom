# EMI, pay-later and bank offers — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-24: **Built** in R2-18 against the defaults in §9 (migrations core-api `0119_financing`, Payments `0024_checkout_options`); checks green on the gate VM (realestate-checks-20261024-220855-e38f6e49); the stack's e2e (`apps/web/e2e/financing.spec.ts`) runs with the batch gate |
| **Plan task** | R2-18 |
| **Inputs** | R2 plan §6 row R2-18, U4, U6, D23, D29, §5.2, §5.4; compliance note §2.9 (Digital Lending Directions: {Brand} as a lending service provider, consent, the key fact statement, no pooling); `promotions.md` (R2-03: {Brand}'s contribution, `promotion_expense`, P1–P7); `payments-ledger.md` (intents, holds, F1, F6, §7 the provider); `bank-transfers.md` (R2-22: virtual accounts, B1–B4); `configuration.md` (the register) |
| **Deployable** | `services/payments` (the aggregator's checkout options, EMI-only orders, the offer and EMI plan a capture reports; migration `0024_checkout_options`); `services/core-api` modules `pricing` (no-cost EMI promotions, the EMI arithmetic), `commerce` (EMI options for the cart, a no-cost EMI checkout) and the new `financing` (applications, consent, key fact statements, disbursals, the `LendingPartner` interface and its mock; migration `0119_financing`); `packages/contracts` (events); `apps/web` (product page, cart, checkout); `apps/ops` (the no-cost EMI promotion form) |

---

## 1. Purpose and boundary

Customers can spread a payment. Three ways, all through regulated partners (U6), never from {Brand}'s books:

1. **EMI and pay-later at checkout.** The payment aggregator's own checkout methods: card EMI (the issuing bank lends), cardless EMI and pay-later (the aggregator's lending partners). The aggregator captures the whole amount from the lender; {Brand}'s ledger sees an ordinary capture. The storefront shows **EMI estimates** on product pages and in the cart from the aggregator's plans.
2. **No-cost EMI.** A {Brand}-funded promotion (D23, U4) of a new kind, `no_cost_emi`: the customer picks an EMI plan (bank and months) at checkout; Pricing computes the **interest subvention**, the interest the bank would charge on the eligible goods for that plan; {Brand} pays it into the holds as its **contribution** (R2-03's leg, `promotion_expense`); the customer finances the rest, and their instalments add up to the eligible goods' price. The aggregator's order is restricted to that EMI plan.
3. **Bank offers.** The aggregator's Offers product, **funded by the issuing bank** (D23): shown in the cart and at checkout, applied by the aggregator. The aggregator settles the order's whole amount to {Brand}, so no {Brand} money moves for them; the offer a capture used is recorded.

R2-18 also built the `financing` module: applications to a lending partner through a
`LendingPartner` interface (+ deterministic mock), with the customer's **explicit consent**
recorded before anything goes to the lender and the lender's **key fact statement** shown and
accepted. Its first use was a loan towards a building project, paid into the project's milestones.
That use belongs to the platform's other product, Projects: in this product its routes answer
`FEATURE_OFF` ([editions.md](editions.md) §5, L12). The module stays whole because trade credit
(R2-20, [trade-credit.md](trade-credit.md)) and invoice discounting use the same interface and
tables.

It does **not**:
- lend, keep a credit limit, record a receivable or collect a repayment: the loan, its repayments and any cooling-off exit run between the customer and the lender (D29, U6); {Brand}'s ledger never has a loan account;
- pool money: a lender's disbursal goes into one intent's virtual account at the aggregator's escrow, never into {Brand}'s bank;
- collect KYC (PAN, date of birth, income): the lender's own journey does (its `continueUrl`), so {Brand} keeps none of it;
- build trade credit: R2-20 does, on this interface and these tables (`trade-credit.md`): a `credit_line` application by a trade account, and `disburse` paying a checkout's lender-paid intent;
- show seller-funded EMI or let Ops edit the aggregator's plans or offers (they are the aggregator's settings, owner procurement).

| # | Invariant |
|---|---|
| F1 | A no-cost EMI checkout: customer pays + {Brand}'s contribution = the checkout's total, and the no-cost promotion's contribution equals the interest subvention for the chosen plan on the eligible goods' price, to the paisa (the loan is rounded down, so the customer repays the price, give or take the bank's paisa rounding of each instalment) |
| F2 | The subvention is computed from the aggregator's plan rate in integer arithmetic (basis points, paise, fixed-point), never floats; for a 0% plan it is zero and no promotion applies |
| F3 | The subvention is given only on its plan, enforced by Payments: the aggregator's order of a no-cost EMI checkout is restricted to that plan, and a capture that is not reported as that plan's EMI (method `emi`, the plan's length and issuer; anything missing counts as not) funds nothing: it is refunded in full to its source and the intent lapses at once, so the checkout lapses and its promotions' reservations go back |
| F4 | Nothing about a customer goes to a lender before their consent is recorded (the consent row commits first); the lender receives only the consented fields (§2) |
| F5–F7 | Project loans (Projects only, off in this product): a lender funds a milestone only from an accepted application with enough of the sanction left, into the same hold a customer's payment would fund; a declined or failed one leaves the milestone to the normal payment path |
| F8 | {Brand}'s books show no loan, limit or receivable: no ledger account, posting or table holds an amount the customer owes |

## 2. Data model

**Payments (`0024_checkout_options`).** `payment_intents` gains `emi_plan` (jsonb, `{ tenureMonths, issuer }` for a no-cost EMI checkout, else null) and `offer_ref` (the aggregator's offer the capture used, else null). No new account: bank offers are settled in full by the aggregator; no-cost EMI posts through `promotion_expense`.

**Pricing (`0119_financing`).** `pricing_promotions.kind` gains `no_cost_emi`; `benefit_kind` gains `subvention` (no `benefit_bps`, `benefit_paise` or `cap_paise`); new `emi_tenures` (integer[]: the plan lengths it pays the interest of, from 3, 6, 9, 12, 18, 24 months), present exactly when the kind is `no_cost_emi` (the check is rewritten).

**Commerce (`0119_financing`).** `commerce_checkouts` gains `emi_plan` (jsonb, `{ issuer, tenureMonths, annualRateBps, monthlyPaise }` as chosen, else null).

**Financing (`0119_financing`).**

`financing_applications` (`fin_…`)

| Column | Notes |
|---|---|
| `customer_id` | The borrower (a user); applications are theirs only |
| `subject_kind`, `subject_id` | `trade_account` and its id in this product (R2-20); `project` in Projects |
| `product` | `credit_line` in this product (R2-20); `project_loan` in Projects |
| `amount_paise`, `tenure_months` | Asked for; 3–60 months |
| `provider`, `partner_ref` | The lender and its application reference (unique per provider) |
| `status` | §3 |
| `consent_version`, `consented_at`, `consent_fields` | What the customer agreed to share, recorded before the lender is called (F4) |
| `continue_url` | The lender's own journey (KYC, its terms), when it gives one |
| `sanctioned_paise`, `kfs` (jsonb), `offer_expires_at` | The lender's approval and its key fact statement: lender, sanctioned amount, annual rate (bps), APR (bps), tenure, instalment, processing fee and its GST, total repayable, cooling-off days, grievance officer, `version` |
| `kfs_accepted_at`, `kfs_version` | The customer's acceptance |
| `decline_reason` | The lender's words, shown to the customer |
| `version`, timestamps | |

No column holds a balance owed (F8). "Left to use" is the sanctioned amount less the disbursals asked for and paid, computed.

`financing_disbursals` (`fdb_…`): `application_id`, `milestone_id` (Projects only), `intent_id` (unique), `hold_id`, `amount_paise`, `status` (`requested`, `paid`, `lapsed`, `failed`), `partner_disbursal_ref`, `failure_reason`, `asked_at` (last time the lender was asked), timestamps. Personal data: none (the phone is read from Identity at the call and never stored here).

## 3. State machines

**Application:** `submitted` → `approved` | `declined` (the lender's decision); `approved` → `accepted` (customer accepts the KFS) | `withdrawn` (customer) | `expired` (offer lapsed); `submitted` → `withdrawn`; `accepted` → `withdrawn` (only while no disbursal is `requested` or `paid`). `declined`, `withdrawn`, `expired` are final. Invalid moves answer `INVALID_TRANSITION` (409). Each move writes an audit row (`financing.application.<status>`) in its transaction.

**Disbursal:** `requested` → `paid` (`payments.hold.held.v1` for its hold) | `lapsed` (`payments.intent.expired.v1`: the window closed unpaid) | `failed` (the lender reported a failed disbursal; the intent is given up at Payments).

## 4. Money

**No-cost EMI (F1, F2).** For a plan of `n` months at annual rate `R` bps, monthly rate `r = R / 120,000`; the bank's instalment on a principal `P` is `P·r(1+r)^n / ((1+r)^n − 1)`. The customer should repay exactly the eligible goods `E` in `n` instalments, so the bank lends `L = (E/n)·a(n)` with `a(n) = (1 − (1+r)^−n)/r`, and the **subvention** is `S = E − L`. Computed with 10^18 fixed-point bigints; `L` is floored, so `S` rounds up and the customer never repays more than `E`. The instalment shown is `⌈(E − S)·r(1+r)^n/((1+r)^n − 1)⌉`. EMI is linear in principal, so with a cart partly out of scope the customer pays interest only on what the promotion does not cover.

Pricing's evaluation (promotions.md §4) gains a step after the coupon: with a plan chosen (`emi: { tenureMonths, annualRateBps }`), the live `no_cost_emi` promotion whose tenures include it (ties: the earlier start, then id) gives `S` on its eligible lines' price **after** the other promotions on them, spread as any promotion (largest remainder), within its budget, uses and per-customer cap; the paisa-per-line and ₹1-per-order floors apply after it as before. The checkout then reserves it like any promotion (P4), and the intent's shares carry the contributions (promotions.md §5): capture posts Dr `funds_at_pa` (what the bank paid) · Dr `promotion_expense` (S) · Cr `customer_holds` (the full price); a refund returns each refunded line's share of S to {Brand} (P5). The seller's hold, invoice, commission, TCS and 194-O gross are untouched (P3).

**EMI, pay-later and bank offers.** The aggregator captures the whole order amount; F1 as today. The capture's offer is recorded on the intent (`offer_ref`). An aggregator that captured less than the order for an offer would be an `AMOUNT_MISMATCH` break, as any short capture: the owner configures only issuer-funded offers (§9 Q2).

## 5. API

| Route | Auth | |
|---|---|---|
| Payments `GET /v1/checkout-options` | service, `payments:intent:create` | The aggregator's EMI plans (issuer, months, annual rate bps, least amount), pay-later providers (least and most amount) and offers (issuer, method, percent or flat, cap, least amount, until) |
| Payments `POST /v1/payment-intents` | as before | Gains `emi: { tenureMonths, issuer }`: the aggregator order is for that EMI plan only (shares only; no bank transfer) |
| `GET /v1/emi-options?amountPaise=` | public | Product pages: each plan's monthly amount and interest for that price, which plans a live no-cost promotion covers (indicative: the cart decides), pay-later and offers. Answers empty while Payments cannot be reached |
| `GET /v1/cart/emi-options` | customer | The cart as checkout would charge it: per plan the standard instalment on `payPaise` and, where a no-cost promotion covers it, `noCost` with its discount, the new `payPaise` and instalment |
| `POST /v1/checkouts` | customer | Gains `emiPlan: { issuer, tenureMonths }`; `expectedPayPaise` is then the no-cost price. A plan the aggregator does not offer for the amount answers `EMI_PLAN_UNKNOWN` (422); one no promotion covers `NO_COST_EMI_UNAVAILABLE` (409) |
| `GET /v1/checkouts/{id}` | customer | Gains `emiPlan` |
| `POST /v1/webhooks/lending/{provider}` | public, signed over the exact bytes | The lender's decisions and failed disbursals |

The project financing routes (`/v1/projects/{id}/financing/…`, `/admin/projects/{id}/financing`) are Projects' and answer `FEATURE_OFF` in this product. Trade credit's routes are in [trade-credit.md](trade-credit.md).

No new permission: core-api reads Payments' options with the `payments:intent:create` it already holds.

## 6. Providers

**Payments' `PaymentProvider`** gains `checkoutOptions()` and `createOrder({ …, emi })`; the capture event gains `offerRef` and `emiTenureMonths` (where the aggregator reports them). The mock returns fixed plans (three banks at 3, 6, 9 and 12 months, 14–16% a year, from ₹3,000), a pay-later provider (₹500–₹1,00,000) and two bank offers, and marks an EMI order's checkout `{ method: 'emi', emiTenureMonths, issuer }`. The Razorpay adapter reads plans from `GET /v1/methods` (`emi_plans`, rates in percent), pay-later from its flags, offers from its configuration (`RAZORPAY_OFFERS`, the dashboard has no list API), restricts an EMI order through the checkout's `config.display` block, and maps `offer_id` and the EMI plan's duration from the payment.

**core-api's `LendingPartner`** (`financing/lending.ts`):

```ts
interface LendingPartner {
  name: string;
  apply(input: { applicationId; product: 'project_loan' | 'credit_line'; amountPaise; tenureMonths;
    borrower: { ref; phone }; purpose: { kind: 'project' | 'trade'; ref; city; valuePaise } })
    : Promise<{ partnerRef; decision: Decision; continueUrl?: string }>;   // idempotent on applicationId
  withdraw(partnerRef): Promise<void>;
  disburse(input: { disbursalId; partnerRef; amountPaise;
    payee: { accountNumber; ifsc; beneficiaryName; reference } }): Promise<{ disbursalRef }>; // idempotent on disbursalId
  verify(rawBody, headers): boolean;
  parse(rawBody): LendingEvent[];   // decision | disbursal_failed
}
type Decision = { status: 'pending' } | { status: 'approved'; sanctionedPaise; kfs; offerExpiresAt }
              | { status: 'declined'; reason };
```

R2-20 reuses it as is: a `credit_line` application by a trade account, and `disburse` into a checkout intent's virtual account (Payments' bank transfer takes one hold today; R2-20 extends it to shares). The **mock** (`LENDING_PROVIDER=mock`, `LENDING_WEBHOOK_SECRET`; refused in production) decides at once and deterministically: approves amounts up to ₹20 lakh at 13.5% a year (APR 15.2%), a 1% processing fee capped at ₹10,000 plus GST, three days' cooling-off, the offer open seven days; declines larger ones (`amount above the partner's limit`); `disburse` records the call (tests and the local stack then post the credit to Payments' mock webhook, as R2-22's tests do); it signs webhooks with `x-mock-signature` like the other mocks.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Payments cannot be reached for the options | Product pages and the cart show no EMI line (empty answer); a checkout with a plan answers 503; one without is unaffected |
| The aggregator's plan changed between cart and checkout | The checkout re-reads the options: an unknown plan is refused, a new rate gives a new price (`PRICE_CHANGED` with `expectedPayPaise`) |
| A no-cost promotion runs out between cart and checkout | `PROMOTION_EXHAUSTED` as any promotion (P4); the customer can still pick EMI at the aggregator, with interest |
| The customer pays a no-cost EMI order another way (their own checkout config, UPI, another bank or length) | Refused by Payments (F3): F1 posts for the money (it is at the aggregator) without {Brand}'s contribution, the intent and its holds lapse (`payments.intent.expired.v1`, so the checkout lapses), and the payment is refunded in full; the customer checks out again |
| Two "lender pays" requests at once (a double submit) | The loan's row lock serialises them; the later one finds the disbursal for the same intent and returns it (H1) |
| The lender's decision arrives before its reference is stored | Matched by our application id, which the lender echoes; an unknown reference answers 409 so the lender sends it again. The sweep also asks the lender about applications `submitted` for 15 minutes (M2) |
| The lender is down when applying | Consent is recorded, the application stays `submitted` without a lender reference: 503, and applying again with the same amount and term sends that application (the lender call is idempotent on the application id) |
| The account has no verified phone | The application goes without it; the lender's own journey (`continueUrl`) asks for it |
| The lender is down when disbursing | The disbursal stays `requested` and unasked; core-api's job asks again every 15 minutes until the intent's window closes, when the disbursal lapses |
| The lender reports a failed disbursal | The disbursal fails and the intent is given up at Payments; a transfer arriving after that is late and refunded to the lender (B3) |
| The lender pays a different amount | R2-22's rules: short is refunded at once, excess refunded (B2) |
| A decision webhook repeats or comes out of order | Applied once by state: a decision on a final application is ignored and audited |
| The approval lapses before acceptance | `expired` at the offer's time, by the job or on the customer's next read |

## 8. Tests

- **Pricing** (`test/emi.test.ts`, property): the instalment on `E − S` over `n` months repays at most `E` and within `n` paise of it; `S = 0` at 0%; `S` grows with `n` and the rate; estimates match a worked example. `test/no-cost-emi.test.ts`: evaluation applies the promotion only for its tenures, after other discounts, within budget; customer paid + contributions = total; refusals; Ops' terms.
- **Commerce** (`test/no-cost-emi-checkout.test.ts`, integration): a cart's EMI options; a checkout with a plan reserves the subvention, sends the intent restricted to the plan with contributions equal to it (the Verify's "contribution equals the interest subvention"); an unknown plan and an uncovered plan are refused.
- **Payments** (`test/checkout-options.test.ts`): the options route; an EMI-restricted intent; **a no-cost EMI order reconciles** (capture by EMI of the customer's part, `promotion_expense` equal to the subvention, the seller paid in full from {Brand}'s balance, a settlement report of the capture and the transfer, a reconciliation run with no break); a payment off the plan (UPI, card, another length or bank, or none reported) is refunded in full and funds nothing; a refund returns the contribution; a capture's offer is recorded; Razorpay's mapping (`razorpay.test.ts`).
- **Financing**: `test/financing-rules.test.ts` (the application's rules). The project loan's integration test used the project tables and is part of Projects; trade credit's tests are in [trade-credit.md](trade-credit.md).
- **Web**: `test/financing.test.tsx` and `test/emi-options.test.tsx` (unit: options read and worded, the product line, the checkout choice).
- **Ops**: the promotion form's no-cost EMI kind (`test/promotions.test.ts`).

## 9. Open questions (built against the defaults; the owner confirms before deploy)

| # | Question | Default built against |
|---|---|---|
| Q1 | The lending partner | An NBFC with a digital-lending API under an LSP agreement (procurement); the mock until then. The lender reports {Brand}'s app on CIMS |
| Q2 | Bank offers' settlement | Issuer-funded only, settled in full by the aggregator (configured on the PA account); a merchant-funded offer would show as `AMOUNT_MISMATCH` |
| Q3 | Which months no-cost EMI covers | Per promotion (Ops choose from 3, 6, 9, 12, 18, 24), funded from its budget like any promotion |
| Q4 | Consent text | `lsp-consent-v1` (§10, the project loan's), reviewed by counsel with the LSP terms (R2-71) |
| Q5 | GST on the subvention | {Brand} pays part of the consideration on the customer's behalf, as promotions.md Q1 (a CA confirms, R2-71) |
| Q6 | Whether a declined customer may apply again | Yes, a new application (after the lender's own cool-down, its call) |

## 10. Consent text (`lsp-consent-v1`, the project loan's, Projects only)

"I ask {Brand} to send my verified mobile number, my project's city and contract value, and the amount and term I choose to {lender}, a regulated lender, so it can assess my loan application. {Brand} is the lender's lending service provider: it does not lend, decide or collect repayments. The loan, its key fact statement, any cooling-off period and its repayments are between me and the lender."

## Known limits (review, 2026-10-24)

- The mock lender's webhook signs the body but carries no timestamp, so a captured body could be replayed; it is applied by state (a repeat changes nothing). The real adapter signs a timestamp with a replay window, as the aggregator's does.
- Financing applications are not in the data-rights export yet (data-rights.md); a design call for the next round. They hold no KYC and no phone, only the ask, the consent and the lender's terms.
- The Razorpay adapter reads an EMI payment's length from `emi_plan.duration` and its bank from `card.issuer` (else `bank`); until checked against the live API, a payment the adapter cannot read as the plan's is refused and refunded (F3), so the owner confirms the mapping before deploy.

## Decisions taken unattended (R2-18, 2026-10-24)

1. **Bank offers are issuer-funded and settled in full** by the aggregator, so they post nothing new; a receivable account was not added (Q2).
2. **No-cost EMI is a promotion kind** with its own benefit (`subvention`), budget and limits, not an aggregator offer: the contribution leg already carries {Brand}'s money into holds and back on refunds.
3. **The lender pays into an intent's virtual account** (R2-22) rather than through a new intent kind at Payments: the same hold, the same reconciliation, refunds back to the lender, no pooling.
4. **KYC stays with the lender** (its `continueUrl`); {Brand} sends only the consented fields and stores no KYC.
5. **A new core-api module `financing`** (not in U1's list) owns applications and disbursals, so R2-20's trade credit can use it beside commerce.
6. **No new permission or setting**: the options read is covered by `payments:intent:create`; the only thresholds are the lender's and the aggregator's.
7. **Off-plan payments are refused, not funded** (review H2): rather than an aggregator offer applied to a full-price order, Payments refunds any payment of an EMI-only intent that is not the plan's EMI and lapses the intent, so the subvention is never given off the plan and the contribution leg stays as R2-03 built it. The Verify still holds: a payment on the plan reconciles with the contribution equal to the subvention.
8. **A lender may end an accepted loan** (`accepted` → `declined`); what it paid stays paid. An approval for another term than asked is not taken.
