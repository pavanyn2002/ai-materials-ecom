# Self-service data rights — design

| | |
|---|---|
| **Status** | v1.2, 2026-10-24: built (§10) and reviewed (§11); runs on the stack still to be verified |
| **Plan task** | R2-64 |
| **Inputs** | DPDP Act 2023 s.6(4), s.11–s.14 and Rules 2025 r.8(3), r.14; compliance note (`PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md`) §2.7, §5.7; `compliance.md` (R1-47: notice, consents, the privacy page), `identity.md` §4.6 (step-up), §4.7 (erasure), `payments-ledger.md`, `invoices-and-tax.md` I2, `communications.md`, `notification-preferences.md`, `messaging.md`, `media.md`, `configuration.md` (settings), `support.md` (grievances) |
| **Deployable** | core-api module `privacy` (requests, orchestration, the Ops queue); a personal-data part in each core-api module that holds a person's data; internal routes in Identity, Payments and Comms; the bundle job in `workers`; `apps/web` (the account's privacy page), `apps/ops` (the queue) |

---

## 1. Purpose and boundary

A customer downloads everything the platform holds about them, erases their account, manages their consents and reaches the Grievance Officer, from their account and without writing to anyone. Requests that a rule cannot finish (open business, a part that keeps failing) wait in an Ops queue for a person.

core-api's `privacy` module owns the requests and runs them: it confirms the person, asks every part for its data or its erasure, retries what fails, and records each step in its audit log. It holds no personal data of its own beyond the request (the person's id and dates). **It does not** read other modules' tables or other services' databases: each core-api module contributes its own part through a port (`PersonalDataPart`, §6), and Identity, Payments and Comms each answer three internal routes (§4.2). Workers assembles the download from the parts core-api staged and never sees a database. Search holds no personal data (its documents are catalogue products and businesses), and the analytics lake holds ids and amounts only (ADR-0016), so neither is a part.

