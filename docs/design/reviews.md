# Reviews — design

| | |
|---|---|
| **Status** | v0.2, 2026-10-16: built against the defaults in §9, with its screens (§10) |
| **Plan task** | R1-15 |
| **Inputs** | PRD §3 ("Can I trust this vendor?": verified reviews with photos, no invented scores), §11 (no fake reviews); R1 plan §5 compliance row "Advertising" (reviews genuine: CCPA, ASCI); BIS IS 19000:2022 (online consumer reviews: verified reviewers, negative reviews published, published moderation criteria); `quick-jobs.md`, `milestones.md` (handover completes a project), `materials-orders.md` (delivery), `pro-app.md` V7 (the public page), `media.md` I5 (variants without EXIF) |
| **Deployable** | `services/core-api` module `reviews`; screens in `web` (form, the pro page) and `ops` (moderation queue) |

---

## 1. Purpose and boundary

A customer reviews work they paid for through {Brand}: a quick job the vendor completed, a project handed over, or a materials order delivered. A review is a star rating with optional text and photos. Ops moderate each one before it shows. A vendor's public page shows its published reviews and stats computed from them.

It does **not**:
- decide whether work is finished: it reads the job's, project's or order's own record (Projects, Commerce);
- store files (Documents & Media) or send messages (Comms; the quick-job review message is R1-25's);
- rank vendors (matching may read the stats later; R1-41/R2);
- show sellers' reviews publicly: there is no seller page in Wave 1 (Storefront R1-16, Seller Hub R1-30 read `summary` then).

| # | Invariant |
|---|---|
| R1 | A review exists only for a finished subject, written by that subject's own customer: a quick job with `completed_at`, a project in `completed`, a materials order with `delivered_at`. Anything else is refused (`REVIEW_NOT_ELIGIBLE`, or 404 for someone else's) |
| R2 | One review per subject (unique `subject_kind`, `subject_id`); writing again replaces it |
| R3 | Only `published` reviews are shown or counted; stats are computed from them on every read, never stored or typed. The vendor scorecard's review average counts the same, over its window (`vendor-scorecards.md`, TP-16) |
| R4 | Ops publish exactly the version they read: a decision names the `version`, and a review edited since is a 409 |
| R5 | Any change by the customer sends the review back to `pending` (so a published review never shows unmoderated text) |
| R6 | A rejection names a reason from the published list (§3); a low rating is not one |
| R7 | Photos are the reviewer's own uploads; the public sees only the EXIF-free variants, through short-lived links |

## 2. Data model (`core_api` schema)

**`customer_reviews`** (`rev_…`)

| Column | Notes |
|---|---|
| `subject_kind` | `quick_job`, `project` or `materials_order` |
| `subject_id` | `qjb_…`, `prj_…` or `mto_…`; unique with the kind (R2) |
| `reviewer_id` | `usr_…`, the subject's customer |
| `org_id` | The vendor (jobs, projects) or seller (orders) reviewed, from the subject |
| `rating` | 1–5 (check constraint) |
| `body` | Optional, at most 2,000 characters. Personal data possible (moderation removes it by rejecting) |
| `display_name` | How the reviewer is shown, 2–40 characters, chosen by them (the form suggests their first name and initial) |
| `photo_ids` | At most 6 `site_photo` media of the reviewer |
| `status` | `pending`, `published`, `rejected` |
| `reject_reason`, `reject_note` | Set when rejected |
| `decided_by`, `decided_at`, `published_at` | The last decision |
| `version`, `created_at`, `updated_at` | |

Indexes: (`status`, `updated_at`) for the queue; (`org_id`, `status`, `published_at`) for the page and stats.

Photos reuse the `site_photo` purpose: it is user-owned and processed into variants, and attaching it to a review is the customer's choice. No new purpose, upload route or retention rule.

## 3. State machine

