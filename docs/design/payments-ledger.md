# Payments & Ledger service — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-13 |
| **Plan task** | R0-06 |
| **Inputs** | PRD §6.2, §12, §14.1, §14.3 rule 2; `R0_IMPLEMENTATION_PLAN.md` §3 (D4, D5, D10–D13), §5.2; `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` §5 |
| **Deployable** | `services/payments` (API) + jobs in `services/workers` |

---

## 1. Purpose and boundary

The ledger is the platform's **book of record for money it does not hold**. Customer funds sit in the authorised payment aggregator's escrow (D5). This service:

1. Records every money movement as an immutable double-entry journal entry in integer paise.
2. Turns product decisions ("milestone approved", "order cancelled") into **settlement instructions** to the PA and records their outcome.
3. Reconciles its books against the PA's settlement reports every day and refuses to stay silent about a break.
4. Carries the tax lines (TDS 194-O, GST TCS, s.9(5) output GST, GST on commission) as postings so Finance can remit and report.

It does **not**: compute prices, commission rates or tax rates (R1 Pricing does, and sends a breakdown); decide when a milestone is approved (R1 Projects); run payouts to vendors on its own schedule (payouts are triggered by releases; scheduling policy is R1 Finance); hold a spendable customer balance (D12).

Invariants the service enforces and tests:

| # | Invariant |
|---|---|
| I1 | Every journal entry has ≥ 2 postings and their signed sum is zero |
| I2 | Journal entries and postings are never updated or deleted; corrections are reversing entries |
| I3 | Every write endpoint is idempotent on `Idempotency-Key`; a replay returns the original result |
| I4 | `funds_at_pa` balance equals the PA's reported escrow balance attributable to {Brand} after each reconciliation, or a break is recorded |
| I5 | A hold is released or refunded at most once; its postings sum to the held amount |
| I6 | No account exists that a customer can spend from (no stored value) |
| I7 | Trial balance across all accounts is zero at every point in time |

---

## 2. Account chart (`chart.v1.json`, D4)

Accounts are rows in `ledger_accounts`; party-level balances come from the `party_ref` dimension on postings, not from creating accounts per party.

| Code | Type | Normal | Party dimension | Meaning |
|---|---|---|---|---|
| `funds_at_pa` | asset | debit | — | Money in the PA's escrow attributable to {Brand}'s merchant account, not yet settled to anyone |
| `funds_at_escrow_bank` | asset | debit | — | Money at the escrow bank for large projects (D11, D25; built in R2-66, `bank-escrow.md`); zero until bank escrow is turned on |
| `platform_bank` | asset | debit | — | {Brand}'s own settled money (fees, tax collections awaiting remittance) |
| `itc_receivable` | asset | debit | — | Input tax credit on PA fees and other inputs |
| `customer_holds` | liability | credit | customer | Funds captured from a customer and held for an order or milestone |
| `vendor_payable` | liability | credit | vendor/seller | Released amounts owed to a vendor or seller, not yet settled by the PA |
| `refunds_payable` | liability | credit | customer | Refunds instructed but not yet executed by the PA |
| `tds_194o_payable` | liability | credit | vendor/seller | TDS withheld on payouts, to remit to the Income-tax department |
| `gst_tcs_cgst_payable` / `gst_tcs_sgst_payable` / `gst_tcs_igst_payable` | liability | credit | vendor/seller | TCS collected under s.52, to remit via GSTR-8 |
| `gst_output_9_5_payable` | liability | credit | — | GST payable by {Brand} as deemed supplier on unregistered vendors' services (cash only) |
| `gst_output_fees_payable` | liability | credit | — | GST on {Brand}'s commission and platform fees |
| `commission_revenue` | revenue | credit | vendor/seller | Commission earned on vendor/seller transactions |
| `platform_fee_revenue` | revenue | credit | — | Convenience / platform fees invoiced to customers |
| `pa_fees_expense` | expense | debit | — | PA charges |
| `write_offs` | expense | debit | — | Breaks resolved by write-off (Finance only, dual control) |

Each account carries `allows_party` (bool) and `party_kind` (`customer | vendor | seller | null`). Postings against a party account without a `party_ref` are rejected.

---

