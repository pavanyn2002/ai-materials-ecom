# Financing beyond supplier credit — design (TX-05)

| | |
|---|---|
| **Status** | v1.2, 2026-11-26: screens in Seller Hub and Ops on `feat/TX-05-financing-screens` (§11), no migration. v1.1, 2026-11-24: **Built** on `feat/TX-05-financing` against the defaults in §10 (migration core-api `0208_invoice_discounting`; Payments needs none), behind its own switch, off; light checks run locally (no gate VM). Partner lenders are the owner's: only a port and its mock are built |
| **Plan task** | TX-05 (`PRODUCT_PLAN.md` Phase FX) |
| **Inputs** | `financing.md` (R2-18: project loans paid into a milestone's hold, the `LendingPartner` port, consent F4, KFS, the signed webhook and sweep); `trade-credit.md` (R2-20: a business's credit line paying a checkout); `working-capital-credit.md` (R3-08: a contractor's line for materials, consent withdrawal); `payment-visibility.md` (TD-12: payout states and Ops' exceptions); `invoice-matching.md` (TD-15: a blocking finding holds the supplier's payout); `partial-payments.md` (TD-16: an order's balance owed); `supplier-credit.md` (TD-17, on its branch: credit a supplier gives its buyer from its own books); `invoices-and-tax.md` (the seller's goods invoice, issued by Payments on its behalf); RBI (Digital Lending) Directions, 2025; DPDP Act 2023 |
| **Deployable** | `services/core-api` module `financing` (invoice discounting requests, lender consents, the `InvoiceFinancePartner` port and its mock, routes, sweep, personal data); migration `0208_invoice_discounting`. Payments: no change (no money moves through {Brand}) |

---

## 1. Purpose and what already exists

The row asks for lender-funded working capital for contractors and suppliers, and for home
construction loans with disbursement tied to milestones, through partner lenders under RBI's
digital lending rules. Most of it is already built; TX-05 adds the missing product and states
how the three fit.

| Who | Product | Where | TX-05 |
|---|---|---|---|
| A customer building a home | **Home construction loan**, each disbursal paying one milestone's hold (the lender pays the milestone's own virtual account; the hold releases on approval as any payment) | R2-18 (`financing.md`, `project_loan`) | Reused as built. §9 lists what is left |
| A contractor | **Purchase finance for materials**: a working-capital line drawn at Pro's order check or the shop's checkout, the lender paying the checkout's own intent | R3-08 (`working-capital-credit.md`), on R2-20's line | Reused as built |
| A trade buyer | **Purchase finance**: a trade credit line paying checkouts | R2-20 (`trade-credit.md`) | Reused as built |
| A supplier (a seller) | **Invoice discounting** on its platform invoices: a lender advances money against a delivered, invoiced order whose buyer's payment is held in escrow at the payment aggregator, and the supplier repays the lender when the order is paid out | **New** | Built here |

The four products share one rule set ({Brand} is the lenders' lending service provider, LSP):
consent before any data leaves, only the consented fields go, the lender's key fact statement
(KFS) is shown before acceptance, the loan and every rupee of it move only between the borrower's
and the lender's regulated accounts, and {Brand}'s books hold no loan, limit or receivable.

### Boundary

TX-05 does **not**:

- lend, decide, price, hold or collect anything; no column, ledger account or posting holds an
  amount a borrower owes (as F8, TC6, WC5);
- redirect a supplier's payout to a lender or net anything from it (WC6 holds for discounting
  too): the supplier repays the lender from its own account (§10 Q4 names the alternative);
- share anything with TD-17's supplier credit: TD-17 is a supplier's own credit to its buyer on
  {Brand}'s records, with its own accounts, limits and entries. TX-05 reads none of TD-17's tables
  and writes none, its limits are separate settings, and an order bought on supplier credit is
  never eligible (its money is not held in escrow; §3 E4). There is no shared exposure figure;
- collect KYC or bank details: the lender's own journey does (`continueUrl`);
- build a real lender's integration (the owner chooses the lenders; Q1). The screens came later
  (Seller Hub and Ops, §11).

