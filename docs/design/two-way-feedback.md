# Two-way feedback — design

| | |
|---|---|
| **Status** | v0.1, 2026-10-19: built against the defaults in §9 |
| **Plan task** | R2-38 |
| **Inputs** | `reviews.md` (R1-15: the customer's review of the vendor, unchanged); `milestones.md` (M5: the handover milestone's release completes a project); `quick-jobs.md` (Q4: a job's hold released ends it); `projects.md` P2 and `quick-jobs.md` Q3 (matching and dispatch rank on verifiable facts); `kpis.md` (KPIs only from domain events, SVC-11; ADR-0016's PII guard); `support.md` (the ticket page Ops work from); `pro-app.md` (the owner acts for the organisation) |
| **Deployable** | `services/core-api` module `feedback`; the prompt in `apps/pro` (vendor) and `apps/web` (customer, beside the review); Ops' views in `apps/ops`; the platform score in `packages/analytics` and `infra/athena/kpis.sql` |

---

## 1. Purpose and boundary

When a project or quick job reaches its final release, each side gets a 30-second prompt. The customer already reviews the vendor (R1-15, unchanged). This adds:

- **the vendor's rating of the customer:** 1–5 stars, tag pills (site access, approvals, brief, reachability) and one optional comment. Ops see it (on the project, the support ticket and the feedback page), and matching reads it (§3). It is never shown to the customer, other vendors or the public;
- **each side's rating of {Brand}:** 1–5 and an optional comment, for the KPIs.