Chart v4 (R3-05, `sponsored-placement.md` §6; v3 is the Pro subscription's) adds `ads_receivable` (asset, sellers) and `advertising_revenue` (revenue): a seller's monthly ad invoice posts Dr `ads_receivable` · Cr `advertising_revenue`, `gst_output_fees_payable`, and its next releases recover it, Dr `vendor_payable` · Cr `ads_receivable`, reducing the payout by exactly that (A9).

Chart v8 (plan TF-13, `inspection-fees.md` §4) adds `platform_service_revenue` (revenue, no party): what {Brand} earns from a service it supplies to a customer in its own name, today a paid inspection, posted when the inspection's hold is earned (F-earn).

## 3. Data model

PostgreSQL schema `payments`, role `payments_rw`. IDs are prefixed ULIDs (`je_`, `po_`, `hold_`, `pi_`, `pay_`, `rf_`, `pe_`, `sr_`, `rr_`, `rb_`).

```
ledger_accounts        (code PK, name, type, normal_balance, allows_party, party_kind, active, chart_version)
journal_entries        (id PK, idempotency_key UNIQUE, kind, source_type, source_id, effective_at,
                        description, created_at, created_by, reverses_entry_id NULL, request_id)
postings               (id PK, entry_id FK, account_code FK, party_ref NULL, amount_paise BIGINT (signed:
                        +debit / -credit), currency 'INR', line_role, created_at)
holds                  (id PK, customer_ref, purpose ('order'|'milestone'), purpose_ref, amount_paise,
                        status, payment_intent_id, disputed BOOL, dispute_ref NULL, auto_release_at NULL,
                        held_at, released_at, refunded_at, version INT, created_at, updated_at)
hold_disputes          (id PK, hold_id, dispute_ref, opened_by, opened_at, cleared_by NULL, cleared_at NULL;
                        one open row per (hold, opener, ref)). `holds.disputed`/`dispute_ref` summarise
                        the open rows and are rewritten with them under the hold's lock (R1-52)
payment_intents        (id PK, customer_ref, hold_id FK, amount_paise, status, provider, provider_ref,
                        provider_order_ref, method NULL, captured_at, expires_at, failure_code NULL,
                        idempotency_key UNIQUE, created_at, updated_at)
release_breakdowns     (id PK, hold_id FK, submitted_by, lines JSONB, lines_hash, created_at)
payouts                (id PK, payee_ref, payee_kind ('vendor'|'seller'|'platform'), hold_id FK,
                        amount_paise, status, provider, provider_transfer_ref, provider_settlement_ref NULL,
                        on_hold_at_provider BOOL, instructed_at, settled_at, failure_code NULL, attempts,
                        idempotency_key UNIQUE, created_at, updated_at)
refunds                (id PK, customer_ref, hold_id FK, payment_intent_id FK, amount_paise, status,
                        provider_refund_ref, reason, instructed_at, completed_at, failure_code NULL,
                        idempotency_key UNIQUE, created_at, updated_at)
provider_events        (id PK, provider, provider_event_id UNIQUE, event_type, payload JSONB,
                        signature_valid BOOL, received_at, processed_at NULL, processing_error NULL)
settlement_reports     (id PK, provider, report_date, raw_uri, line_count, imported_at, status)
settlement_lines       (id PK, report_id FK, provider_ref, line_type, amount_paise, fee_paise, tax_paise,
                        settled_on, matched_record_type NULL, matched_record_id NULL)
reconciliation_runs    (id PK, run_date, status, pa_escrow_balance_paise, ledger_funds_at_pa_paise,
                        breaks_found, started_at, finished_at)
reconciliation_breaks  (id PK, run_id FK, kind, amount_paise, ledger_ref NULL, provider_ref NULL,
                        status ('open'|'explained'|'written_off'), note, resolved_by NULL, resolved_at NULL)
party_fy_totals        (party_ref, financial_year, gross_paise, tds_paise, tcs_paise, PK(party_ref, financial_year))
sub_merchants          (party_ref PK, provider, provider_account_ref, status, kyc_status, bank_last4,
                        gst_classification ('registered'|'unregistered'), activated_at, updated_at)
audit_log, outbox_events, consumed_events   (shapes from @platform/db-kit and @platform/outbox)
```

Notes
- `postings.amount_paise` is signed: positive = debit, negative = credit. I1 is a `CHECK` via a deferred constraint trigger per entry plus an application assertion; the nightly job re-verifies.
- `holds.version` supports optimistic concurrency on state transitions.
- `party_fy_totals` is a materialised running total updated inside the same transaction as the release entry; Pricing reads it to apply the ₹5 lakh 194-O rule and the vendor's gross for the year.
- `sub_merchants.gst_classification` is a **copy** of the Vendor Network's classification (D13) sent with onboarding; the source of truth lives in R1 Vendor Network.
- As built since R1-52 (migration 0015): `sub_merchants` is keyed by `id`, with one open row per party (`closed_at` null, unique index) and the replaced ones kept (`closed_at`, `replaced_by`); `pan_enc`, `pan_last4`, `outdated_at` (SVC-13, SVC-17). Each `release_breakdowns` row names the `sub_merchant_id` it was paid as, so GSTR-8 and 194-O report the GSTIN and PAN of the time. `payouts` gains `retry_requested_by`/`_at` (SVC-8); `provider_events.payload` may be null once erased; `reconciliation_runs.run_date` is unique (SVC-23). The migration converts no rows (the keys are not in SQL) and refuses a database that holds sub-merchants or releases; `pnpm db:reset` rebuilds local ones.

---

## 4. State machines

### 4.1 Hold

```
requested ──payment captured──▶ held ──release instructed──▶ releasing ──all payouts settled──▶ released
    │                             │                                │
    │ intent failed/expired       │ refund instructed              │ a payout failed
    ▼                             ▼                                ▼
  void                         refunding ──PA refund done──▶ refunded      (stays releasing; payout retried
                                                                           or escalated; hold never reverts)
```

- A dispute is a `hold_disputes` row, raised in `held` by a party with its own reference (a milestone or quick job id from Projects, the order id from Commerce, a ticket from Support). While **any** row is open, `release` and auto-release are rejected with `HOLD_DISPUTED`, and `refund` is allowed only by a staff principal with `finance:hold:refund_disputed`.
- Clearing (R1-52): `DELETE /holds/:id/dispute` names the `disputeRef`. A service clears only the rows it opened itself (`payments:hold:dispute`); staff need `finance:hold:clear_dispute` (Finance only) and then clear that reference whoever opened it. Support raises disputes but cannot clear them. One party clearing its own dispute never lifts another's: Commerce's sweep leaves Ops' manual freeze, and a milestone issue stays frozen until Projects clears it on Ops' decision (or Finance does).
- `auto_release_at` is set by the caller (R1 Projects) on `markComplete`; the auto-release job releases holds whose time has passed and which have no open dispute, using the breakdown stored at completion time.
- Payee binding (R1-52): a release, or a reschedule, must name the payee the auto-release was scheduled for, and a payment link's hold only its vendor (`PAYEE_MISMATCH`, `LINK_PAYEE_MISMATCH`); a goods-invoiced order only the invoice's supplier GSTIN. Only services release (`payments:hold:release`); there is no staff release.
- Only one milestone per project may be in `requested|held` at a time; that rule is enforced in Projects (R1), not here, but the ledger exposes `GET /holds?purpose_ref=` so Projects can check.

### 4.1a Split intents (R1-13, `marketplace-orders.md` §6)

A marketplace checkout pays several sellers at once (plan T4). `POST /payment-intents` takes `shares` (1 to 20, each a `purposeRef` and an amount, adding up to the intent): one aggregator order, one hold per share, each naming the intent; the response lists them as `holds` (one for an ordinary intent). The capture funds every hold of the intent at its own share with a `hold.held` event each (one `payment.captured`); a capture of another amount keeps the shares and opens an `AMOUNT_MISMATCH` break on every hold, blocking their releases until Finance explains it. The expiry voids every hold, an `intent.expired` per hold. Each hold is then an ordinary hold: refunds, disputes, schedules and releases are per seller, and reconciliation is unchanged (one capture, then per-hold refunds and per-payout transfers). Migration `0016_split_intents` indexes `holds.payment_intent_id`.

**A refund under the caller's own dispute.** `POST /holds/:id/refund` takes `disputeRef`: the caller's own open dispute of that reference is cleared in the refund's transaction, so a marketplace return's refund is recorded before the hold is undisputed and an older schedule, which no longer matches, parks instead of paying. Another party's open dispute still refuses it (`HOLD_DISPUTED`). This gives a service no new power: it could already clear its own dispute and then refund.

**Freight as the platform's fee.** A release breakdown may name `platformFeeSacCode` and `platformFeeDescription`: the platform-fee invoice then carries that SAC and description (a marketplace order's freight, SAC 996812). The ledger still validates arithmetic only.