| # | Invariant |
|---|---|
| L1 | Nothing about a business or its invoice goes to a lender before an owner's consent is committed: the `financing_consents` row (purpose, lender, the invoice, the fields, the version, when it ends) and its audit row commit before the lender is called |
| L2 | The lender receives only the consented fields (§4): never the buyer's name, GSTIN, address, phone or site, nor the order's lines |
| L3 | A consent stands only until it is revoked or ends; nothing is shared after that (status updates stop at once, the lender is told of the revocation), and an application not yet disbursed is withdrawn with it |
| L4 | An offer is accepted only by an owner who was shown its KFS (`kfsShownAt` set by reading the request), naming the KFS version shown, before the offer ends; a KFS the platform cannot show as complete and within its checks (§5) is never shown: the request ends `declined` with the platform's reason |
| L5 | Only an invoice whose money is held in escrow, unclaimed, fully paid and not held by matching is eligible (§3), at most one open request per invoice, within the business's limits |
| L6 | The money moves between the lender and the supplier's own bank account only: {Brand} receives, holds and pays nothing for discounting, and Payments is unchanged |
| L7 | A lender's callback is applied once: by its signature over the exact bytes, then by state (a repeat or an out-of-order event changes nothing and is audited as ignored) |
| L8 | Every request is the business's own: another business's request answers 404, and only owners (`org:money:manage`) act; the feature's switch is per business and off by default |

## 2. Data model (`0208_invoice_discounting`)