| # | Invariant |
|---|---|
| I1 | Only the person opens a request, for their own data, signed in and confirmed with a fresh code (Identity's step-up, within 10 minutes). Staff never open one for someone; they act only on requests in the queue |
| I2 | An export holds the person's data from every part and nobody else's: each part selects by the person's id alone, and each part's test proves a second person's rows never appear |
| I3 | The download is a private object, deleted after `privacy.rights.export_kept_days` (default 7); a link is issued only to its owner, within 10 minutes of a step-up code (v1.2), signed for 5 minutes, and every issue is audited |
| I4 | Erasure removes or detaches personal data and keeps only what a law makes us keep, under a recorded hold (data class, reason, until-date). Amounts never change: invoices and the ledger balance to the paisa before and after |
| I5 | Erasure waits while the person has open business (a project, a job, an order, a hold, a dispute); it goes to the queue with the reasons, and is checked again daily |
| I6 | Identity's part runs last: until every other part has erased, the account and its sign-in stay, so a failure can be retried and the person can still be told |
| I7 | Every step is audited (who, what, when, counts and data classes), and no audit row, log line or error carries personal data |
| I8 | At most one open request of each kind per person |

## 2. Data model

**`privacy_requests`** (core-api, `dsr_…`):

| Column | |
|---|---|
| `id`, `user_id` | the person (`usr_…`) |
| `kind` | `export` \| `erasure` |
| `status` | §3 |
| `attention` | why it needs a person: `blocked` (open business), `part_failed`, `bundle_failed`; null otherwise |
| `blockers` | jsonb: the open business found at the last check (`{ part, kind, ref, reason }[]`); ids and plain words only |
| `verified_at` | when the step-up code was confirmed |
| `erase_after` | erasure: the end of the cooling-off period |
| `bundle_media_id` | export: the bundle (`med_…`, purpose `data_export`) |
| `ready_at`, `expires_at` | export: when the bundle was ready, when it is deleted |
| `summary` | jsonb: erasure: per part, rows deleted and detached by data class, and the holds |
| `completed_at`, `cancelled_at` | |
| `closed_by`, `close_reason` | Ops' rejection |
| `next_run_at`, `leased_until` | the job's schedule and its lease (several instances run the job) |
| `created_at`, `updated_at` | |

A partial unique index allows one open request (`cooling_off`, `in_progress`, `needs_person`) per person and kind (I8). Indexes on `next_run_at` (the job), `(status, created_at)` (the queue) and `(user_id, created_at)`.

**`privacy_request_parts`**: `request_id`, `part` (e.g. `identity`, `core-api.commerce`), `position` (erasure order), `status` (`pending` \| `done`), `attempts`, `last_error` (an error code, never a message), `next_attempt_at`, `staged_key` (export: where the part's JSON waits for the bundle), `outcome` (erasure: the part's counts and holds), `done_at`. Primary key `(request_id, part)`.

Neither table holds personal data beyond the person's id. The parts' JSON lives in object storage under `private/data_export/…/<request id>/<part>.json` until workers bundles it; the bundle is a `media_objects` row of the new purpose `data_export` (private, not uploadable, `application/zip`, 50 MB, expiry set per object), owned by the person.

## 3. State machines

**Export:** `in_progress → ready → expired`; `in_progress → needs_person → in_progress` (Ops retry) or `→ rejected` (Ops close, with a reason).

| From | To | Trigger | Side effects |
|---|---|---|---|
| — | `in_progress` | the person, with a fresh step-up | one pending part row per part; audit `privacy.request.created` |
| `in_progress` | `in_progress` | the job: a part answered | its JSON staged; audit `privacy.part.exported` |
| `in_progress` | `in_progress` | the job: every part staged | the bundle asked of media (`media.bundle.requested.v1`); audit `privacy.export.assembling` |
| `in_progress` | `ready` | the job: the bundle is stored | `expires_at`; audit `privacy.export.ready` |
| `ready` | `ready` | the person asks for the link | a 5-minute signed link; audit `privacy.export.downloaded` |
| `ready` | `expired` | the job, at `expires_at` | media's sweep deletes the object; audit `privacy.export.expired` |
| `in_progress` | `needs_person` | a part failed 8 times, or the bundle failed or took a day | audit `privacy.request.needs_person` |

**Erasure:** `cooling_off → in_progress → done`; `cooling_off → cancelled` (the person); `cooling_off → needs_person` (blocked) `→ in_progress` (the daily check finds it clear, or Ops retry) or `→ rejected`; `in_progress → needs_person` (a part failed 8 times) `→ in_progress` (Ops retry).

| From | To | Trigger | Side effects |
|---|---|---|---|
| — | `cooling_off` | the person, with a fresh step-up | `erase_after = now + privacy.rights.erasure_cooling_off_days` (default 7); audit `privacy.request.created` |
| `cooling_off` | `cancelled` | the person | audit `privacy.request.cancelled` |
| `cooling_off`, `needs_person` (blocked) | `needs_person` | the job: some part reports open business | `blockers`, `attention = blocked`, checked again in a day; audit `privacy.erasure.blocked` |
| `cooling_off`, `needs_person` (blocked) | `in_progress` | the job: nothing open | one pending part row per part, Identity last; audit `privacy.erasure.started` |
| `in_progress` | `in_progress` | the job: the next part (in order) erased | its outcome kept; audit `privacy.part.erased` with counts and holds |
| `in_progress` | `done` | every part erased | `summary`; audit `privacy.erasure.done` |
| `needs_person` | `in_progress` / re-check | Ops retry (`privacy:requests:manage`) | failed parts' attempts reset; audit `privacy.request.retried` |
| `needs_person` | `rejected` | Ops close with a reason (a court order or a legal claim keeps the account; a duplicate) | staged parts deleted; audit `privacy.request.rejected` |

Any other transition answers `409 INVALID_TRANSITION`.

## 4. API

### 4.1 core-api

| Route | Auth | |
|---|---|---|
| `POST /v1/me/data-requests` `{ kind }` | a signed-in user | Opens a request after checking with Identity that this session confirmed a step-up code within 10 minutes (`403 STEP_UP_REQUIRED` otherwise); `409 DATA_REQUEST_OPEN` while one of the kind is open. 10 per hour per person |
| `GET /v1/me/data-requests` | a signed-in user | Their last 20 requests, with status, dates and, for a blocked erasure, the reasons |
| `POST /v1/me/data-requests/:id/cancel` | the owner | An erasure in its cooling-off period |
| `POST /v1/me/data-requests/:id/download` | the owner | A ready export: `{ url, expiresAt }`, a signed link valid 5 minutes |
| `GET /admin/data-requests?status=` | `privacy:requests:read` | The queue (newest first, 100); `needs_person` by default |
| `GET /admin/data-requests/:id` | `privacy:requests:read` | One request with its parts (attempts, last error code), blockers, summary and audit trail |
| `POST /admin/data-requests/:id/retry` | `privacy:requests:manage` | §3 |
| `POST /admin/data-requests/:id/reject` `{ reason }` | `privacy:requests:manage` | §3 |

`privacy:requests:read` goes to Support and Ops, `privacy:requests:manage` to Support (grievances and data requests are theirs); admins have both.

### 4.2 Each service's part (Identity, Payments, Comms)

The same three routes in each, schemas shared in `@platform/contracts/data-rights`, for services only:

| Route | Permission | |
|---|---|---|
| `GET /internal/personal-data/:userId` | `privacy:data:export` | `{ part, records }`: the person's rows by kind, JSON-safe |
| `GET /internal/personal-data/:userId/blockers` | `privacy:data:export` | `{ blockers }`: open business that must close first |
| `POST /internal/personal-data/:userId/erase` `{ requestId }` | `privacy:data:erase` | `{ part, deleted, detached, held }`. Idempotent: a second call erases nothing more and reports the same holds |

Identity also answers `GET /internal/sessions/:sessionId/step-up?userId=` (`sessions:step_up:read`): `{ stepUpAt }` for that user's session, null when none. core-api's client gets `privacy:data:export`, `privacy:data:erase` and `sessions:step_up:read`.

## 5. Events

New: `media.bundle.requested.v1` `{ mediaId, storageKey, partKeys }` (core-api → workers on the media queue, as `media.document.requested.v1`): the parts' keys and where the zip goes. Workers records the result through the existing `POST /internal/documents/:mediaId/rendered`; media treats a `data_export` object as it treats a PDF (the size from the stored object, a repeat with the same hash a no-op) and deletes the staged parts.

No event for the requests themselves: the person sees the status on their page, and nothing else reacts to it. Identity's `identity.user.erased.v1` (identity.md §4.7) stays unbuilt: every service is told synchronously, in order, through its route (I6).

## 6. Calls to other modules and services

**The port.** `PersonalDataPart { name; export(userId); blockers(userId); erase(userId, { requestId, at }) }`, defined in the `privacy` module. Each core-api module that holds a person's data exports a factory from its `index.ts` (`commercePersonalData`, …) that reads only its own tables; `src/privacy-ports.ts` lists them, and wraps the three services' clients as parts. Erasure order: core-api's parts, then Payments, Comms, and Identity last.

**What each part does on erasure.** Three treatments, by data class:

| Treatment | When | Examples |
|---|---|---|
| **Delete** | Data only the person uses, kept for no one else | carts and saved lists, boards, style profiles, preferences, push subscriptions, drafts, their own uploads, addresses, phone and email |
| **Detach** | A record other parties rely on that need not name the person | free text they wrote is replaced with "[erased]", contact snapshots (a delivery phone, a contact name) are cleared; the row keeps its id, amounts and dates and names the person only by their id, which leads nowhere once Identity has erased |
| **Hold** | A law makes us keep it | invoices, ledger postings, holds, payouts, orders and contracts: 8 years from the end of the financial year (compliance note §5.7: Companies Act s.128, CGST s.36); sign-in codes, sessions, access logs, message logs: a year (DPDP Rules r.8(3)), deleted by the existing retention purges |

Holds are reported per data class with the count, the reason and the until-date (`statutoryUntil`, `logsUntil` in `@platform/contracts/data-rights`). Invoices keep their amounts and GSTINs; a recipient name on an invoice issued to the person (a sole proprietor's trade account) becomes "Erased customer" and its address is cleared, the only change the invoice guard allows (Payments migration 0023); the issued PDF stays under the hold, as the statutory document.

**Per part** (each part's file says the same at its top):

| Part | Export | Blocks erasure | Erasure |
|---|---|---|---|
| `identity` | profile, phones and emails, addresses, consents, sessions (devices, dates), organisations | staff accounts; owning an active business organisation (vendor, seller, trade buyer) | name cleared and the account `deleted`; phones, emails and addresses deleted; sessions revoked (rows held a year, device names cleared); memberships removed and their household closed; consents kept as proof (ip hash cleared); sign-in codes held a year |
| `payments` | holds, payment intents, refunds, invoices with lines | a hold not yet released or refunded, a refund in flight | holds, intents, refunds, invoices and postings held 8 years; a recipient name on the person's invoices replaced, its address cleared, only where the person is the recipient (no GSTIN, or a GSTIN whose PAN is an individual's: holder type P); a firm's or company's invoice keeps its name (CGST Rule 46); the aggregator's raw webhook bodies for their payments erased |
| `comms` | notifications, preferences, the marketing-consent copy, push subscriptions, messages they wrote in threads | — | notification variables erased, the rows held a year; preferences, the consent copy and push subscriptions deleted; their thread messages' text replaced |
| `core-api.projects` | projects, contracts and the person's signature, milestones, their quote questions and snags, gallery consents, quick jobs, the stage documents they uploaded | a project not completed or cancelled; a quick job not released, refunded or cancelled | the request's scope and answers, cancel reasons, milestone issues, their questions (the 0080 trigger's erasure exception), snag words, quick-job notes and Ops' review notes on their stage documents become "[erased]"; an active gallery consent is withdrawn (held a year as proof); contracts, milestones and quick jobs held 8 years. Nothing deleted |
| `core-api.commerce` | carts, samples, installations, coupons, BOQs, reorders, shared carts and takes, checkouts, orders, claims, returns, sample fee refunds, RFQs, list items, stock-out misses, price watches and alerts, an order's transport, its changes and shared trips | an order not released, refunded or cancelled; a checkout awaiting payment; an open claim or return; an RFQ open or ordering; a sample fee refund due | carts and their parts, BOQ imports, reorders and takes deleted (a shared cart someone took is revoked instead); delivery contact, site notes, claim and return descriptions, RFQ notes become "[erased]" or null; price watches and alerts deleted; an order's transport, its changes and shared trips kept with the order (modes, dates and amounts, the person by id only); orders, checkouts, claims, returns and refunds held 8 years. A business buyer on a checkout and Ops' order notes stay (Q9) |
| `core-api.logistics` (v1.2) | the shipments of their orders, returns and replacements: their side's address and contact, the dates, who took delivery (Commerce names the references; Logistics knows no customer) | none of its own (an open order or return is Commerce's) | their side's name, contact name, phone and address lines become "[erased]", floor and note cleared, who took delivery "[erased]"; city, state and pincode stay; shipments held 8 years (the e-way bill, the freight invoiced). The seller's side stays |
| `core-api.support` | tickets and their customer-visible entries | an open dispute or grievance | subjects, CSAT comments and their own entries become "[erased]"; tickets held 3 years (consumer complaints, Q10) with staff replies |
| `core-api.reviews` | reviews they wrote, and the businesses' replies to them | — | rating kept; text "[erased]", name "Erased customer", photos cleared; replies deleted, and none taken after |
| `core-api.feedback` | vendors' ratings of them (no comment or author), their platform ratings | — | vendors' ratings of them deleted; their platform comments "[erased]" |
| `core-api.aftersales` | warranties, service requests, AMC plans | a service request not resolved; an AMC plan still running | warranty documents cleared; requests held 3 years with their words "[erased]"; an unpaid plan deleted, paid ones held 8 years |
| `core-api.boards` | their boards, items, share links and decisions | — | their boards with items, links and decisions deleted; decisions they made as someone's client detached |
| `core-api.catalogue` | the missing-product requests they made (name, brand, description, link) and Ops' answer; the package prices they asked for themselves | — | their requests deleted; a product added for one stays; package quotes kept (insert-only, a contract may rest on one; they name the person only by id) |
| `core-api.growth` | style profile, referral codes and referrals (their side only), supplier attributions | — | style profile, attributions and an unused code deleted; a used code retired; rewarded referrals held 8 years |
| `core-api.crm` | leads linked to their account and the activities' words (phone and email opened for them) | — | names, email, phone (a hash that can never match), city, brief and activity words erased; leads kept |
| `core-api.pricing` | promotion redemptions, reward coupons, their member rate cards | — | redemptions held 8 years; unused reward coupons ended; member rate cards archived |
| `core-api.network` | their background checks (outcome and dates, not the findings) | a site they supervise now; a check still pending | findings and notes cleared (as a DPDP withdrawal does), outcome and dates kept |
| `core-api.scheduling` | bookings for them | a confirmed booking still to come | cancel reasons "[erased]"; bookings held a year (they cannot be deleted) |
| `core-api.media` | their files by id, purpose, type, size and date | — | their uploads and data exports deleted, objects first; generated documents held 8 years |

**Identity's step-up** confirms the person (I1): the page asks Identity for a code to the primary contact (`POST /v1/me/step-up`, `…/verify`), then opens the request; core-api asks Identity when that session last confirmed one.

**Media** stages the parts, records the bundle and signs the link (`stageExportPart`, `requestBundle`, `bundleState`, `read`).

## 7. Failure modes

- **A service or module part fails** (down, slow, a bug): the part waits and is tried again after 1, 5, 15 and 60 minutes, then every 4 hours; after 8 attempts (about a day) the request needs a person. Other parts of an export go on meanwhile; an erasure goes part by part in order and stops at the failing one, so Identity never erases before the rest.
- **The blockers check cannot reach a part**: never read as "nothing open"; the erasure stays where it was and the check runs again in 15 minutes, until every part answers.
- **Workers fails to bundle**: the media object stays `rendering`; after a day, or once media marks it failed, the request needs a person; a retry stages the parts again.
- **Two instances run the job**: a request is leased (5 minutes) before it is worked on (`FOR UPDATE SKIP LOCKED`); erase routes are idempotent, so a lease that lapses mid-call repeats safely. Every write the job makes is fenced (v1.2): it matches only while the request is in the status it was claimed in and under that claim's lease, so a person's cancel or an Ops close made meanwhile is never overwritten, and a run whose lease lapsed stops (its bundle request rolls back).
- **Business opened after the erasure started**: open business is checked again before Identity's part (v1.2); found, the request is blocked as at the start and the daily check finishes it.
- **The person asks twice**: `409 DATA_REQUEST_OPEN`; a link asked twice is two links, both audited.
- **The person signs in during cooling-off**: nothing changes; they may cancel. Once Identity's part has run their sessions are revoked and the account cannot sign in; signing up again with the same phone makes a new account.
- **Logs**: ids, statuses, counts and error codes only; parts' errors are reduced to their code before they are stored or logged.

## 8. Tests

- **Each part** (core-api modules, Identity, Payments, Comms): its export holds the person's rows and none of a second person's; erasure deletes or detaches what it says and leaves the second person's rows untouched; the blockers name open business; erase twice is the same.
- **Payments**: after erasure, every invoice's totals, the sum of invoice totals and every account's balance are unchanged to the paisa, and the trial balance is zero; the recipient name is replaced and the GSTIN kept.
- **The privacy module** (integration, fake parts for the services): a request needs a fresh step-up; one open per kind; the export reaches `ready` once every part is staged and the bundle recorded, and the link goes to its owner only; a part that keeps failing sends the request to the queue and an Ops retry finishes it; a blocked erasure goes to the queue with its reasons and finishes once the business closes; Identity's part runs last; cancel in cooling-off; an audit row for every step, none with personal data; permissions on every route.
- **Workers**: the zip holds one file per part and a README, readable by a standard reader (the test inflates it with `node:zlib`).
- **Web and Ops**: unit tests of the views and their wording; Playwright (`apps/web/e2e/data-rights.spec.ts`): confirm with a code, the export becomes ready and downloads a zip; erase, cooling-off, cancel, erase again, and once due the account is gone.

## 9. Open questions (defaults built)

| # | Question | Default |
|---|---|---|
| Q1 | Cooling-off before erasure | 7 days (`privacy.rights.erasure_cooling_off_days`, 0–30), cancellable from the page; long enough to undo a mistake or a stolen phone, well inside the 30-day answer we publish |
| Q2 | How long a download is kept | 7 days (`privacy.rights.export_kept_days`, 1–30); links last 5 minutes |
| Q3 | Bundle format | A zip with one JSON file per part (`identity.json`, `core-api.commerce.json`, …) and a README; files the person uploaded are listed by id, purpose and date, not copied (they download them from their account) |
| Q4 | Who closes open business that blocks erasure | The person (cancel or finish it), or Support from the queue; the request is checked again daily and finishes by itself once nothing is open |
| Q5 | Invoices naming a sole proprietor | The database copy's name replaced and its address cleared; amounts, GSTINs and the issued PDF kept for 8 years under the hold (legal review, owner) |
| Q6 | Messages to say the export is ready or the account erased | None yet: the page shows the status; a message is a later template (Comms) |
| Q7 | Consent records after erasure | Kept, without the ip hash, as proof of what was agreed (DPDP s.6(10)); no purge yet deletes them, nor held invoices after their 8 years (follow-up) |
| Q8 | Correction and nomination (s.12, s.14) | Correction is the profile and address pages; nomination stays a support request |
| Q9 | Business accounts (a vendor's or seller's organisation) | Not erased with the person: an owner hands over or closes the organisation first, through Support (a blocker) |
| Q10 | How long consumer complaints are kept (support tickets, warranty claims) | 3 years from when they were raised (`HOLD_REASONS.consumer`: two years to complain under the Consumer Protection Act 2019 s.69, and time to answer); legal review (owner) |
| Q11 | Background-check findings in the export | Left out: the outcome and dates are exported, the findings stay sealed with Network's keys; the person asks Support for them |
| Q12 | Records that do not carry the person's account id (POS counter bills by phone, CRM leads never linked to an account, phone inbox threads, client-board links never opened) | Not found by an account's request; they hold a phone or a hash only and follow their own retention (the inbox's year); a person asks Support |

## 10. Built (2026-10-24)

| Where | What | Tests |
|---|---|---|
| `@platform/contracts/data-rights` | The parts' schemas, `ERASED_TEXT`, `ERASED_NAME`, the hold reasons and until-dates, `jsonSafe` | Through every part's tests |
| core-api `privacy` | `privacy_requests`, `privacy_request_parts` (migration 0118); the person's routes, the queue's routes, the job (`privacy.process()` every `JOBS_INTERVAL_MS`); `privacy.rights.*` settings | `privacy.test.ts`: step-up, one open per kind, the export to download (owner only, staff cannot read the bundle), expiry, a failing part to the queue and an Ops retry, cooling-off and cancel, blocked then erased with Identity last, Ops close; audit rows without personal data |
| core-api modules | One `personal-data.ts` per module (§6 table), wired in `src/privacy-ports.ts` | `personal-data-projects-commerce`, `-care`, `-growth-network`, `-media` |
| Media | Purpose `data_export`; staging, `requestBundle`, `bundleState`; a bundle recorded like a PDF | Through `privacy.test.ts` |
| Identity | The three routes and `GET /internal/sessions/:sessionId/step-up`; core-api's client permissions; `privacy:requests:*` for Support and Ops | `personal-data.test.ts` |
| Payments | The three routes; migration 0023 lets an erasure replace an invoice's recipient name and clear its address, nothing else | `personal-data.test.ts`: invoices and every balance unchanged to the paisa; the guard still refuses other changes |
| Comms | The three routes | `personal-data.test.ts` |
| Workers | `media.bundle.requested.v1`: a zip of the README and every part (`src/zip.ts`) | `bundle.test.ts` |
| `web` | The privacy page's download, erasure, consents and Grievance Officer; `/account/privacy/confirm` | `data-rights.test.tsx`; Playwright `data-rights.spec.ts` |
| `ops` | `/queues/data-requests` and a request's page: parts, blockers, holds, trail, retry and close | `data-requests.test.ts` |

**Follow-ups (owner, infra):** core-api's service client in each environment needs `sessions:step_up:read`, `privacy:data:export` and `privacy:data:erase` (`PLATFORM_CLIENTS`; rotate the AWS client's permissions); no purge yet deletes held records at their until-date (Q7); the legal review of Q5, Q10 and the hold reasons.

## 11. Review (2026-10-24, v1.2)

The code and security reviews' findings, and what was done:

| Finding | Done |
|---|---|
| The job's writes could overwrite a cancel or an Ops close, so a cancelled erasure ran anyway (high) | Every job write fenced on the claimed status and lease (§7); tests: a cancel during the blockers check stands |
| Shipments kept the person's site address and phone, and the export left them out (high) | `core-api.logistics` part (§6), with Commerce naming the references; `personal-data-logistics.test.ts` |
| Erasing an employee renamed the company's GST invoices (high) | Only invoices whose recipient is the person (no GSTIN, or an individual's PAN) are renamed (§6); test: a firm's invoice keeps its name |
| A download needed only a session (medium) | A fresh step-up within 10 minutes (I3); the web asks for a new code when it is older |
| Open business opened during a long erasure (medium) | Checked again before Identity (§7) |
| Workers trusted the event's part keys (low) | Only staged keys under part names are bundled |
| Hold dates from the UTC month (low) | The financial year read in IST |
| 0118's journal `when` was set ahead of the migrations before it | Re-dated after the last migration when merged onto the batch |

**Since (FG-07, `dpdp-loose-ends.md` A3):** each request keeps the account consent it acts under (`consent_id`, `notice_version`, migration 0232), asked of Identity's `GET /internal/personal-data/:userId/consent` when it is opened (`503 CONSENT_UNAVAILABLE` while Identity cannot answer), and Ops see it on the request.

**Left for later (low):** a late bundle retried by Ops can race the old workers job over the same staged keys; an export still running while the account is erased can leave a bundle for 7 days; the Ops close reason is free text in the audit row; Identity's erase route relies on core-api's blockers check for staff accounts and organisation owners; the 0023 guard is not tied to an erasure session setting; a CRM lead linked to the wrong account by an agent would be exported and erased with it; a blocked erasure cannot be cancelled by the person (as §3 says).
