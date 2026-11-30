# Intermediary Rules: grievance timelines and takedown orders — design (FG-02)

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built on `feat/FG-02-intermediary-rules` (migration core-api `0226_takedowns`; Comms code only, no Comms migration); light checks only, waits for the lane's batch gate |
| **Plan task** | FG-02 in `PRODUCT_PLAN.md` Phase FG |
| **Inputs** | Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules 2021 ("IT Rules") r.3(1)(d), r.3(1)(g), r.3(2)(a), r.3(2)(b); Consumer Protection (E-Commerce) Rules 2020 r.4(4), r.4(5); `support.md` (S3, the grievance deadlines); `reviews.md` (R4, R6: Ops' reject with the `unlawful` reason); `pro-app.md` V7 (portfolio photos); `compliance.md` K5, K6 (gallery consent); `offers.md` M2 (Ops' take-down of an offer); `project-home.md` H5 (project threads in Comms); `docs/compliance-checklist.md` §5 and §14.13 |
| **Deployable** | `services/core-api` module `takedowns` and `src/takedowns-wiring.ts` (the adapters to Reviews, Network, Projects, Commerce and Comms); `services/comms` (a project-thread message withheld); `packages/authz` (`takedowns:read`, `takedowns:manage`); `apps/ops` (`/takedowns`); `apps/web` (the help page's "Orders and urgent complaints about content" section) |

**This is an engineering reading of the rules, not legal advice.** Every number a rule sets is a
dated setting marked "CA/lawyer to confirm" (§7, `docs/compliance-checklist.md` §14.13).

---

## 1. Purpose and boundary

The platform hosts what its users write and upload: reviews, vendors' portfolio photos, project
galleries, sellers' listings and the messages in project threads. As an intermediary under
IT Act s.79 it keeps its safe harbour only if it follows the IT Rules' due diligence. Two parts
of that are built here:

1. **Grievance timelines (r.3(2)(a)).** A grievance is acknowledged within 24 hours and resolved
   within 15 days. These are stricter than the E-Commerce Rules' 48 hours and one month (r.4(5)),
   which the support desk shipped with; the platform must meet both, so the stricter pair is now
   the default and the cap of `support.deadlines.grievance.respond_hours` and `…resolve_days`.
2. **Takedown orders.** Ops record and act on:
   - a **court order** or a **government order** (a notice from the appropriate Government or its
     authorised agency) under r.3(1)(d): the content is removed or disabled within **36 hours** of
     receiving it ("actual knowledge");
   - an **individual's complaint** under r.3(2)(b) about content that exposes their private area,
     shows them in full or partial nudity or a sexual act, or impersonates them (morphed images
     included): removed or disabled within **24 hours** of receiving it.

   Each order records its source, reference, when it was received, its deadline (computed from the
   setting for its kind) and the content it names. Ops remove or disable each piece of content
   through the module that owns it, then record the reply to the requester. Every step is audited;
   overdue orders lead the queue, and a sweep flags each breach once.

It does **not**:

- send the reply: Ops record its words and send it from the grievance or nodal officer's mailbox
  (no provider; §10 D6);
- appoint the grievance officer, the nodal contact person or the chief compliance officer (r.4,
  significant social media intermediaries only), or decide whether an order is lawful: that stays
  with the grievance officer and the lawyer;
- serve the preserved copy to anyone (r.3(1)(g)): it is kept in the database for its period and
  produced on a lawful request by an engineer, with the order's id (§9);
- reach content the platform does not host as user content (the catalogue, CMS pages, Ops' own
  writing), or Comms' WhatsApp and SMS inbox: those are taken down by their owners' usual tools.

## 2. Invariants

| # | Invariant |
|---|---|
| T1 | An order's deadline is its received-at plus the hours its kind allows, from the setting in force **at receipt** (`takedowns.deadlines.order_hours` for court and government orders, `…complaint_hours` for complaints); it never moves afterwards, also when content is added to the order later |
| T2 | Content is removed only through the module that owns it, on that module's own path where one exists (a review rejected as `unlawful`, an offer taken down, a portfolio photo removed, a gallery's consent ended, a thread message withheld). The takedown never writes another module's tables |
| T3 | Removing is idempotent: content already gone, or never there, is recorded `not_found`, never an error; a second press records nothing new. Each target is acted on once |
| T4 | What was removed is preserved as evidence with its target (r.3(1)(g)), never served by a route, and erased by the sweep once the order is closed and `takedowns.evidence.retain_days` have passed since the reply; so are the requester's name, contact and the order's details. The compliance record (kind, source, reference, dates, targets and outcomes) stays |
| T5 | An order is `open` while any content waits; `actioned` once none waits; `closed` only with the reply recorded. `complied` needs nothing waiting; `declined` needs nothing removed. Content can be added until it is closed, which reopens an `actioned` order |
| T6 | A breach (still `open` at the deadline) is recorded once, by the sweep, with an audit row; acting late is allowed and shows how late |
| T7 | Ops with `takedowns:read` read the queue, the order and its audit trail; only `takedowns:manage` raises, adds content, removes and replies. Every write is audited in the same transaction, with ids and kinds only (no requester or content in the audit) |