| From → to | Trigger | Who |
|---|---|---|
| — → `pending` | `PUT` on a finished subject (R1) | the customer |
| any → `pending` | `PUT` again: content replaced, `version` + 1, the last decision cleared (R5) | the customer |
| `pending` → `published` | publish, naming the version (R4) | Ops (`reviews:moderate`) |
| `pending` → `rejected` | reject with a reason and an optional note, naming the version | Ops |
| any → (deleted) | `DELETE`: the customer withdraws it; the row goes (the audit row records that it existed, without its text) | the customer |

Reject reasons (the published moderation criteria): `personal_data` (phone numbers, addresses, names of others, faces), `abusive`, `not_about_the_work`, `advertising`, `unlawful`. The customer sees the reason on the review form and may edit and resubmit.

## 4. API

| Route | Auth | Does |
|---|---|---|
| `GET /v1/reviews/:subjectKind/:subjectId` | the subject's customer | `{ eligible, review }`: whether it is finished (R1) and their review, if any, with status and reason. 404 for anyone else's subject |
| `PUT /v1/reviews/:subjectKind/:subjectId` | likewise | Write or replace: `{ rating, body?, displayName, photoIds }`. `REVIEW_NOT_ELIGIBLE` 409, `PHOTO_NOT_YOURS` 422 |
| `DELETE /v1/reviews/:subjectKind/:subjectId` | likewise | Withdraw; 204, 404 when there is none |
| `GET /admin/reviews?status=` | `reviews:read` | The queue, newest first (at most 100), with the reviewed organisation's name and photo links |
| `POST /admin/reviews/:id/publish` | `reviews:moderate` | `{ version }`; `REVIEW_CHANGED` 409 when edited since, `INVALID_TRANSITION` when not pending |
| `POST /admin/reviews/:id/reject` | `reviews:moderate` | `{ version, reason, note? }`; likewise |
| `GET /v1/public/pros/:slug` (Network) | public | Gains `reviews`: `{ count, average, stars: [5 counts, one star first], latest }`, the 20 latest published with rating, text, display name, kind (job or project), date and photo variant links |

New permissions `reviews:read` (Ops, Support, Admin) and `reviews:moderate` (Ops, Admin).

## 5. Events

None of Reviews' own (Projects' completion and review reminder ask for a project's review, TP-09; `reviewed(kind, ids)` tells the reminder who wrote one, in any status). Audit rows record every write and decision (`review.submitted`, `review.published`, `review.rejected`, `review.withdrawn`). Telling the customer about a decision waits for Comms (§9 Q3).

## 6. Calls to other modules

Through ports wired in `app.ts`:
- `subject(kind, id)`: the customer, the organisation and whether it is finished, read from `quick_jobs`, `projects` and `materials_orders`;
- `ownPhotos(userId, ids)` and `photoLinks(userId, ids)`: Media's `sitePhotosOf` and the variant links (as the portfolio's);
- `orgNames(ids)`: Network's names, for Ops.

Network's public profile reads `summary(orgId)` and `latest(orgId)` through its own port.

## 7. Failure modes

- Two `PUT`s at once: one `INSERT … ON CONFLICT DO UPDATE`, so the last wins and the version counts both.
- An edit while Ops decide: the decision's version no longer matches (R4), 409; the queue reloads.
- A subject refunded after it finished: the review stands (the work happened; IS 19000 asks that unhappy reviews are kept).
- Media down: the page shows reviews without photos (the links are best effort), not an error.

## 8. Tests