### 4.2 Payment intent

`created → captured | failed | expired`. Capture is the only transition that posts an entry. **R2-22:** an intent may be paid by bank transfer into a virtual account opened for it alone; each credit posts F1, the credits fund the hold once they reach the amount, and what is over, late or left short at the window's end is refunded to the sending account (`bank-transfers.md`). A capture with an amount different from the intent is accepted, posted at the captured amount, and flagged (`AMOUNT_MISMATCH` break) because it means the PA and product disagree.

### 4.3 Payout

`pending → instructed → settled | failed`. `failed` payouts keep `vendor_payable` intact; a retry asks for a transfer under the attempt key `<payout id>:retryN`, but the adapter first looks for a live (not failed or reversed) transfer of the same payout id and reuses it, so a first transfer that landed though its answer timed out is never paid twice; after 3 failures the payout is `failed` with an alarm and a Finance work-queue item (R1). Instructing a payout or a refund holds the row's lock across the PA call (`FOR UPDATE SKIP LOCKED`): a request and a sweep instructing at once make one PA call. A `transfer.settled` for a payout already settled by another transfer opens a `MISSING_IN_LEDGER` break on that transfer for Finance. Release blocks, payout retries, auto-release failures and sub-merchant onboarding as built are recorded in ADR-0011. Since R1-52 (SVC-8) a retry takes two Finance people: `POST /payouts/:id/retry` asks (`payouts.retry_requested_by`), a different person approves (`.../retry/approve`, the asker gets `MAKER_CHECKER`) or anyone in Finance declines (`.../retry/reject` with a note); a second ask by someone else is `RETRY_REQUESTED`. Each step is audited. A payout whose payee cannot be paid (its sub-merchant outdated, replaced but not yet activated, or not active) waits in `pending` with the reason in `last_error`: no transfer is asked for and no attempt counted, and the sweep picks it up once the account can be paid (SVC-17). Such a payout no longer fails after three refusals, so it reaches Finance another way: a payout `pending` and untouched for `PAYOUT_WAIT_HOURS` (24) is raised by the next daily reconciliation run as a `PAYOUT_WAITING` break (whatever the reason: outdated, replaced but not active, suspended, or a stuck sweep), once per payout. The break_found event emails Finance (`list:finance`), the break sits in the reconciliation queue with its reason, and the run logs `payout waiting too long` at error level, the line the daily error check reads, as it reads `payout failed`. Finance explains the break once the payee is sorted; the payout settles by itself when the account can be paid. Detection is at the first daily run after 24 hours, so within 48 hours at worst. The auto-release reads its breakdown under the hold's lock, so a reschedule since the job's query wins (SVC-23).