## 3. Data

Migration `0226_takedowns` (core-api):

`takedown_orders` (`tdo_`):

| Column | Meaning |
|---|---|
| `kind` | `court_order`, `government_order`, `individual_complaint` |
| `source` | The court, the agency (and the provision it cites), or "Individual complaint"; ≤ 200 |
| `reference` | The order's or complaint's number or date as written; ≤ 100 |
| `received_at` | When it reached the platform: the clock's start ("actual knowledge") |
| `due_at` | T1 |
| `requester_name`, `requester_contact` | Whom the reply goes to (name; email or postal address); null once purged |
| `details` | What the order says, in Ops' words (optional, ≤ 2000); null once purged |
| `status` | `open`, `actioned`, `closed` |
| `breached_at` | T6 |
| `actioned_at` | When the last waiting content was acted on (cleared if content is added) |
| `outcome`, `reply`, `replied_at`, `replied_by` | The reply (T5) |
| `purged_at` | T4 |
| `created_by`, `created_at`, `updated_at` | |

Checks: the kind, status and outcome lists; `due_at > received_at`; a closed order has its reply;
the requester is there unless purged. Indexes: `(status, due_at)` for the queue and the sweep.

`takedown_targets` (`tdt_`):

| Column | Meaning |
|---|---|
| `order_id` | The order |
| `kind`, `ref` | `review` (`rev_`), `portfolio_photo` (`pfi_`), `gallery` (`prj_`: the project's gallery), `listing` (`cpi_`: a seller's offer), `message` (`cmg_`: a project-thread message) |
| `locator` | How the order names it (a URL, a description); ≤ 500, optional |
| `status` | `pending`, `removed`, `not_found` |
| `acted_at`, `acted_by` | |
| `evidence` | What was removed (T4), JSON; null once purged |
| `created_by`, `created_at` | |

Unique `(order_id, kind, ref)`.

## 4. Routes

All staff-only; none public, none scoped to an organisation (the content's owner is found from the
content, not from the caller).

| Route | Permission | Does |
|---|---|---|
| `GET /admin/takedowns?view=active\|closed` | `takedowns:read` | The queue: active orders overdue first, then open by deadline, then actioned (awaiting the reply); closed newest first |
| `POST /admin/takedowns` | `takedowns:manage` | Records an order with 1–25 pieces of content |
| `GET /admin/takedowns/:id` | `takedowns:read` | The order, its content (with `hasEvidence`, never the evidence) and its audit trail |
| `POST /admin/takedowns/:id/targets` | `takedowns:manage` | Adds 1–25 pieces of content while not closed (T5) |
| `POST /admin/takedowns/:id/targets/:targetId/remove` | `takedowns:manage` | Removes or disables one piece through its module (T2, T3) |
| `POST /admin/takedowns/:id/reply` | `takedowns:manage` | Records the reply, `complied` or `declined`, and closes the order |