Integration tests through the generated client: R1 for each kind (finished, unfinished, someone else's), R2 replace, R4 stale version, R5 republish, R3 stats and the public page counting published only, photos not the reviewer's, withdraw, permissions. Playwright: a customer reviews a released quick job; Ops publish it; it shows on the pro page.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | A window for reviewing (e.g. 90 days after finishing)? | None (no window is built, so none applies; a window would be a new setting and a check on the subject's finish date, owner to decide) |
| Q2 | Vendor replies on its reviews (IS 19000 allows a trader's response) | Not in Wave 1. **Built (TF-10, §11) behind `reviews.replies.enabled`, off as shipped**; the default configuration turns it on (owner, 2026-10-31) |
| Q3 | Messages on publish or rejection, and a review prompt for handovers and deliveries like the quick job's | Projects (TP-09): the completion's message asks for a review, and one reminder follows `projects.reviews.reminder_days` (7) later unless the customer wrote one (projects.md §5; the owner's safe default: one reminder). Orders and decisions: not yet; the customer sees the status on the form |
| Q4 | Moderation of photos one by one | Whole review: reject with `personal_data`, the customer removes the photo and resubmits |

## 10. Built

**2026-10-16.** core-api `reviews` with the routes in §4 and Network's page stats; tests in `services/core-api/test/reviews.test.ts`.
- **web:** one review form for `/account/jobs/:id/review` (the link in R1-25's message), `/account/projects/:id/review` (linked from a completed project) and `/account/materials-orders/:id/review` (linked once delivered): stars as a keyboard radio group, text, display name (suggested as first name and initial), up to 6 photos uploaded server-side as `site_photo` like claims, the status and a rejection's reason, edit and withdraw, and the moderation criteria. `/pros/:slug` shows the average, count, star rows and latest reviews, and `aggregateRating` in JSON-LD only with reviews. Playwright: `apps/web/e2e/reviews.spec.ts`.
- **Ops:** `/queues/reviews` (Pending, Published, Rejected) with the review, its photos and subject in the preview; Publish, Reject and Take down with a reason, on the version shown. Ops' CSP now allows `https:` images (Media's links), as web and Pro do. Playwright: `apps/ops/e2e/reviews.spec.ts`.
- **Gaps:** no `GET /admin/reviews/:id` (actions live in the queue's preview) and lists stop at 100 without paging; Ops has no quick-job or whole-project page to link a review to; the pro page reads each review's photo links in its own query (up to 20); the pro page is cached 10 minutes while photo links last 5 (as the portfolio's already do).

## 11. Vendors' replies (TF-10)

Built for the owner's decision of 2026-10-31 (replies on in the default configuration), off as shipped.

- **Switch**: `reviews.replies.enabled` (commercial, immediate, two people, default off). Off refuses a reply (`REVIEW_REPLIES_OFF`, 409) and hides every published one; nothing is deleted, so turning it on again shows them as they were. Lawyer to confirm (`docs/compliance-checklist.md`).
- **Data**: `review_replies` (migration 0157), one row per review (primary key `review_id`, deleted with its review): `org_id`, `body` (2–1,000 characters), `status` (`pending`, `published`, `rejected`), `reject_reason`, `reject_note`, `written_by`, `decided_by/at`, `published_at`, `version`, `created_at`, `updated_at`. The reply is the business's own words and, like a review, never logged; audit rows record the version and decisions only (`review.reply_submitted`, `review.reply_published`, `review.reply_rejected`, `review.reply_withdrawn`).
- **Rules**: only the reviewed business (`org:network:manage`) replies, only to a published review (`REVIEW_NOT_PUBLISHED`); one reply per review, rewriting it sends it back to `pending` with the version counted (R5); Ops publish or reject the version they read (`REPLY_CHANGED`, R4) on the review's published reasons (R6); a published reply can be taken down. A reply shows only under a published review, so a customer's edit hides both until the review is published again.
- **Routes**: `GET /v1/orgs/:orgId/reviews` (`org:network:read`: the business's published reviews, newest first, each with its reply in any status, and `repliesEnabled`); `PUT` and `DELETE /v1/orgs/:orgId/reviews/:id/reply` (`org:network:manage`); `GET /admin/reviews/replies?status=` (`reviews:read`); `POST /admin/reviews/:id/reply/publish|reject` (`reviews:moderate`). The public page's `latest` gains `reply: {body, publishedAt} | null`.
- **Data rights**: erasing a customer deletes the replies to their reviews (they answer, and may quote or name, them); the review rows are detached as before, and a review so detached (its name "Erased customer") takes no reply again (`REVIEW_ERASED`, 409). The customer's export holds the replies to their reviews (text, status, dates; never who wrote or moderated them).
- **Screens**: Pro `/profile/reviews` (linked from the profile) lists the reviews with the reply form while replies are on; Ops' `/queues/reviews` lists replies waiting for a decision with publish and reject; web's `/pros/:slug` shows a published reply under its review.