### 4.4 Refund

`requested → instructed → completed | failed`. Refunds always go to source via the PA (D12). A refund of a disputed hold starts in `awaiting_approval` and needs a second Finance approver; a failed refund reverses its F6 entry. A refund the aggregator has not accepted after 10 attempts (`MAX_INSTRUCT_ATTEMPTS`) fails as if the aggregator had refused it, with the failure code `instruct_failed`: F6 is reversed, the money is held again, `payments.refund.failed.v1` tells its owner, it shows in Finance's refund list as `failed` and the service logs `refund failed` at error level; it is never left `requested` (asking for the refund again is safe, since the adapter looks for a refund of the same id before it makes one). Partial refunds, intent states and webhook handling as built are recorded in ADR-0010.

---

## 5. Journal flows (postings)

Notation: Dr = debit (+), Cr = credit (−). `[c]` customer party, `[v]` vendor party.

| Flow | Trigger | Postings |
|---|---|---|
| **F1 Capture** | PA webhook `payment.captured` for intent of amount X | Dr `funds_at_pa` X · Cr `customer_holds[c]` X |
| **F2 Release (registered vendor)** | `POST /holds/:id/release` with breakdown: vendor gross G (incl. vendor's GST), platform fee to customer F + Fgst, commission C + Cgst, TDS T, TCS S; X = G + F + Fgst | Dr `customer_holds[c]` X · Cr `vendor_payable[v]` (G − T − S − C − Cgst) · Cr `tds_194o_payable[v]` T · Cr `gst_tcs_*_payable[v]` S · Cr `commission_revenue[v]` C · Cr `gst_output_fees_payable` Cgst · Cr `platform_fee_revenue` F · Cr `gst_output_fees_payable` Fgst |
| **F3 Release (unregistered vendor, s.9(5))** | As F2 with service value Sv, 9(5) GST G95 = 18% × Sv, no TCS; X = Sv + G95 + F + Fgst | Dr `customer_holds[c]` X · Cr `vendor_payable[v]` (Sv − T − C − Cgst) · Cr `gst_output_9_5_payable` G95 · Cr `tds_194o_payable[v]` T · Cr `commission_revenue[v]` C · Cr `gst_output_fees_payable` Cgst · Cr `platform_fee_revenue` F · Cr `gst_output_fees_payable` Fgst |
| **F4 Vendor payout settled** | PA webhook `transfer.settled` for payout N | Dr `vendor_payable[v]` N · Cr `funds_at_pa` N |
| **F5 Platform share settled** | Settlement report line: PA settled M to {Brand}'s bank | Dr `platform_bank` M · Cr `funds_at_pa` M |
| **F6 Refund instructed** | `POST /holds/:id/refund` (full or partial R) | Dr `customer_holds[c]` R · Cr `refunds_payable[c]` R |
| **F7 Refund completed** | PA webhook `refund.processed` | Dr `refunds_payable[c]` R · Cr `funds_at_pa` R |
| **F8 PA fee** | Settlement report line: fee P + GST Pgst | Dr `pa_fees_expense` P · Dr `itc_receivable` Pgst · Cr `funds_at_pa` (P + Pgst) |
| **F9 Tax remittance** (R1 Finance) | Staff action with challan ref | Dr `tds_194o_payable` / `gst_*_payable` · Cr `platform_bank` |
| **F10 Reversal** | Staff action with dual control | Exact mirror of the referenced entry; `reverses_entry_id` set |
| **F11 Write-off** | Break resolved by write-off, dual control | Dr `write_offs` · Cr the stuck account |
| **F-earn Hold earned** (TF-13) | `POST /holds/:id/earn` for a held, undisputed `inspection` hold whose amount less refunds X = taxable V + GST Vgst | Dr `customer_holds[c]` X · Cr `platform_service_revenue` V · Cr `gst_output_fees_payable` Vgst. No payout: the hold is `released` at once, {Brand}'s `platform_service` invoice to the customer is issued in the same transaction, and the money stays at the PA as the platform share until F5 settles it |

Release validation (I5 plus breakdown rules): lines must sum to the hold amount; no negative line; each line maps to an account; party refs match the hold; for `unregistered` sub-merchants S must be 0 and G95 must be present; TDS line present unless the breakdown states `tds_exempt_reason` (`below_5_lakh_individual` is validated against `party_fy_totals`). The ledger validates arithmetic, never rates.

Worked example (registered vendor, ₹1,00,000 + ₹18,000 GST, 10% commission, no platform fee): X = 11,800,000 paise. T = 10,000 (0.1% of 1,00,000). S = 50,000. C = 1,000,000; Cgst = 180,000. `vendor_payable` = 11,800,000 − 10,000 − 50,000 − 1,000,000 − 180,000 = **10,560,000 paise (₹1,05,600)**. Matches compliance note §5.4.

---

## 6. API surface

Base path `/v1`. All write endpoints require `Idempotency-Key` (UUID); the stored response is replayed for 24 h on the same key and body hash; a different body on the same key returns `409 IDEMPOTENCY_MISMATCH`.

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/payment-intents` | `payments:intent:create` (customer in own context, or Commerce/Projects service) | Body: customer_ref, purpose, purpose_ref, amount. Creates a hold in `requested` and a PA order; returns provider checkout params |
| GET | `/payment-intents/:id` | owner or `payments:intent:read` | |
| POST | `/holds/:id/release` | `payments:hold:release` (Projects/Commerce service only; no staff release since R1-52) | Body: breakdown lines; the payee must be the hold's (§4.1). Posts F2/F3, creates payouts, instructs PA transfers |
| POST | `/holds/:id/refund` | `payments:hold:refund` / `finance:hold:refund_disputed` | Body: amount, reason |
| POST | `/holds/:id/dispute` | `payments:hold:dispute` (core-api service, Support / Finance staff) | Body: `disputeRef`. Opens the caller's dispute row; idempotent |
| DELETE | `/holds/:id/dispute` | service: `payments:hold:dispute` (its own rows); staff: `finance:hold:clear_dispute` (Finance, any opener) | Body: `disputeRef`. Clears that dispute only; the hold stays disputed while another is open. `GET /holds/:id` lists the open ones |
| POST | `/holds/:id/earn` | `payments:hold:release` (core-api service only) | TF-13, `inspection-fees.md` §4. Idempotency-Key; body: `description`, `sacCode`, `taxablePaise`, `gstPaise`, `gstRateBps`, `customerStateCode`. Only an `inspection` hold (`HOLD_PURPOSE_INVALID`), released as a release is refused otherwise (`HOLD_DISPUTED`, `REFUND_IN_PROGRESS`, `AMOUNT_MISMATCH`), whose amount less refunds is the fee (`EARN_AMOUNT_MISMATCH`) and whose GST is the rate's within a paisa (`EARN_INVALID`); once (`HOLD_ALREADY_EARNED`). Posts F-earn, issues the `platform_service` invoice, publishes `payments.hold.released.v1` (`payeeRef` `platform`, no payouts) |
| PATCH | `/holds/:id/auto-release` | `payments:hold:schedule` (Projects) | Sets `auto_release_at` and stores the breakdown to use |
| GET | `/holds/:id`, `/holds?customer_ref=&purpose_ref=&status=` | owner or `payments:hold:read` | |
| GET | `/balances?account=&party_ref=&as_of=` | `ledger:balance:read` | Sum of postings; `as_of` supports point-in-time |
| GET | `/customers/:ref/summary` | owner or `payments:customer:read` | Open holds, pending refunds; this is the "wallet" view (D12), read-only |
| GET | `/customers/:ref/statement` | `payments:customer:read`, staff or service only (core-api, for the customer's statement page, core-api `GET /v1/me/statement`); never the customer directly, as the rows carry staff ids, failure codes and reasons | TF-UI-11. Every hold money reached (not `requested` or `void`) and every refund except `rejected` and `failed`, newest first, at most 200 of each (`truncated` when either list was cut), then each listed refund's hold when not among them (older, or `void`), with the summary's `heldPaise` and `refundingPaise` over every row; read-only. Known limit: an excess or late payment's incoming money is not a payment line of its own (it has no hold of its own); only its refund shows, labelled with its hold |
| GET | `/parties/:ref/tax-summary?fy=` | `payments:tax:summary` (core-api for Pricing's 194-O threshold, Finance) | Gross, TDS, TCS to date. Since R1-52 (SVC-13) the returns' inputs (`/tax/gstr8`, `/tax/tds-194o` with full PANs) take `payments:tax:read` and staff only (Finance); no service reads them |
| POST | `/journal-entries` | `ledger:entry:create` (Finance staff; service principals for F9–F11 only) | Generic entry; validates I1; used for remittance, reversal, write-off with dual control (`approved_by` ≠ `created_by`). As built, `POST /ledger/manual-entries` (R1-52): only a `reversal` names `reversesEntryId`; line roles are `debit`, `credit`, `adjustment`, `write_off`, `remittance` (never a role the flows post and the tax reports sum, such as `tds_194o`); `effectiveAt` may be backdated (no closed periods yet) but not in the future. The `/ledger/export` CSV defuses cells starting `= + - @` TAB or CR with a leading `'` |
| GET | `/journal-entries/:id`, `/journal-entries?source_type=&source_id=` | `ledger:entry:read` | |
| POST | `/sub-merchants` | `payments:submerchant:create` (Vendor Network) | Onboards a linked account at the PA with KYC fields and `gst_classification` |
| GET | `/sub-merchants/:party_ref` | `payments:submerchant:read` | The party's open sub-merchant |
| POST | `/sub-merchants/:party_ref/outdated` | `payments:submerchant:create` (Vendor Network) | R1-52 (SVC-17): the party's legal name, business type, PAN or GST details changed. Idempotent. Nothing new is paid to it: releases, auto-releases, payment links and payout retries get `SUBMERCHANT_OUTDATED`, its pending payouts wait; held money stays held |
| POST | `/sub-merchants/:party_ref/replace` | `payments:submerchant:create` (Vendor Network) | Body: the new KYC. Marks the old one outdated, closes it at the PA (`closeSubMerchant`), opens a new linked account (aggregator key `<party>.<n>.<hash>`, so a retry reuses it) and records the old as `closed_at`/`replaced_by`; the old is never paid again. The same details as the open account keep it (clearing `outdated_at`); with none open it onboards |
| POST | `/webhooks/:provider` | public, signature-verified | Stores `provider_events` first, processes in a worker |
| POST | `/settlement-reports/import` | `finance:settlement:import` or scheduled job | Body: report_date; fetches via provider adapter. R1-52 (SVC-23): only a day that is over in IST (`DAY_NOT_OVER`, `DAY_INVALID`, 422). **Re-import adds**: importing a day again fetches it again and adds the lines the PA reported since; lines already imported stay as first reported (their F5/F8 entries are posted) and a transaction is never imported twice. Imports of one day take turns (advisory lock) |
| POST | `/reconciliation/run` | `finance:reconciliation:run` or scheduled job | R1-52 (SVC-23): a day that is over only; **one run per day** (unique `run_date`): running a day again re-checks it and rewrites that row, `breaks_found` counting what the latest check found new; runs of one day take turns. A run also announces open breaks raised outside any run (a capture that differs, a second transfer for a payout) with `payments.reconciliation.break_found.v1` under its id, so every break reaches Finance once |
| GET | `/reconciliation/runs/:id`, `/reconciliation/breaks?status=` | `finance:reconciliation:read` | |
| PATCH | `/reconciliation/breaks/:id` | `finance:reconciliation:resolve` | Explain or write off (dual control for write-off) |

Error envelope from `@platform/http`. Domain error codes: `HOLD_INVALID_TRANSITION`, `HOLD_DISPUTED`, `BREAKDOWN_SUM_MISMATCH`, `BREAKDOWN_INVALID_LINE`, `TDS_EXEMPTION_NOT_APPLICABLE`, `SUBMERCHANT_NOT_ACTIVE`, `SUBMERCHANT_OUTDATED`, `IDEMPOTENCY_MISMATCH`, `PROVIDER_UNAVAILABLE`, `AMOUNT_MISMATCH`, `RETRY_REQUESTED`, `RETRY_NOT_REQUESTED`, `MAKER_CHECKER`, `DAY_NOT_OVER`, `DAY_INVALID`.

---

## 7. Provider interface

```ts
interface PaymentProvider {
  createOrder(input: { intentId; amountPaise; customerRef; notes }): Promise<{ providerOrderRef; checkout }>;
  verifyWebhook(rawBody: Buffer, headers): { valid: boolean; eventId: string; type: string; payload: unknown };
  createTransfer(input: { payoutId; providerPaymentRef; linkedAccountRef; amountPaise; onHold: boolean }): Promise<{ providerTransferRef }>;
  releaseTransfer(providerTransferRef): Promise<void>;          // for on-hold transfers
  reverseTransfer(providerTransferRef, amountPaise): Promise<{ providerReversalRef }>;
  createRefund(input: { refundId; providerPaymentRef; amountPaise; notes }): Promise<{ providerRefundRef }>;
  onboardSubMerchant(input: SubMerchantKyc): Promise<{ providerAccountRef; status }>;
  fetchSettlementReport(date): Promise<SettlementReportRaw>;
  fetchEscrowBalance(): Promise<{ balancePaise; asOf }>;         // for I4; may be derived from reports if the PA has no API
}
```

Adapters: `RazorpayProvider` (Orders + Route transfers with `on_hold`, Refunds, Linked Accounts, Settlements API), `MockProvider` (in-memory, deterministic, supports fault injection for tests). `EscrowBankProvider` (D11): the escrow bank for large projects, with `MockEscrowBank`, built in R2-66 (`bank-escrow.md`): a hold's `custody` says whether its money is at the aggregator or the bank, and refunds, payouts and their settled entries follow it. **R2-18** (`financing.md` §6): `checkoutOptions()` (EMI plans with rates, pay-later, bank offers; `GET /v1/checkout-options`), `createOrder({ emi })` for an order paid by one EMI plan only (a capture that is not that plan's EMI is refunded in full and lapses the intent: the subvention is given only on its plan), and the capture's `offerRef` kept on the intent; a bank-transfer intent's checkout names its account (`vaRef`) so a lending partner can pay it.