Comms (service only, `comms:threads:write`, which core-api already holds):
`POST /internal/project-threads/messages/:messageId/withhold` replaces a project-thread message's
text with a neutral line and returns the original once (a second call answers `withheld: false`).
Only messages in project threads; a phone thread's message is not found.

Errors: `NOT_FOUND`; `TAKEDOWN_CLOSED` (409); `TARGET_ALREADY_ACTED` (409); `TAKEDOWN_PENDING`
(409, `complied` with content waiting); `TAKEDOWN_REMOVED` (409, `declined` after a removal);
`RECEIVED_IN_FUTURE` (422); `TARGET_DUPLICATE` (409); `MESSAGES_UNAVAILABLE` (503, Comms not
reachable).

## 5. How each kind is removed

| Kind | Module's path | Evidence kept |
|---|---|---|
| `review` | Reviews' Ops reject (R4) on the version read, reason `unlawful`, note "Removed under a legal order or complaint." The customer may write it again; it waits for moderation (R5) | rating, text, display name, photo ids, reviewer and organisation, the status before |
| `portfolio_photo` | Network's `removePhoto` for the photo's own organisation (V7); the photo is private media, so links already given expire with their signature | organisation, media id, caption, trade |
| `gallery` | Projects' gallery consent withdrawn for the project (K6): the CMS stops publishing it and `web` stops showing it at once; the CMS entry stays | project, consent id and its notice version |
| `listing` | Commerce's Ops take-down of the offer (M2, `blockedAt`), reason "Removed under a legal order or complaint."; the seller sees the reason; Ops may unblock later on the offers screen | offer, seller, variant, price, the status before |
| `message` | Comms withholds the project-thread message (new route, §4): its text becomes "This message was removed under a legal order or complaint." for every reader | conversation, author kind and id, text, sent-at |

## 6. States and the sweep

| From → to | When | Who |
|---|---|---|
| (new) → `open` | the order is recorded | `takedowns:manage` |
| `open` → `actioned` | the last waiting content is acted on | `takedowns:manage` |
| `actioned` → `open` | content is added | `takedowns:manage` |
| `open`, `actioned` → `closed` | the reply is recorded (T5) | `takedowns:manage` |

The sweep (core-api's jobs, every `JOBS_INTERVAL_MS`) flags each `open` order past its deadline
once (`breached_at`, audit `takedowns.order.breached`, a warning in the log for the alarm), and
purges closed orders past their retention (T4, audit `takedowns.order.purged`). No event is
published: nothing consumes one yet (§10 D7).

## 7. Settings

| Key | Default | Type | Notes |
|---|---|---|---|
| `support.deadlines.grievance.respond_hours` | **24** (was 48) | hours, 1–24 | IT Rules r.3(2)(a)(i); dated, two people, bound to the terms. CA/lawyer to confirm |
| `support.deadlines.grievance.resolve_days` | **15** (was 30) | days, 1–15 | IT Rules r.3(2)(a)(i); likewise |
| `takedowns.deadlines.order_hours` | 36 | hours, 1–36 | r.3(1)(d); statutory, dated, two people, `support:manage` drafts. CA/lawyer to confirm |
| `takedowns.deadlines.complaint_hours` | 24 | hours, 1–24 | r.3(2)(b); likewise |
| `takedowns.evidence.retain_days` | 180 | days, 180–3650 | r.3(1)(g): at least 180 days, longer when a court or agency asks; likewise |

The grievance pair is shown on the help page, the terms, the privacy notice, a ticket's page, the
new-ticket form and the grievance acknowledgement (all from the settings).

## 8. Screens

Ops, `Takedown orders` in the Work section (`takedowns:read`):

- `/takedowns`: Active and Closed tabs; each order's kind, source and reference, received, due (an
  "Overdue" or "Breached" badge), state and content waiting; "Record an order" for
  `takedowns:manage`.
- `/takedowns/new`: kind, source, reference, received at (IST), requester and contact, details,
  and the content as ids one per line, each optionally followed by how the order names it; the
  kind is read from the id's prefix.
- `/takedowns/:id`: the facts and the deadline, the content with a Remove button for each waiting
  piece, adding content, the reply (complied or declined), and the audit trail.