`financing_consents` (`fcn_…`): one consent per purpose and subject, so a later product can use
the same record (R2-18's, R2-20's and R3-08's consents stay on their applications; §10 Q8).

| Column | Notes |
|---|---|
| `org_id`, `given_by` | The business and the owner who consented |
| `purpose` | `invoice_discounting` |
| `provider` | The lender's adapter key: the consent is to that lender only |
| `subject_kind`, `subject_id` | `order` and the seller order's id |
| `fields` (text[]), `version` | What may be shared (§4) and the consent text's version |
| `given_at`, `expires_at` | `expires_at` = given + `financing.invoice_discounting.consent_days` (default 180) |
| `revoked_at`, `revoked_by` | Revocation (any owner of the business); one way |
| `lender_notified_at` | When the lender was told of the revocation; the sweep retries until it is |
| `version`, timestamps | |

`financing_invoice_requests` (`fir_…`): a supplier's request to discount one invoice.

| Column | Notes |
|---|---|
| `org_id`, `order_id`, `consent_id` | The business, its seller order, the consent it was sent under |
| `provider`, `partner_ref` | The lender and its reference (unique per lender once given) |
| `status` | §3 |
| `invoice_number`, `invoice_paise`, `expected_release_at` | What was shared, frozen at the request |
| `requested_by` | The owner who asked |
| `kfs` (jsonb), `offer_expires_at` | The lender's offer (§5) |
| `kfs_shown_at` | First time an owner read the request with the KFS (L4) |
| `kfs_accepted_at`, `kfs_version`, `accepted_by` | The acceptance |
| `acceptance_sent_at` | When the lender was told of it; the sweep retries until it is |
| `decline_reason` | The lender's words, or the platform's when it could not show the KFS |
| `disbursed_at`, `partner_disbursal_ref` | The lender's report that it paid the supplier (no amount kept: the KFS names the advance) |
| `closed_at` | The lender's report that the advance was settled |
| `shared_state`, `shared_at`, `share_attempted_at` | The invoice's state as last sent to the lender, under the consent (§4) |
| `continue_url` | The lender's own journey (KYC, bank account, its agreement) |
| `version`, timestamps | |

At most one open request per order (`submitted`, `approved`, `accepted`, `disbursed`): a unique
partial index. No column holds what the supplier owes.

## 3. Eligibility and state

**An invoice is eligible** (pure `receivableProblems`, codes in brackets) when its seller order:
E1 belongs to the business (else 404); E2 is `delivered` (not claimed, returning, released,
refunding, refunded or cancelled) [`INVOICE_NOT_DELIVERED`]; E3 has its goods invoice issued
[`INVOICE_NOT_ISSUED`]; E4 was paid into escrow: the checkout paid by `checkout`, `bank_transfer`
or `trade_credit` (an allow-list, so TD-17's `supplier_credit` and any later method stay out)
[`INVOICE_NOT_ESCROWED`]; E5 owes no TD-16 balance [`INVOICE_BALANCE_DUE`]; E6 is not held by a
TD-15 finding [`INVOICE_MATCH_HOLD`]; E7 is within the business's least and most invoice amounts
[`INVOICE_AMOUNT`]; E8 has no open request [`FINANCING_OPEN`]; and E9 the business's open requests
stay within their count and total [`FINANCING_LIMIT`]. Release must be at least
`min_days_to_release` away (default 1) [`INVOICE_RELEASING`], so a lender is not asked to advance
what is being paid out that day.

**Request:** `submitted` → `approved` | `declined` | `withdrawn`; `approved` → `accepted` |
`declined` (the lender withdrew its offer) | `withdrawn` | `expired`; `accepted` → `disbursed` |
`declined` (the lender cancelled before paying) | `withdrawn` (before it paid); `disbursed` →
`closed` (the lender reports it settled). `declined`, `withdrawn`, `expired` and `closed` are
final. Each move is audited (`financing.invoice.<status>`) in its transaction. A withdrawal after
`disbursed` is the lender's own process (its cooling-off exit, §5), never {Brand}'s.

**Consent:** `standing` → `revoked` (an owner) or `ended` (its day passed), both one way.

## 4. What is shared (`lsp-invoice-consent-v1`)

Fields: `phone` (the owner's verified phone, when there is one), `invoice` (number, date, amount
with GST), `release` (the day the escrowed payment is due to be paid out), `business_tenure`
(whole months since Network verified the business), and `status_updates` (that the invoice was
paid out, refunded, claimed or returned, with the day, while the consent stands). Never the
buyer's identity or the order's lines.

Consent text: "I ask {Brand} to send {lender}, a regulated lender, my verified mobile number,
this invoice's number, date and amount, the day its payment held at the payment aggregator is due
to be paid out to us, how long we have been verified on {Brand}, and, until this consent ends or
I revoke it, when that payment is paid out, refunded or disputed, so the lender can assess and
service an advance against it. {Brand} is the lender's lending service provider: it does not
lend, decide, hold or collect money. The advance, its key fact statement, any cooling-off exit and
its repayment are between my business and the lender, from and to our own bank accounts."

## 5. The offer and its checks

The lender's KFS for an invoice (`InvoiceKfs`): its version, the lender's name, the invoice
amount, the **advance**, the discount charge, a processing fee and its GST, the APR (bps), the
repayment day, whether it is **with recourse** (the supplier repays even if the buyer's payment is
refunded), the cooling-off days and the grievance officer. Before it is shown the platform checks
it (pure `kfsProblems`): the advance is positive and at most the invoice; the charges are whole
paise; the repayment day is after today; the cooling-off is at least `min_cooling_off_days`
(default 1, as RBI's Directions ask for a look-up period); a grievance officer is named. A KFS
failing any check is never shown (L4). `coolingOffEndsAt` (disbursal + its days) is shown once
disbursed; an exit in it is made with the lender, who repays the advance less its charges for the
days used.

## 6. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/{orgId}/invoice-discounting` | `org:money:read`, org-scoped | Whether offered (switched on for the business and a lender configured), the lender, the consent (version, text, fields, days), the limits, eligible invoices (each with its amount, release day and, when not eligible, why) and the business's requests (KFS only for `approved` and later) |
| `POST …/invoice-discounting/requests` | `org:money:manage` | `orderId`, `consent: { accepted: true, version }`. Refusals: `FINANCING_OFF` (409), `CONSENT_REQUIRED` (422), E1–E9 (409/422), `FINANCING_UNAVAILABLE` (503: consent and request kept, the same ask sent again later), `RATE_LIMITED` (429). The lender is called after the consent commits; an approval with a bad KFS ends `declined` |
| `GET …/invoice-discounting/requests/{requestId}` | `org:money:manage` | One request with its KFS; reading an approved one records `kfsShownAt` (L4) |
| `POST …/requests/{requestId}/accept` | `org:money:manage` | `kfsVersion`: `KFS_NOT_SHOWN` (409), `KFS_CHANGED` (409), `FINANCING_EXPIRED` (409); then the lender is told (retried by the sweep) |
| `POST …/requests/{requestId}/withdraw` | `org:money:manage` | Before disbursal only (`INVALID_TRANSITION`); the lender is told |
| `POST …/invoice-discounting/consents/{consentId}/revoke` | `org:money:manage` | Idempotent; withdraws a request not yet disbursed and stops updates (L3) |
| `GET /admin/orgs/{orgId}/invoice-discounting` | staff, `finance:reconciliation:read` | Finance reads a business's requests and consents beside reconciliation (TD-12) |
| `POST /v1/webhooks/invoice-finance/{provider}` | public, signed over the exact bytes | The lender's decisions, disbursals, settlements and cancellations (L7) |

**Sweep** (with Financing's): ends offers past their time (`expired`), ends consents past their
day and withdraws their undisbursed requests, tells the lender of acceptances and revocations it
missed, and sends each standing consent's status update when the invoice's state changed (a
failing one waits 6 hours; batches of 50, oldest first).

## 7. Settings (`Financing › Invoice discounting`, per business with `party:<org id>`)

| Key | Default | |
|---|---|---|
| `financing.invoice_discounting.enabled` | `false` | The switch (per business); off until the gate passes and the owner names a lender |
| `….min_invoice_paise` | ₹10,000 | Least invoice offered |
| `….max_invoice_paise` | ₹50,00,000 | Most invoice offered |
| `….max_open_requests` | 20 | Open requests a business may have |
| `….max_open_paise` | ₹1,00,00,000 | Their invoices' total |
| `….min_days_to_release` | 1 | An invoice paid out sooner is not offered |
| `….consent_days` | 180 | How long a consent stands unless revoked |
| `….min_cooling_off_days` | 1 | Least cooling-off a KFS may give (global only) |
| `….writes_per_hour` | 60 | Requests, acceptances, withdrawals and revocations a person may make an hour (global only) |

No new permission: owners hold `org:money:read` and `org:money:manage` (as R3-08), Finance reads
with `finance:reconciliation:read`, the webhook is signed.

## 8. Data rights

Export (Financing's part): the consents an owner gave (purpose, lender, subject, fields, version,
given, ends, revoked) and the requests they made or accepted (status, invoice number and amount,
the KFS, dates). Erasure: held, as R3-08's consents are: a consent is the proof of what was shared
and when (DPDP s.6(10)); kept a year after it ended or was revoked, and one in force until a year
after its day. Neither table holds a name, phone or address; the phone is read from Identity at
the call only.

## 9. Failure modes and what is left

| Case | Behaviour |
|---|---|
| The lender is down when asked | The consent and the request commit first; the request stays `submitted` without a reference, 503; asking again for the same order sends the same request (the lender call is idempotent on the request id) |
| The decision comes later | By the signed webhook, matched by reference or by our request id |
| A webhook repeats or comes out of order | Applied by state; the ignored one is audited (L7) |
| The order is claimed, returned or refunded after the advance | A status update tells the lender (while the consent stands); with recourse, the supplier repays it from its own account |
| The lender cannot be told of an acceptance or revocation | The sweep retries every 15 minutes |

Left for later (each needs the owner, a lender or the apps): ~~Seller Hub's screen; Ops' screen~~
(built, §11); a real lender adapter and its webhook replay window (the mock signs without a timestamp, as R2-18's);
several lenders at once (§10 Q2); ~~contractors' milestone invoices (Q3)~~ (TP-09: a completed, funded milestone awaiting approval, through the same port, `milestone-discounting.md`); payout assignment (Q4);
moving R2-18's, R2-20's and R3-08's consents onto `financing_consents` with expiry (Q8); for home
loans, the lender's stage inspection before each disbursal and a disbursal schedule shown up
front (Q9).

## 10. Decisions with the lane's defaults (the owner may change them before deploy)

| # | Question | Default built against |
|---|---|---|
| Q1 | Which lenders | The owner's: NBFCs or banks with a digital lending API under an LSP agreement, or a TReDS platform for MSME suppliers. Only the port and its mock are built; the switch stays off |
| Q2 | Several lenders at once | One configured lender in v1. With several, RBI's Directions ask an LSP to show every willing lender's offer without bias: the request would go to each lender the owner consents to, offers listed by APR |
| Q3 | Contractors' invoices | Not in v1: a contractor's milestone is invoiced at release, so before it there is no issued invoice to discount; contractors use R3-08's line. **TP-09** (2026-11-27) advances against the completed, funded milestone itself instead (`milestone-discounting.md`) |
| Q4 | Repayment routing | The supplier repays the lender itself; {Brand} never redirects or nets a payout (WC6). Assigning an order's payout to the lender is a Payments change for a later round, with counsel |
| Q5 | Who may request | Owners (`org:money:manage`), not members |
| Q6 | Consent's life | 180 days, revocable at any time; revoking withdraws an offer not yet disbursed |
| Q7 | Recourse | The lender's choice, shown in the KFS |
| Q8 | One consent record for every product | New products use `financing_consents`; the older three keep theirs until a migration is agreed |
| Q9 | Home loans | R2-18 as built: the customer asks the lender to pay each milestone; a lender's stage inspection and an up-front schedule are the lender's journey for now |
| Q10 | Legal review | Counsel reviews the consent text, the LSP terms, the grievance officer's page and whether a given lender's discounting is a digital loan under the Directions; a CA confirms GST on the lender's charges (the lender's invoice, not {Brand}'s) |

## Review fixes (2026-11-24, before the first commit unless named)

- The lender's journey link is kept only when it is an https URL of at most 500 characters
  (`safeContinueUrl`); anything else is dropped, so a lender cannot place a script link before
  an owner.
- A consent revoked, or a request withdrawn, while the lender was being asked: the lender's
  reference is still stored and the lender is told of the withdrawal and the consent's end (the
  consent's notice is reset so the sweep retries), so it never keeps an application {Brand}
  considers ended.
- Sending again a request the lender never received checks the invoice again (E2 to E7), so an
  order paid out or claimed meanwhile is not offered.
- A status update holds the consent's row while it goes, so a revocation waits for a send in
  flight and none starts after it (as R3-08's WC2).
- The overview reads its requests' consents in one query (`b9076328`).

Known limits: the mock signs its webhooks without a timestamp (as R2-18's), applied by state; the
KFS is recorded as shown per request, not per owner; a lender event naming a reference another
request already holds fails rather than being refused cleanly (a misbehaving lender only).

Independent review (2026-11-24): one MEDIUM fixed (`f44a48ff`: a request sent again after the
lender was down carried the phone of whichever owner asked again, though the consent on record was
another owner's; the phone is now that of the owner who consented). Left for later, each small:

- A webhook replay (no timestamp) can only reach the request its reference names and is applied by
  state, so a replayed decision, disbursal, settlement or cancellation of a request that has moved
  on is ignored and audited; a real adapter still needs the lender's timestamp and a window.
- An acceptance and a revocation at the same moment: the acceptance may commit first, the
  revocation then withdraws it, and the lender's two notices (accepted, withdrawn) are sent from
  separate calls, so they may arrive in either order. A lender must treat a withdrawal as binding
  until it pays; `tellAccepted` could read the status again just before it calls.
- `safeContinueUrl` keeps an https link with a user part (`https://bank.example@other.example`).
  The link comes from the configured lender, not from a person, so this is not exploitable today;
  refusing a user part is cheap.
- The offer carries the business's and the order's platform ids (`business.ref`, `invoice.ref`)
  besides the consented fields: opaque references, not personal data, but not named in the consent.
- A request sent again uses the consent already on record: its lender and version are not checked
  against the lender and consent text in force now (one lender and one text today).
- When the owner who consented is erased, their consent and requests are held (§8) and a standing
  consent keeps sending the invoice's status updates (business data); the lender is not told of the
  erasure.
- A project order (R1-11) counts as paid into escrow (`checkout`) without reading how it was
  paid; whether every way of paying one leaves its money at the payment aggregator was not traced
  in the review.

## 11. Screens (TX-05 screens, 2026-11-26)

Every route of §6 but the lender's webhook now has a screen. No migration and no new route:
core-api decides everything again. No buyer or contractor side: the home loan (R2-18), the
contractor's line (R3-08) and trade credit (R2-20) have their own screens, and contractors'
invoices are not in v1 (Q3).

| App | Where | What a person does there |
|---|---|---|
| Seller Hub | `/invoice-discounting` ("Invoice discounting" under Money, beside Credit accounts) | Whether it is on offer, the lender and the limits; the business's requests with their state, the lender's decline as the lender's and the consent's state; the invoices, each eligible or with its reasons (E2 to E9) in words. An owner asks from an eligible one; members read (`org:money:read`). |
| Seller Hub | `/invoice-discounting/ask/:orderId` | The invoice; each consented field in words, what is never sent, the consent's full text and version, its 180 days and that it may be revoked at any time; a box the owner ticks themself, then "Send to {lender}" (L1). Nothing is sent without the box (the action refuses before core-api). |
| Seller Hub | `/invoice-discounting/:id` | Owners only (`org:money:manage`; reading it records the KFS shown, L4). Where it stands; the lender's KFS (advance, each charge and their total, APR, repayment day, recourse, cooling-off, grievance officer) labelled as the lender's terms; accept with a box ticked, by the KFS version read; the lender's own journey (https only, opened apart); withdraw before the lender pays; once paid, the repayment day and that it is repaid from the business's own account; the consent with what it shares and "Revoke the consent". |
| Ops | `/finance/invoice-discounting?org=` (Finance nav; linked from a supplier's page) | Finance (`finance:reconciliation:read`) looks a business up by its ID and reads its requests (state, the lender's decline, dates, invoice amount) and consents (lender, version, fields, given, ends or revoked, and a revocation the lender is not yet told of). Read-only: no form changes anything. |

Tests: `apps/seller/test/invoice-discounting.test.tsx` (19), `apps/ops/test/invoice-discounting.test.tsx`
(7); e2e `apps/seller/e2e/invoice-discounting.spec.ts` (the smoke seller's delivered order: eligible,
consent ticked, the mock lender's offer accepted, its signed "disbursed" webhook shown with the
repayment day, the consent revoked).

### Decisions taken unattended (screens)

| # | Decision | Why |
|---|---|---|
| S1 | Seller Hub only for the supplier; no web or Pro page. | Invoice discounting is for a seller's escrow-held invoices (§1); contractors are not in v1 (Q3) and the other products have their screens. |
| S2 | The consent is its own page per invoice, with the full text, the fields in words, its life and revocation, and an unticked box. | RBI's Directions and DPDP ask for explicit, informed consent; a one-click ask from the list would hide what is shared. |
| S3 | A decline always reads "{lender} declined: …" with "This is the lender's decision; we do not decide or lend." | The platform is the LSP; a platform-side KFS failure is recorded by core-api as a decline with the platform's reason (L4) and is still shown as the outcome, not as a platform credit decision. |
| S4 | The KFS shows its own figures plus one sum, "Charges in all" (discount, fee and GST). No net amount or amount owed is computed. | Whether fees are deducted from the advance is the lender's; the platform holds no receivable (F8). |
| S5 | A member sees the overview, not a request's page (no read is made). | The request read is `org:money:manage` and records the KFS shown (L4); a member's read must not count as the owner's. |
| S6 | Ops look a business up by its ID or come from its supplier page; there is no cross-business list. | The only staff read is per business (§6); a list across businesses needs a new route, left for when Finance asks. |
| S7 | The lender's journey link is shown only when it is an https URL, in a new tab with `noopener noreferrer`. | core-api already keeps only https links (`safeContinueUrl`); the page checks again. |
| S8 | Seller Hub's words stay in the page and its `lib/invoice-discounting.ts`, in English, as its other pages. | Seller Hub has no translated catalogue. |