One **provider contract test suite** runs against both adapters (Razorpay in test mode behind a CI secret): create order → simulate capture → transfer on hold → release → settle → refund, plus webhook signature cases.

Capture model: when a milestone is funded, the customer's payment is captured in full and transfers to the vendor are created **on hold** at the PA at release time, then released immediately; or, if the PA supports it, created on hold at capture and released at approval. The adapter hides the difference; the ledger posts F2 only at release either way.

---

## 8. Events

Emitted (schemas in `@platform/contracts/events/payments/*.v1`):

| Event | When | Key fields |
|---|---|---|
| `payments.payment.captured.v1` | F1 | intent_id, hold_id, customer_ref, purpose, purpose_ref, amount |
| `payments.hold.held.v1` | hold → held | hold_id, purpose_ref |
| `payments.hold.released.v1` | hold → releasing | hold_id, breakdown summary (no PII), payout ids |
| `payments.hold.refunded.v1` | refund completed | hold_id, refund_id, amount |
| `payments.payout.settled.v1` / `.failed.v1` | F4 / payout failed | payout_id, payee_ref, amount, failure_code |
| `payments.reconciliation.break_found.v1` | run finds a break | run_id, break_id, kind, amount |
| `payments.submerchant.activated.v1` | PA activates linked account | party_ref |