It does **not**:
- touch reviews: the customer's review of the vendor stays R1-15's, with its own form, moderation and public page;
- decide whether work is finished: it reads the project's or job's own status (Projects);
- rank vendors by what customers say about them (R1-15's stats are for the public page; matching stays on verifiable facts, P2);
- moderate: neither rating is ever published, so there is nothing to moderate. A comment is kept only for Ops to read.

| # | Invariant |
|---|---|
| F1 | Feedback opens only at the final release: a project `completed` (its handover milestone released, M5) or a quick job `released`. Before that, `FEEDBACK_NOT_OPEN` (409) |
| F2 | Only the subject's own sides rate: the customer (their own job), and the vendor organisation the work was done by, through its owner (`org:projects:manage`). Anyone else's subject is a 404 |
| F3 | One rating per side per job: the vendor's rating of the customer is unique per subject, each side's platform rating unique per subject and side. Written once, never changed; a second write, or a race between two, is `FEEDBACK_EXISTS` (409) for all but the first (`INSERT … ON CONFLICT DO NOTHING`) |
| F4 | A vendor's rating of a customer is never shown to the customer or publicly: no customer, public or other vendor's route reads `customer_ratings`; only the rating vendor (its own row) and staff with `feedback:read` do |
| F5 | The platform score reaches the KPIs only through the domain event `projects.platform_rating.submitted.v1` (ids, side and the 1–5 rating; never the comment) |
| F6 | Matching uses a customer's ratings only to order vendors, never to exclude one (§3) |

## 2. Data model (`core_api` schema)

**`customer_ratings`** (`crt_…`): the vendor's rating of the customer.

| Column | Notes |
|---|---|
| `subject_kind`, `subject_id` | `project` (`prj_…`) or `quick_job` (`qjb_…`); unique together (F3) |
| `customer_id` | `usr_…`, the subject's customer |
| `vendor_org_id` | `org_…`, the vendor that did the work |
| `rated_by` | `usr_…`, the vendor's owner who rated |
| `rating` | 1–5 |
| `tags` | At most 8 of the tag list (§4), distinct |
| `comment` | Optional, at most 500 characters. May hold personal data: never logged, never in audit or events |
| `created_at` | |

Indexes: (`customer_id`, `created_at`) for Ops' views and matching; (`created_at`) for the feedback page.

**`platform_ratings`** (`plr_…`): either side's rating of {Brand}.

| Column | Notes |
|---|---|
| `subject_kind`, `subject_id` | As above; unique with `side` (F3) |
| `side` | `customer` or `vendor` |
| `rated_by` | `usr_…` |
| `org_id` | The vendor organisation on the vendor side; null on the customer's (check constraint) |
| `rating` | 1–5 |
| `comment` | Optional, at most 500 characters; as above |
| `created_at` | |

Index: (`side`, `created_at`).

Neither table holds money or a balance (R2 §5.2).

## 3. Flows

**No state machine.** A rating is one immutable row with no status: it exists or it does not (R2 §5.3 asks for one where an aggregate changes state). Each write has an audit row in its own transaction: `feedback.customer_rated` (rating, number of tags) and `feedback.platform_rated` (side, rating), never the comment.

| Step | Who | Effect |
|---|---|---|
| A project's handover milestone or a quick job's hold is released | Payments' event (existing) | The subject is `completed` / `released`: the prompts open (F1) |
| The vendor rates the customer | vendor owner, in Pro | A `customer_ratings` row; nothing published |
| Either side rates {Brand} | customer in web, vendor owner in Pro | A `platform_ratings` row and `projects.platform_rating.submitted.v1` in the same transaction (outbox) |

**Matching (F6).** For a customer's later project or quick job, a vendor that rated that customer **2 stars or fewer** ranks **after** the vendors that did not, inside the existing order (trial, load, time verified, id). It is never excluded: Ops can still shortlist it, and dispatch still offers it when no one else is free. The project proposal's facts carry `ratedCustomerLow: true` for such a vendor so Ops see why. The point is to avoid re-pairing two sides that did not work well together, without acting on one vendor's word against a customer anywhere else.

**Support.** The Ops ticket page shows the customer's feedback from vendors (count, average, tag counts, the latest comments) beside the ticket, so the agent knows of earlier site-access or approval trouble.

## 4. API

Tags (the pills, in this order): `site_ready` (site ready on time), `site_access_issues` (site access problems), `prompt_approvals` (prompt approvals), `slow_approvals` (slow approvals), `clear_brief` (clear requirements), `scope_changes` (frequent changes), `respectful` (respectful), `hard_to_reach` (hard to reach).

| Route | Auth | Does |
|---|---|---|
| `GET /v1/feedback/:subjectKind/:subjectId` | the subject's customer | `{ open, platform }`: whether feedback is open (F1) and their own platform rating. Never the vendor's rating of them (F4). 404 for anyone else's subject |
| `POST /v1/feedback/:subjectKind/:subjectId/platform` | likewise | `{ rating, comment? }`, 201. `FEEDBACK_NOT_OPEN`, `FEEDBACK_EXISTS` |
| `GET /v1/orgs/:orgId/feedback/:subjectKind/:subjectId` | `org:projects:read`, org-scoped | `{ open, customer, platform }`: the vendor's own rating of the customer and its own platform rating. 404 unless the work was this organisation's |
| `POST /v1/orgs/:orgId/feedback/:subjectKind/:subjectId/customer` | `org:projects:manage` | `{ rating, tags, comment? }`, 201; as above |
| `POST /v1/orgs/:orgId/feedback/:subjectKind/:subjectId/platform` | `org:projects:manage` | `{ rating, comment? }`, 201; as above |
| `GET /admin/feedback/:subjectKind/:subjectId` | `feedback:read` | Both sides of one job (the customer rating and the two platform ratings), its `customerId`, and that customer's `history` from every vendor (as below). 404 for no such job |
| `GET /admin/customers/:userId/feedback` | `feedback:read` | A customer's summary (count, average, tag counts) and their latest 50 ratings from vendors, with vendor names |
| `GET /admin/feedback?view=customers\|platform` | `feedback:read` | The latest 100 of either list; for `platform`, each side's count and average |

New permission `feedback:read`: Ops, Support (and so Admin). Writes have the reviews' per-person rate limit (60 an hour). Comments are trimmed; an empty one is stored as null.

## 5. Events

Published: `projects.platform_rating.submitted.v1` `{ ratingId, subjectKind, subjectId, side, rating, ratedBy, orgId }` (ids, the side and the rating; no comment). The `projects.` prefix already routes core-api's events to `analytics-events` (`kpis.md` §1, locally and the owner's G2 in AWS), where it maps to `platform_rated`. Nothing is published for the vendor's rating of a customer (F4: it has no consumer and should travel nowhere).

