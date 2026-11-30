# Network: sellers and trade buyers — design

| | |
|---|---|
| **Status** | v0.2, 2026-10-14: slices A and B built; review findings folded in |
| **Plan task** | R1-04 |
| **Inputs** | PRD §3.3, §3.4, §6.1 (match on verified vendors), §7.2 (profile), §8 (seller onboarding), §11 (lever 4), §14.2; R1 plan D13, D16, D17, T7, §5.5, §5.9; compliance note §5.2 (links only for onboarded payees), §5.3 (9(5) and labour-only), §5.7 (DPDP); ADR-0011 (sub-merchants); `docs/design/identity.md` (organisations, roles) |
| **Deployable** | `services/core-api` module `network`; one column added in `services/payments` (slice B) |

---

## 1. Purpose and boundary

Network decides **who may sell or buy as a business through {Brand}**. It holds each vendor's and seller's business details and checks them: PAN, GSTIN, a consented background check for vendors, and Ops' review. Every other module asks it one question: is this organisation eligible for work now? It also onboards the organisation's payout account at the payment aggregator, through Payments.

**In this product.** Network is a shared module. Its parties here are sellers and trade buyers
(editions.md E-D9: a business opens as a household, a trade buyer or a seller). The vendor's side
(trades, service areas, capacity, a vendor's background check, unregistered vendors, service
licences) belongs to the other product: it stays in the shared code and tables, but no vendor is
opened here. This note keeps the rules that name vendors where they share a table or a check with
sellers.

It does **not**:
- own organisations, members or sign-in (Identity);
- store bank details: they pass through to Payments and the aggregator; only the last four digits stay here;
- list products (Catalogue, Commerce);
- compute performance stats.