Consumed: none in R0. (R1: `projects.milestone.completed.v1` to set auto-release; `support.dispute.opened/closed.v1` to toggle `disputed`. In R0 these are driven through the API by the test harness.)

---

## 9. Jobs (in `services/workers`)

| Job | Schedule | What |
|---|---|---|
| `payments.webhook-processor` | continuous | Processes `provider_events` in order per provider_ref; idempotent by `provider_event_id`; out-of-order events are parked and retried for 15 min, then alarmed |
| `payments.payout-instructor` | continuous (outbox consumer) | Creates PA transfers for `pending` payouts; retries with backoff |
| `payments.auto-release` | every 5 min | Releases holds past `auto_release_at` and not disputed |
| `payments.settlement-import` | daily 06:00 IST | Fetches yesterday's report; matches lines (F4, F5, F7, F8) |
| `payments.reconcile` | daily 06:30 IST | I4 and I7 checks; payouts pending 24 hours (`PAYOUT_WAITING`, R1-52); opens breaks; emits event; CloudWatch metric `reconciliation_breaks_open` |
| `payments.trial-balance` | nightly | Sum of all postings = 0; sum per entry = 0; alarms on any failure |
| retention purge (`src/retention.ts`, R1-52) | at start-up, then every `RETENTION_INTERVAL_MS` (hourly) | Erases `provider_events.payload` 90 days after receipt, 1,000 rows per statement with `FOR UPDATE SKIP LOCKED`; logs `retention purge done` and emits `RetentionPurgedRows` (`platform/payments`) |