Consumed: none (the subject's status is read when a rating is written).

## 6. Calls to other modules

Through ports wired in `app.ts`: `subject(kind, id)` reads `projects` and `quick_jobs` for the customer, the vendor and whether it is released (as Reviews' port does); `orgNames` from Network for Ops' lists. Projects reads the vendors that rated a customer low through its own port `lowRatedBy(customerId)` (matching, dispatch and booking), so neither module reads the other's tables.

## 7. Failure modes

- **Two submits at once** (a double tap, two devices): one insert wins, the other gets `FEEDBACK_EXISTS`; the audit row and the event are only the winner's (same transaction).
- **A subject refunded instead of released** (an issue Ops refunded): never released, so no feedback (§9 Q2).
- **A project cancelled after completion** cannot happen (no transition out of `completed`).
- **The analytics route down:** the event waits in the outbox like every other.
- **The ratings read fails during matching:** the error surfaces (matching is an Ops action and is retried), rather than silently ranking without it.

## 8. Tests

`services/core-api/test/feedback.test.ts` through the generated client: F1 for both kinds (before and after the release); F2 (outsider, another vendor, a member without `org:projects:manage`); F3 (a second write, and concurrent writes where exactly one lands, for each side); **F4, the plan's verify**: after the vendor rates the customer, no customer route (feedback, the job, the project, reviews) and no public route (the vendor's page) carries the rating, its tags or comment, and another vendor's route is a 404; Ops read it with `feedback:read` and are refused without it; F5: the event, once, with no comment; F6: the vendor that rated the customer low ranks last in the next proposal with its fact, and not for another customer. `packages/analytics`: the mapping and the platform score per side. Unit tests for the tag rules and the forms' parsing in Pro and web, and the Ops summary's wording.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Can a rating be changed or withdrawn? | **No**: one rating per side per job, written once (the plan's verify). Ops can read it but not edit it |
| Q2 | A job whose hold was refunded after an issue (no release) | **No feedback**: it opens only at a release; the issue itself is with Support |
| Q3 | Who rates for the vendor | **The owner** (`org:projects:manage`), as for completing work; team roles (R2-30) may widen it |
| Q4 | A window for rating (e.g. 30 days after release) | **None**: the prompt stays until answered |
| Q5 | The low-rating threshold for matching | **2 stars or fewer**, from the same vendor only; it orders, never excludes (F6) |
| Q6 | Does the customer see that they were rated at all? | **No**: nothing in the customer's apps mentions it |
| Q7 | Platform score in R2-69 | **R1-46's KPI set gains it now** (`platformScoreCustomers`, `platformScoreVendors`, `platformRatings`; Athena query and Metabase question); R2-69 lists it with its other KPIs |
| Q8 | A customer's DPDP access request (R2's data-rights task): does it include vendors' ratings of them? | **Not decided here; for legal review.** F4 keeps them out of every customer-facing view; whether an access request must disclose them (an opinion about the person, held by {Brand}) is the data-rights task's call, and its export reads `customer_ratings` by `customer_id` if so |

## 10. Built

**2026-10-19.** core-api `feedback` (tables, routes, audit, the event), migration `0077_two_way_feedback`; matching and quick-job ranking read `lowRatedBy`.
- **Pro:** "How did it go? 30 seconds" first on a released quick job and a handed-over project (`components/feedback-prompt.tsx`): stars, tag pills and a comment about the customer (marked for {Brand} only, never shown to the customer or public), then {Brand}'s stars and comment; each once, then what was sent. Members see it read-only. Star and pill controls are native radios and checkboxes.
- **web:** beside the review on a released job's and a handed-over project's review page, "And how was {Brand}?" (stars and a comment, for our team only), once, then a thank-you with the rating given.
- **Ops:** on the project page, "Feedback on this job" (once completed) and "Customer feedback" (the customer's ratings from every vendor, and whether matching now orders a vendor last for them); the same customer card on a support ticket; `/feedback` (Work → Feedback) with the latest ratings of customers and of {Brand}, with each side's average.
- **KPIs:** `platform_rated` in `packages/analytics`, `kpisOf`, `kpis.sql`, `pnpm kpis:load` and the Metabase question "Platform score per month".
- **Gaps:** no Ops view in the quick-job dispatch queue yet (the ranking applies; the customer's summary is on the ticket and the project); no reminder message when a side has not rated.