Web: the help page's grievance section says how a court, a government agency or a person sends an
order or an urgent complaint about intimate images or impersonation (to the grievance officer's
email, with what to include) and how soon it is acted on. The takedown settings are not public, so
the page states the rule's hours as the ceiling ("within 36 hours", "within 24 hours"), which the
settings may only shorten (§10 D9).

## 9. Left

- Producing a preserved copy for an investigating agency: an engineer reads `takedown_targets`
  by the order's id (runbook to write with the lawyer).
- A monthly compliance report (r.4(1)(d)) applies to significant social media intermediaries
  only; not built.
- A removal is made by the owning module in its own transaction, then recorded in the takedown's:
  if the second fails, the content is gone and a second press records it `not_found` without its
  copy (the owning module's audit still has the step). Rare; accepted over a cross-module
  transaction (T2).
- Comms knows a message is withheld by its text; a participant who typed exactly that sentence would
  read as withheld already. Negligible; a Comms column would need a Comms migration.
- Notifying the content's author that it was removed (r.3(1)(c)'s user notice): the review's and
  the offer's own reasons reach their authors; a message's and a portfolio photo's do not yet.

## 10. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | **The stricter IT Rules pair (24 h, 15 days) is the grievance default and cap**, the shipped policy versions unchanged | The platform must meet both rule sets, so only the stricter pair satisfies both. Shorter is more favourable to the customer; the terms and the notice read the values from the settings, and a live deployment changes them as dated values with two people. The policy version is the owner's to raise with the lawyer's review (`reviewed: false` already says the wording is under review) |
| D2 | **A new core-api module `takedowns`** with adapters in a wiring file, not a part of Support | A takedown is not a customer's ticket: it has its own clock, its own targets in five modules and its own audit; keeping it apart keeps Support's tables and module boundary as they are |
| D3 | **Five content kinds, each through its module's existing path; a minimal new one only for messages** | Reviews, offers, the portfolio and galleries already had an Ops or owner removal; project-thread messages had none, so Comms withholds one (its text replaced, no schema change, so no Comms migration was needed) |
| D4 | **Ids, not URLs, name the content; the kind comes from the id's prefix** | Ops find the id on the screen the order points at; an id is exact, a URL is not. The order's own words go in `locator` |
| D5 | **Content is not checked when added**; removing reports `not_found` | A check would need a read port per module and per service; `not_found` is visible, audited and can be corrected by adding the right id |
| D6 | **The reply is recorded, not sent** | No provider is added (Phase FG rule); replies to courts and agencies go from the officer's own mailbox, often with the order's reference and a letter; the record proves what was said and when |
| D7 | **No event, a column and an audit row on breach**, with a log warning | Nothing would consume an event yet; the queue shows the breach at once, the audit keeps it, and the log feeds the alarm |
| D8 | **Evidence is kept in core-api with the target and never served** | r.3(1)(g) asks it to be preserved "without vitiating the evidence"; a message's text would otherwise be lost when Comms withholds it. Not serving it keeps intimate material out of Ops' screens |
| D9 | **The help page states the rule's ceilings, not the settings** | The takedown settings are not public; the page promises "within 36 hours" and "within 24 hours", which a deployment may only shorten |
| D10 | **Settings are statutory, dated, two people, drafted with `support:manage`; their values seeded by migration 0226 from 25 February 2021** (the Rules' notification) | They are the law's numbers (statutory: never carried by configuration packages, and with no silent default, configuration.md C6, so a row must exist); Support owns the grievance pair already and works the queue |
| D11 | **Not scoped to cities** | The grievance officer acts for the whole platform; a city-scoped Ops member with `takedowns:manage` acts on any content, audited |
| D12 | **`takedowns:read` for Ops and Support, `takedowns:manage` for Support** (and admins, who hold Support's) | The brief: Support raises and acts; reading needs a permission |
| D13 | **Purge on closure plus `retain_days`, not on each removal** | The reply comes after every removal, so each preserved copy is kept at least its period; one date per order is simpler to reason about and to audit |