---

## 10. Failure modes and responses

| Failure | Response |
|---|---|
| Duplicate webhook | `provider_event_id` unique; second copy acknowledged and ignored |
| Out-of-order webhook (settled before instructed recorded) | Park and retry; never post F4 without a matching payout; alarm after 15 min |
| PA unavailable on intent creation | 503 `PROVIDER_UNAVAILABLE`; client retries; no hold created |
| PA unavailable on release | Ledger entry F2 is posted (customer approval is a fact); payouts stay `pending`; instructor retries; vendor sees "payout processing" |
| Vendor transfer fails 3× | Payout `failed`, `vendor_payable` intact, event + alarm + Finance queue item; manual retry, asked by one Finance person and approved by another (R1-52) |
| Payee cannot be paid (outdated, replaced but not active, suspended) | Payout stays `pending` with the reason, no transfer asked for; after 24 hours untouched the daily run raises a `PAYOUT_WAITING` break (Finance emailed) and logs `payout waiting too long` (R1-52) |
| Captured amount ≠ intent | Post at captured amount, open `AMOUNT_MISMATCH` break, block release until explained |
| Customer pays twice for one intent | Second capture creates a `refund` automatically (full), break opened for visibility |
| Breakdown invalid | 422 with the failing line; nothing posted |
| Dispute opened after auto-release passed but job not yet run | The job re-checks the open dispute rows inside the transaction with `FOR UPDATE`; dispute wins |
| Reconciliation break | Open break, event, metric; Finance resolves with explanation or dual-control write-off; unresolved > 3 days escalates |
| Postgres failover mid-entry | Entry is one transaction; outbox write in the same transaction; no partial entries |