| # | Invariant |
|---|---|
| I1 | No background check reaches the provider without the subject's own consent: the signed-in user is the person checked, and the notice version and time are written before the provider is called. For individuals and proprietors the subject must give the application's own PAN; for firms the provider's consent step with the subject binds them (D17 procurement). Any PAN given for the subject is a person's, and after consent it is checked at the source to be issued in the subject's name; a mismatch fails the check (R1-52). The outcome is the subject's: other members of the organisation see that a check exists and whether it is running, and one general `background_check` reason. At most three checks per party reach the provider in a year, and withdrawing consent does not reset that |
| I1a | **No full Aadhaar number** (plan TC-04). A check takes one of the IDs `network.checks.id_types` allows: masked Aadhaar (`aadhaar_masked`, eight hidden digits and the last four), Aadhaar verified offline by the provider (`aadhaar_offline`, the paperless offline e-KYC XML or DigiLocker on the provider's page, the number given masked; **off as shipped**: the real adapter must run that step, D17), PAN, voter ID (EPIC format), driving licence or passport (its format). Any ID number whose digits, with every separator gone and full-width digits folded, are twelve (an Aadhaar number) or sixteen (a Virtual ID) is refused whatever its type (`AADHAAR_NUMBER_REFUSED`), an Aadhaar not in the masked form or a voter ID or passport not in its format too (`ID_NUMBER_INVALID`), and a type not allowed (`ID_TYPE_NOT_ALLOWED`), each before consent is recorded, so nothing of it is kept or sent. Aadhaar reaches the provider as `XXXXXXXX` and its last four digits. No ID number is stored, as before. Lawyer to confirm |
| I2 | Only an eligible party gets work. Eligible means `verified`, and for vendors a valid background check: clear, or adverse but cleared on Ops review, and not past its validity. For unregistered vendors it also means a turnover declaration for the current financial year. From slice B, it also means an activated payout account. Every reason a party is ineligible is reported |
| I3 | Unregistered parties are vendors only. Their trades are house-keeping trades, and they do not supply materials (compliance §5.3, D13). Sellers are registered |
| I4 | A registered party's GSTIN is active at the source and contains its PAN. A PAN's holder type matches the business type |
| I5 | Business details (legal name, business type, PAN, GST classification, GSTIN, material supply) change only in `draft`. Trades, service areas and capacity can change at any time within I3. Every change and transition is audited, with PII masked |
| I6 | Background-check findings, and Ops' review notes about them, are shown only to `network:manage` staff and never written to the audit log. When a newer check completes, or consent is withdrawn, they are erased; the outcome stays |
| I7 | Bank details never reach this module's tables or logs (slice B) |

## 2. Data model (`core_api` schema)

**`network_parties`**: one row per Identity organisation of kind `vendor` or `seller`, and since R1-14 `trade_buyer` (trade-accounts.md: a business verified to buy at a trade tier, with its `profession` and `trade_tier`; no trades, background check, payout account or turnover declaration).

| Column | Type | Notes |
|---|---|---|
| `org_id` | text PK | Identity's `org_…` |
| `kind` | `vendor` · `seller` · `trade_buyer` | `trade_buyer` since R1-14 (trade-accounts.md) |
| `status` | §3 | |
| `legal_name` | text | |
| `business_type` | text | Payments' list: `individual`, `proprietorship`, `partnership`, `private_limited`, `public_limited`, `llp`, `trust`, `society` |
| `pan_enc`, `pan_hash` | text | **PII** (an individual's PAN), sealed with `CORE_API_DATA_KEY`; the keyed hash (`CORE_API_HMAC_KEY`) serves Ops' exact-PAN search. Masked in audit and logs. A registered party's GSTIN contains its PAN and is public (K3), so the seal protects unregistered individuals above all (R1-52) |
| `pan_verified_at` | timestamptz null | Cleared when the PAN changes |
| `pan_name_match` | boolean null | The source's name against `legal_name`; shown to Ops. A mismatch needs an approver's override with a reason, audited (R1-52) |
| `gst_classification` | `registered` · `unregistered` | D13 |
| `gstin`, `gstin_verified_at` | text null, timestamptz null | Registered only |
| `gst_state_code` | text null | From the verified GSTIN |
| `turnover_declared_fy` | text null | Unregistered only: the financial year (`2026-27`) of the self-declaration that turnover is below the registration threshold |
| `supplies_materials` | boolean | False for unregistered (I3) |
| `trades` | text[] | Vendors: codes from `TRADES` (§6) |
| `service_pincodes` | text[] | Vendors: six-digit pincodes served |
| `max_concurrent_jobs` | int null | Vendors: capacity for matching |
| `status_note` | text null | Ops' note on the last decision |
| `verified_at` | timestamptz null | First verification |
| `created_by`, `created_at`, `updated_at` | | `created_by` is the owner or the Ops user (anchor sellers, D16) |
| `submitted_by` | text null | Who last submitted it; neither they nor `created_by` may approve it (R1-52) |

Slice B adds `payout_status` (`none`, or the account's status at Payments: `created`, `activated`, `needs_clarification`, `suspended`), `bank_last4` and `payout_checked_at`. Payments keeps the PAN it is given at onboarding, sealed (`sub_merchants.pan_enc`, SVC-13), and reports it on the 194-O input. R1-52 adds `outdated`: a save that changes the details Payments was onboarded with (legal name, business type, PAN, GST classification, GSTIN; only possible after a return to `draft`) marks an open account `outdated`. That blocks approval and work (`payout_outdated`) until the account is replaced while the party is `in_review`; the refresh job no longer reads its status. SVC-17: right after that save core-api tells Payments (`POST /v1/sub-merchants/:partyRef/outdated`), which then pays the old sub-merchant nothing new (releases refused with `SUBMERCHANT_OUTDATED`, pending payouts wait, held money stays held). `payout_checked_at` stays null until Payments has it; if Payments was down, the refresh job tells it first on each run until it answers. Opening the payout account of an `outdated` party calls `POST /v1/sub-merchants/:partyRef/replace` instead of onboarding: Payments closes the old sub-merchant at the aggregator and opens one with the new details, and the old one is never paid again.

**`background_checks`**: one row per check (`bgc_…`), newest wins.

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `org_id` | text FK | |
| `subject_user_id` | text | The person checked, who gave consent (I1) |
| `notice_version`, `consented_at` | text, timestamptz | Not null |
| `consent_withdrawn_at` | timestamptz null | DPDP withdrawal |
| `provider`, `provider_ref` | text, text null | |
| `status` | `requested` · `pending` · `clear` · `adverse` · `failed` · `withdrawn` | |
| `findings_enc` | text null | **Sensitive.** The provider's summary of an adverse result (I6), sealed (R1-52) |
| `review_outcome` | `cleared` · `upheld` null | Ops' decision on an adverse result |
| `reviewed_by`, `reviewed_at`, `review_note_enc` | | The note is sealed like the findings |
| `completed_at`, `valid_until` | timestamptz null | `valid_until` = completion + 365 days (D17) |
| `created_at`, `updated_at` | | |

The subject's date of birth, father's name, address and ID number go to the provider in the start request and are not stored (DPDP data minimisation).

## 3. State machines

**Party** (`stateMachine('network party', …)`):

| From → to | Trigger | Who | Conditions |
|---|---|---|---|
| (none) → `draft` | first save | owner, or Ops for anchor sellers | org kind `vendor` or `seller` |
| `draft` → `in_review` | submit | owner or Ops | details complete; PAN verified; registered: GSTIN verified and active; unregistered: I3 and a declaration for this financial year; vendors: a background check started |
| `in_review`, `verified`, `suspended` or `rejected` → `draft` | return | Ops | note. Business details can then change, for example when a vendor registers for GST; the party is ineligible until verified again |
| `in_review` → `verified` | approve | Ops | note (references and other checks done); vendors: a valid background check; not by the staff member who created or submitted it (403 `OWN_APPLICATION`); a PAN name mismatch needs `panNameOverride.reason` (422 `PAN_NAME_MISMATCH`, audited as `network.party.pan_name_overridden`); no `outdated` payout account (R1-52) |
| `in_review` → `rejected` | reject | Ops | note |
| `verified` → `suspended` | suspend | Ops (note), or the system on an adverse re-check, an expired check or withdrawn consent | |
| `suspended` → `verified` | reinstate | Ops | note; vendors: a valid background check |

An undeclared move returns 409 `INVALID_TRANSITION`.

**Background check:** `requested` → `pending` once the provider accepts it, or `failed` if it refuses. `pending` → `clear` or `adverse` when the result arrives. An adverse check gets a `review_outcome`. `requested` or `pending` → `withdrawn` when consent is withdrawn. Withdrawing a completed check's consent marks it withdrawn too, which ends its validity and erases its findings.

The job fails a check still `requested` after 10 minutes (the process stopped mid-call) or `pending` after 30 days (the provider lost it), so the party can start another. A new check may start only while no other is `requested` or `pending`. That covers the yearly re-check, which the owner starts within 30 days of expiry.

## 4. API

The owner's routes act on the active organisation (`orgScoped`). Staff routes are for Ops.

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/orgs/:orgId/network` | `org:network:read` | The party, its latest check (no findings) and its eligibility |
| `PUT /v1/orgs/:orgId/network` | `org:network:manage` | Create or update the application (I5). Re-verifies a changed PAN or GSTIN at the source |
| `POST /v1/orgs/:orgId/network/submit` | `org:network:manage` | `draft` → `in_review` |
| `POST /v1/orgs/:orgId/network/background-check` | `org:network:manage` | Start a check on the signed-in user, with `consent: true` and the notice version they saw (vendors only) |
| `DELETE /v1/orgs/:orgId/network/background-check` | `org:network:manage` | Withdraw consent for the latest check |
| `POST /v1/orgs/:orgId/network/payout-account` | `org:network:manage` | Slice B: bank details → Payments onboarding (verified parties only) |
| `GET /admin/network/parties?status=&kind=` | `network:read` | The Ops queue |
| `GET /admin/network/parties/:orgId` | `network:read` | A party with its checks; findings only with `network:manage` |
| `PUT /admin/network/parties/:orgId` | `network:manage` | Ops-assisted application (anchor sellers, D16); body as the owner's plus `kind` on creation |
| `POST /admin/network/parties/:orgId/submit` | `network:manage` | Submit for the party |
| `POST /admin/network/parties/:orgId/decision` | `network:manage` | `approve`, `return`, `reject`, `suspend` or `reinstate`, with a note |
| `POST /admin/network/checks/:checkId/review` | `network:manage` | Clear or uphold an adverse finding, with a note |

**Permissions.** Org owners get `org:network:read` and `org:network:manage`; members get `org:network:read`. Staff: `network:read` goes to admin, ops, support and finance; `network:manage` goes to admin and ops. Slice B gives core-api's service client `payments:submerchant:create` and `payments:submerchant:read`.

Other modules use `eligibility(orgId)` through the module's `index.ts`.

**Sellers' categories (R1-30).** Since Seller Hub's first part, the module also keeps the categories each seller may sell in: `network_seller_categories` (one row per seller and category, migration `0048_seller_category_approvals`), asked for by the seller's owner (`GET`/`POST /v1/orgs/:orgId/network/categories`, `…/:categoryId/withdraw`) and decided by Ops (`GET /admin/network/categories`, `POST /admin/network/parties/:orgId/categories/:categoryId/decision`: approve, reject, revoke). An approval covers the category and everything below it; `createSellerHub(…).categories.mayOffer(orgId, categoryPath)` answers Commerce's hook. The bulk upload's matching and the listing facts live beside it (`listing-*.ts`, `seller-hub.ts`). Design: `seller-hub.md` §2–§4.

## 5. Events

Commerce reads eligibility in-process. Since R1-24, every party transition publishes `network.party.status_changed.v1` (`orgId`, `kind`, `from`, `to`). Comms messages only a vendor on it, so in this product it sends nothing.

## 6. Calls to other modules and providers

**`VerificationProvider`** (T7), behind which Attestr (PAN, GSTIN) and the background-check provider (D17 procurement) will sit:
- `verifyPan(pan, name)` → `{ valid, nameMatch }`;
- `verifyGstin(gstin)` → `{ status: 'active' | 'inactive' | 'not_found', stateCode }`;
- `startBackgroundCheck(subject, consent)` → `{ providerRef }`;
- `backgroundCheckResult(providerRef)` → `{ status: 'pending' | 'clear' | 'adverse', findings? }`.

The **mock** is deterministic:
- **PAN:** invalid when its digits are `0000`; its name does not match when the name contains "mismatch".
- **GSTIN:** not found when its PAN's digits are `0000`, and inactive when they are `9999`.
- **Background check:** adverse when the subject's name contains "adverse", otherwise clear, on the first poll.

`VERIFICATION_PROVIDER=mock` is refused in production; staging may use it (ADR-0021). Production therefore waits for a real adapter, as D17 requires.

**Trades** (`TRADES`, code): each trade is marked `houseKeeping` when it falls within the 9(5) entry as compliance §5.3 reads it. Those trades are plumbing, electrical, carpentry, painting, tiling, false ceiling, waterproofing, fitting and fixing, appliance repair and cleaning. Civil work, interiors, fabrication and pest control are not. Catalogue services (R1-05) refer to these codes.

**Payments** (slice B): `POST /v1/sub-merchants` and `GET /v1/sub-merchants/:partyRef`, and since R1-52 `POST /v1/sub-merchants/:partyRef/outdated` and `.../replace`, through a `PayoutGateway` (the payments client in `server.ts`, a fake in tests). All four take `payments:submerchant:create` or `:read`, which core-api's client holds.

**Jobs** (core-api's jobs loop, each idempotent):
- poll `pending` checks and record results; an adverse re-check suspends a verified vendor;
- suspend verified vendors whose check has expired;
- slice B: refresh `pending` payout accounts; since R1-52, first tell Payments of `outdated` accounts it has not heard of.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Provider down during a PAN or GSTIN check | 503 `PROVIDER_UNAVAILABLE`; nothing is marked verified; the owner retries |
| Provider down when a background check starts | The check becomes `failed` (the consent record stays) and the response is 503; the owner starts a new one |
| Provider down while polling | Logged; retried on the next run |
| Duplicate submit or decision | The state machine refuses the second with 409 |
| Concurrent owner edit and Ops decision | Both lock the party row (`for update`); the edit fails if the party has left `draft` |
| Adverse re-check on a verified vendor | Suspended in the same transaction, with the reason in `status_note` |
| Consent withdrawn | The check is withdrawn and its findings erased; a verified vendor is suspended |
| A check stuck in `requested` or `pending` | Failed by the job (§3) |
| One check the provider keeps failing on | It moves to the back of the queue; the error is logged and the loop waits a full interval |
| Payments down when the payout account opens | 503 `PAYMENTS_UNAVAILABLE`; nothing stored; the owner retries, and Payments returns the same account for the same details |
| Payments already holds the party with other details | Its 409 `SUBMERCHANT_EXISTS` passes through; support resolves it. An `outdated` account is replaced instead (R1-52) |
| Payments down when a save makes the account `outdated` | The save succeeds; the refresh job tells Payments on its next runs, logging each failure (R1-52) |

## 8. Tests

- **The party state machine:** every declared move, and a refusal for each undeclared one.
- **Eligibility:** each reason in I2, and its absence once fixed.
- **I1:** no provider call without `consent: true`; the subject is the signed-in user.
- **I3 and I4:** unregistered sellers, materials or non-house-keeping trades are refused; a GSTIN without the party's PAN is refused, as is a PAN type that does not match the business type.
- **I6:** support cannot see findings; superseded findings are erased.
- **The adverse path:** a check is adverse, approval is refused, Ops clears the finding, approval succeeds; an adverse re-check suspends.
- **Jobs:** expiry suspends; polling is idempotent.
- **Ops-assisted onboarding** of an anchor seller.

The target is at least 90% branches on the module's rules.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Who is background-checked? | **The owner, who must be a person able to consent.** Supervisors and crew come with team management (R2) |
| Q2 | Are sellers background-checked? | **No.** They do not enter homes; their delivery partners are the logistics provider's responsibility |
| Q3 | When is the payout account opened? | **After verification**, so rejected applicants' bank details never reach the aggregator |
| Q4 | Re-check interval | **Yearly** (D17), started by the owner within 30 days of expiry; Ops sees upcoming expiries |

**Known limits, for later tasks** (from the slice A review):
- Withdrawal needs `org:network:manage` and withdraws every check of the party. A subject demoted to member cannot withdraw their own consent. Withdrawal does not yet reach the provider; the real adapter adds a cancel call (D17 procurement).
- Ops' `PUT /admin/network/parties/:orgId` trusts the `kind` Ops gives; it does not ask Identity for the organisation's kind. R1-41 (Ops operations) adds that lookup.
- A GSTIN is checked when saved, not again at submit or approval. R1-41 re-checks it at approval.
- Changing bank details, or business details after the payout account opens, goes through support (R1-43). Since R1-52 a business-details change marks the account `outdated`, Payments stops paying the old sub-merchant, and opening the account again replaces it (SVC-17). A change of bank details alone has no screen yet: support still handles it.
- The firm owner's identity is bound only by the provider's own consent step (I1); the real adapter must run it (D17 procurement).
