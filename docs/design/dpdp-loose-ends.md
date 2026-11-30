# Data protection loose ends — design

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built (§11), reviewed (§12); runs on the stack still to be verified |
| **Plan task** | FG-07 |
| **Inputs** | DPDP Act 2023 s.2(u), s.8(6), s.9, s.11–s.13; DPDP Rules 2025 r.7, r.10; `data-rights.md` (the data requests), `compliance.md` (notice and consents), `identity.md` §4.1 (sign-in), `configuration.md` C6 (statutory keys); the runbook `docs/runbooks/personal-data-breach.md`; `docs/compliance-checklist.md` §4 |
| **Deployable** | Identity: the declaration of age at sign-up (migration 0011) and the account consent for core-api; core-api: the module `breaches` (the register, migration 0232) and the `privacy` module's consent on each request; `apps/web`, `apps/pro`, `apps/seller` (the sign-in), `apps/ops` (`/breaches`, the data request page) |

> An engineering reading of the DPDP Act 2023 and the DPDP Rules 2025, not legal advice. Every
> value the Rules set is a setting marked "CA/lawyer to confirm" (§7), and counsel decides each
> notice (the runbook). The duties apply from 13 May 2027 (checklist §4).

---

## 1. Purpose and boundary

Three gaps the 2026-11-27 review found in the data-protection controls:

- **A1. Adults only (r.10).** A child's data needs a parent's verifiable consent. The platform is for adults and does not offer that path: a person declares they are 18 or over when their account is created, the account consent keeps the declaration, and an account is refused without it.
- **A2. The breach register (r.7).** The runbook said what to do; nothing recorded it. Ops now keep a register of personal-data breaches: when each was found, what it affected and whose, the steps taken, and the notices with their clocks: the Board's intimation, its detailed report within 72 hours, and the notice to each person affected. Overdue clocks are flagged.
- **A3. Requests record their consent.** A person's download or erasure request now keeps the account consent it acts under (Identity's id and the notice's version) and Ops see it on the request.

**Not here:** sending anything. No message goes to the Board or to people from the register; each notice goes by its own channel (the Board's, email and the person's account) and is recorded with its text. CERT-In's 6-hour report and the payment provider's notice stay runbook steps (recorded as steps of kind `notify_other`). A parental-consent flow is out of scope (§10 D1).