---

## 11. Security

- Service principals (`svc_projects`, `svc_commerce`, `svc_vendor_network`, `svc_pricing`) authenticate to Identity and receive only the permissions listed in §6; no service may call `POST /journal-entries` except for F9–F11 flows by staff.
- Webhook endpoint verifies signatures before parsing; raw body stored for forensics; replay window 5 min by timestamp.
- Bank details and KYC documents for sub-merchants are sent to the PA and **not stored** beyond `bank_last4` and status. Since R1-52 (SVC-13) the PAN the 194-O return needs is sealed with `PAYMENTS_DATA_KEY` (`sub_merchants.pan_enc`, `pan_last4` for display) and opened only by the 194-O report; `request_hash` is an HMAC with `PAYMENTS_HMAC_KEY` over the sorted request, so the bank account number in it cannot be guessed offline. A registered payee's GSTIN still shows its PAN, as every GSTIN does. Both keys are required (32 bytes, base64).
- `provider_events.payload` (the PA's raw body: payer contact, email, VPA, card or bank entities) is kept **90 days** for forensics, then erased by the retention purge (R1-52, SVC-13); processing reads only the parsed `event`, which stays with the row as the processing record. 90 days follows Communications' message variables (ADR-0008); the row itself stays with the ledger's 8-year records (compliance note §5.7).
- All mutations write `audit_log` with actor, request id and masked diff.
- Dual control (`approved_by` ≠ `created_by`) on reversals, write-offs, refunds of disputed holds and, since R1-52 (SVC-8), payout retries.

---

## 12. Testing

- Property tests: random breakdowns → I1 and I5; random sequences of hold transitions → state machine accepts only legal paths.
- Golden tests for F1–F8 postings, including the worked example above and the unregistered-vendor case.
- Idempotency tests: same key twice → one entry; same key different body → 409.
- Reconciliation test: fixture settlement report with one missing line and one extra line → exactly two breaks of the right kinds.
- Provider contract suite against `MockProvider` always and `RazorpayProvider` when the CI secret exists.
- Coverage ≥ 80% lines and branches on `holds`, `journal`, `reconciliation` modules (plan §5.8).

---

## 13. Open points

- Settlement import, break kinds, the Razorpay mapping and the daily schedule as built are recorded in ADR-0012.
- Whether the chosen PA supports creating transfers on hold at capture time (preferred: money is earmarked to the vendor earlier) or only at release; the adapter design allows both.
- `fetchEscrowBalance` may not exist as an API at every PA; fallback is deriving the balance from settlement reports, which weakens I4 to a daily check. Acceptable for R0.
- Financial-year boundaries for `party_fy_totals` use IST and 1 April; confirm Pricing uses the same clock source (`@platform/kernel/clock`).