| # | Invariant |
|---|---|
| B1 | A breach holds kinds of data and kinds of people with a count, never who they are; its words are a staff member's account and are never logged or audited |
| B2 | Every clock runs from awareness, by the hours in force at awareness; awareness never changes once recorded. The report's deadline moves only by the Board's extension, recorded with its reference |
| B3 | Each notice is recorded once, sent (with how, when and its text) or not owed (with counsel's reason); a clock without one is overdue from its deadline, and the sweep flags it once |
| B4 | Steps are appended, never changed |
| B5 | A breach closes only once contained and every notice is recorded; a closed breach takes nothing more |
| B6 | Times are in order: started no later than aware, contained no earlier than started, nothing ahead of now |
| B7 | Every write is audited in its transaction with ids, kinds, counts and times only |
| B8 | Reading needs `privacy:breaches:read`; every write `privacy:breaches:manage`; staff only |
| A1 | Identity creates an account only when the person declares they are 18 or over; the refusal writes nothing and leaves the code good; people with an account are not asked again |
| A3 | A request keeps the consent it acts under, or the notice in force when the person has none; Identity unreachable opens nothing |

## 2. Rules

`services/core-api/src/modules/breaches/rules.ts`, pure: the data categories (contact, identity, address, financial, KYC, messages, photos, location, credentials, other), the kinds of people (customers, vendors, sellers, staff, leads), the step kinds (contain, evidence, assess, remediate, notify_other, other), the notices and their outcomes, `clocksFrom` (B2), `dueOf` (the report's extension), `clockState` (due, overdue, sent, sent late, not owed), `overdueKinds`, `nextDue`, `closeProblem` (B5), `timelineProblem` (B6), `noticeTimeProblem` and `registerOrder` (overdue first, then by next deadline, closed last).

## 3. Data

**Identity, migration 0011:** `consents.adult_declared_at`, set on the `account` consent made at sign-up; null on every other row and on accounts made before FG-07. The person's export includes it; erasure keeps it with the consent as proof (data-rights.md Q7).

**core-api, migration 0232:**

| Table | |
|---|---|
| `data_breaches` (`pdb_`) | title, summary, `aware_at`, `started_at`, `contained_at`, `categories`, `principal_kinds`, `affected_count`; the three deadlines fixed at recording (`intimation_due_at`, `report_due_at`, `principals_due_at`), the Board's `report_extended_to` and `extension_reference`; the sweep's flags `*_late_at`; `status` (`open`, `closed`), `closed_at`, `closed_by`, `close_note`. A CHECK holds B5 (closed needs contained), B6 and the extension after the deadline |
| `data_breach_steps` (`pds_`) | `kind`, `taken_at`, `note`, `recorded_by` (B4) |
| `data_breach_notices` (`pdn_`) | `kind`, `outcome`, `sent_at`, `channel` (needed when sent), `reference`, `recipients` (the people's notice), `body` (the text as sent, or the reason), `recorded_by`; one per breach and kind (unique index) |
| `privacy_requests` | `consent_id`, `notice_version` (A3); null on requests from before |

0232 also seeds the three statutory clock values (configuration.md C6), in force from the Rules' publication (13 November 2025).

## 4. Routes

| Route | Permission | |
|---|---|---|
| `GET /admin/breaches?view=open\|closed` | `privacy:breaches:read` | The register with each breach's clocks, overdue flag and next deadline (500 open, 100 closed) |
| `POST /admin/breaches` | `privacy:breaches:manage` | Records one: title, summary, aware at, optional start and containment, categories, kinds of people, optional count |
| `GET /admin/breaches/:id` | `privacy:breaches:read` | The breach, its steps, its notices with their text, its trail |
| `POST /admin/breaches/:id/facts` | `privacy:breaches:manage` | The facts as they firm up (any of title, summary, start, containment, categories, kinds, count); never awareness |
| `POST /admin/breaches/:id/steps` | `privacy:breaches:manage` | A step taken |
| `POST /admin/breaches/:id/notices` | `privacy:breaches:manage` | A notice as given, or not owed; `409 NOTICE_RECORDED` the second time |
| `POST /admin/breaches/:id/extension` | `privacy:breaches:manage` | The Board's longer period for the report, with its reference; refused once the report is recorded |
| `POST /admin/breaches/:id/close` | `privacy:breaches:manage` | `409 BREACH_NOT_CONTAINED` or `BREACH_NOTICES_OPEN` until B5 holds |

**Who holds them.** Support and Finance read (Support answers the people affected and the Grievance Officer's questions; Finance answers for payment data and the payment provider); Ops read and manage (they run the incident with the runbook); admins hold both through Ops. Statutory clock values are drafted by Finance and activated by a second person, as for every statutory key (configuration.md §4).

**Identity.** `POST /v1/auth/otp/verify` takes `adultDeclared`; a code that would create an account without it answers `422 ADULT_DECLARATION_REQUIRED` inside the code's transaction, so nothing is written and the code stays good (it is not counted by the OTP failure alarm). `GET /internal/personal-data/:userId/consent` (`privacy:data:export`, services only, core-api's client already holds it) answers the account consent in force, `{ id, noticeVersion, givenAt }` or null.

**Data requests.** `POST /v1/me/data-requests` asks Identity for that consent after the step-up and before opening (`503 CONSENT_UNAVAILABLE` when Identity cannot answer); `GET /admin/data-requests/:id` returns `consentId` and `noticeVersion`.

## 5. Events

None. The sweep's overdue flag is an audit row (`breaches.clock.overdue`) and a log warning, `personal-data breach notice overdue`, with the breach id, the notice and its deadline only: an alarm can match it as the takedown and SLA warnings are matched.

## 6. Jobs

`breaches.sweep()` every `JOBS_INTERVAL_MS`: open breaches with a clock past its deadline, not yet flagged and with no notice recorded (100 at a time, `FOR UPDATE SKIP LOCKED`), get that clock's `*_late_at`, an audit row each and the warning. An extension clears the report's flag, so its new deadline is flagged again if it passes.

## 7. Settings

Statutory, dated, two-person, group Privacy › Personal-data breaches; seeded by 0232.

| Key | Default | Range | Basis |
|---|---|---|---|
| `breaches.clocks.board_intimation_hours` | 24 | 1–72 | r.7(2)(a), "without delay": a working reading. CA/lawyer to confirm |
| `breaches.clocks.board_report_hours` | 72 | 1–72 | r.7(2)(b): 72 hours, or longer as the Board allows (recorded per breach). CA/lawyer to confirm |
| `breaches.clocks.principal_notice_hours` | 72 | 1–168 | s.8(6), r.7(1), "without delay": a working reading. CA/lawyer to confirm |

## 8. Screens

- **Sign-in (web, Pro, Seller Hub):** the code step has "I am 18 or over" and a line saying the service is for adults and that this is confirmed when an account is created. A new account without it comes back to the code step with "This service is for adults. Tick “I am 18 or over” and enter your code again to create your account." (en, with hi and kn drafts in web and Pro; Seller Hub is English only).
- **Privacy notice:** the Children section says 18 or over, the declaration is kept, no account for children and no parent's consent; a new section says people are told of a breach without delay and the Board is told.
- **Ops `/breaches`:** the register (Open, Closed), overdue first, with whose data, the next deadline and notices recorded; **Record a breach** (managers). **`/breaches/:id`:** the clocks table, what happened, steps, notices with their text, the trail; for managers, the facts, a step, a notice (the people's notice drafted from the runbook's template), the Board's extension, and closing.
- **Ops data request:** "Acted under" names the account consent and the notice version.

## 9. Tests

| Where | What |
|---|---|
| `core-api/test/breach-rules.test.ts` | Clocks from awareness, states, next deadline, closing, the timeline; properties: overdue exactly when unrecorded past the deadline, and the register's order a stable permutation |
| `core-api/test/breaches.test.ts` | Recording with the seeded hours, refusals (future, order, empty kinds), steps, facts, each notice once, close only when contained and all recorded, the extension, the sweep flags once and only unrecorded clocks, readers read only, others refused, no free text in the audit |
| `core-api/test/privacy-consent.test.ts` | A request keeps the consent's id and version, the notice in force without one, Ops see it, Identity down opens nothing |
| `identity/test/login.test.ts` | No account without the declaration, nothing written and the code still good; the account consent keeps it; existing people not asked |
| `identity/test/personal-data.test.ts` | The consent route: the account consent in force, nobody else's, permissions |
| `ops/test/breaches.test.ts`, `ops/test/data-requests.test.ts` | Navigation, rows, forms, close blockers, the consent line |
| `web/test/adults-only.test.tsx`, `pro/test/sign-in.test.ts`, `seller/test/sign-in.test.ts` | The declaration sent when ticked, the refusal's words in each language, the privacy notice |
| `ops/e2e/breaches.spec.ts` | Record a breach, a step, containment, three notices (two sent, one not owed), close, find it closed; axe on each screen |

The e2e helpers and smoke scripts that create accounts now send or tick the declaration.

## 10. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | Adults only, no parental-consent path (r.10's verifiable consent is not built) | The platform contracts building work and payments; a child has no use for it. Building verifiable parental consent (r.10(1)) means identity checks of a parent: out of scope by the brief, recorded here and in the checklist |
| D2 | A checkbox, not a date of birth | Simplest fit for a code sign-in with no profile form; collects no birth date (data minimisation, s.6). r.10 asks for due diligence, not proof: the lawyer may ask for more |
| D3 | Asked on the code step, required only when the code creates an account | One form for everyone; people with an account are not asked again and nothing breaks for them. The refusal rolls back, so the same code works once ticked |
| D4 | Accounts from before FG-07 are not asked | They signed up under the same "for adults" notice; asking would block every current customer. Their consent has no declaration (null), which the export shows |
| D5 | The declaration lives on the account consent row (`adult_declared_at`) | The brief: the consent record keeps it; it is then proof with the consent and survives erasure as the consent does |
| D6 | Staff accounts, made by an admin, need no declaration | Staff are employees, not data principals signing up |
| D7 | The register lives in core-api as a module of its own | The other Ops registers (takedowns, data requests) are there; it reads no other module |
| D8 | "Without delay" read as 24 hours for the Board and 72 for people | The Rules give no number; 24 hours keeps the intimation well inside the 72-hour report; the people's notice carries what the report establishes. Both are settings for the lawyer |
| D9 | A notice may be recorded "not owed" with counsel's reason, and that counts for closing | Before 13 May 2027, and for incidents that turn out not to be personal-data breaches, counsel may decide no notice is owed; the runbook asks for that decision to be written down |
| D10 | One record per notice kind; a later correction is a step | Keeps "sent once" simple; a follow-up report to the Board is a step of kind `notify_other` with its text |
| D11 | Support and Finance read, Ops and admins manage | The brief's split; Ops run incidents (the runbook's lead), Support answers people, Finance answers for payment data |
| D12 | No purge of breach records | The Board may ask later; counsel sets a retention. Recorded for the legal review |
| D13 | The consent a request acts under is the account consent; without one, the notice in force | Data rights do not depend on consent, but the record shows which notice the person had; seeded or older accounts have no consent row |
| D14 | Correction has no request to record | Correction is the profile and address pages (data-rights.md Q8): nothing is filed, so nothing to keep |
| D15 | Identity unreachable when opening a request: 503, try again | As the step-up check does; a request is never opened unrecorded |
| D16 | The privacy notice's text changed without a new version number | Versions are set on the register (configuration.md C7) when the owner publishes; the policies are still under legal review |

## 11. Built (2026-11-27)

As §3 to §9: Identity migration 0011, core-api migration 0232 (seeding the clocks), the `breaches` module and its wiring, the sweep job, the permissions `privacy:breaches:read` and `privacy:breaches:manage` (Finance and Support read; Ops manage; admins through Ops), id prefixes `pdb`, `pds`, `pdn`, the screens and the tests.

**Follow-ups (owner, infra):** ~~the log alarm on `personal-data breach notice overdue`~~ (built by FG-30: `brand-<env>-breach-notice-overdue` in the observability module, live once the owner applies it); counsel's reading of the three clocks and of D1, D2, D8 and D12; the Board's reporting channel in the runbook.

## 12. Review (2026-11-27)

A code and security review of the diff (personal data, authorisation, audit):

| Finding | Done |
|---|---|
| Free text in a breach, a step or a notice can describe people | Never logged or audited (B7); the audit rows carry ids, kinds, counts and times only (tested); the forms say kinds and counts, never names |
| A form value like `toString` passes an `in` check | Ops' parsers use own-property checks; core-api's zod enums refuse anything else |
| The sweep could re-read clocks already recorded or extended, every run | It selects only clocks past their effective deadline, unflagged and with no notice |
| The refused sign-up could be an oracle for whether an account exists | It answers only after the right code, which proves control of the contact |
| The refusal could count toward the OTP failure-spike alarm | Excluded: the code was right |
| Every route is staff-only with the read or manage permission, ids validated by pattern; writes lock the breach row (`FOR UPDATE`) so a close and a notice cannot interleave | As built; permissions tested for reader, manager, other staff, customers and services |

**Left for later (low):** steps and notices are append-only by the service, not by a database trigger; the closing note is free text kept on the row (not audited).
