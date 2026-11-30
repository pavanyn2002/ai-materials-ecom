# Support desk — design

| | |
|---|---|
| **Status** | v0.2, 2026-10-16: built against the defaults in §9, with the screens (§10) |
| **Plan task** | R1-43 |
| **Inputs** | PRD §7 (Support: tickets from every channel with the full timeline, macros, SLAs, escalations, disputes that freeze escrow, CSAT; "raise an issue from any step"); R1 plan §4 (`support/` in core-api), §5 (ticket and dispute state machines), R1-47 (grievance officer); compliance note §4 (Consumer Protection (E-Commerce) Rules 2020 r.4(4)–(5): a grievance officer, acknowledgement within 48 hours, redress within one month); `milestones.md` M3/Q1, `quick-jobs.md` Q4 (issues freeze the hold); `templates.md` (`macro`); `messaging.md` (inbox, routing); `crm.md` (SLA sweep pattern) |
| **Deployable** | `services/core-api` module `support`; messages through `services/comms`; screens in `web` and `ops` |

---

## 1. Purpose and boundary

A **ticket** is one customer matter: a question, a complaint, a dispute about work or money, or a formal **grievance**. It comes from the customer's account on the web, or Support logs it from a call, a WhatsApp or SMS conversation, or an email. It links to the customer and to what it is about (a project and milestone, a quick job, a materials order, a payment hold), keeps a timeline of replies, internal notes and changes, runs against SLA deadlines that escalate when missed, and ends resolved with a CSAT rating from the customer.

It does **not**:
- decide disputes about money: a ticket raises the issue on a milestone or quick job through Projects (which disputes the hold at Payments first, so the auto-release stops); Ops resolve it (release or refund) and Finance refund with a second approver, as today;
- store conversations: Comms keeps WhatsApp and SMS threads; a ticket links a conversation and Ops show both;
- change how inbound messages reach the CRM (every inbound message still opens or joins a lead; §9 Q3);
- publish the grievance officer's legal page (R1-47); the support page shows the officer and timelines from brand configuration.

| # | Invariant |
|---|---|
| S1 | A customer sees and acts on only their own tickets, and only customer-visible entries; internal notes never reach them |
| S2 | A ticket a customer opens links only their own project, job or order. R1-52: so does one staff log or link, to the ticket's customer's; an unknown caller's ticket links none |
| S3 | Every ticket has a response deadline and a resolution deadline from its kind (§3); a grievance is acknowledged on creation and must be resolved within 15 days (IT Rules 2021 r.3(2)(a), FG-02; was 30 under the E-Commerce Rules) |
| S4 | A missed deadline is recorded once, escalates the ticket one level and alerts Support (sweep with `skip locked`) |
| S5 | A dispute raised from a ticket goes through Projects' issue flow, which disputes the hold before recording the issue, so the auto-release stops; the ticket records the outcome Ops decide. R1-52: only from a ticket not closed (`TICKET_CLOSED`), and only on the ticket's customer's own milestone or job, checked afresh (`LINK_NOT_FOUND`) |
| S6 | Resolving needs a resolution in words, sent to the customer; CSAT is given once, by the ticket's customer, after resolution |
| S7 | Every change is audited in the same transaction; events carry ids only |

## 2. Data model (`core_api` schema)

**`support_tickets`** (`tkt_…`)

| Column | Notes |
|---|---|
| `kind` | `question`, `complaint`, `dispute`, `grievance` |
| `channel` | `web`, `phone`, `whatsapp`, `sms`, `email`, `staff` |
| `customer_id` | `usr_…`; null for an unknown caller logged by Support (no messages can be sent) |
| `subject` | Short summary, 3–200 characters |
| `project_id`, `milestone_id`, `quick_job_id`, `order_id`, `hold_id`, `conversation_id` | Links, each nullable |
| `status` | §3 |
| `team`, `assignee_id`, `level` | `support`, `ops` or `finance`; the staff user; escalation level from 0 |
| `respond_by`, `resolve_by` | Deadlines from creation (§3) |
| `first_response_at`, `respond_breached_at`, `resolve_breached_at` | |
| `resolution`, `resolved_at`, `closed_at` | |
| `csat_score` (1–5), `csat_comment`, `csat_at` | |
| `version`, `created_by`, `created_at`, `updated_at` | |

**`support_ticket_entries`** (`ste_…`): `ticket_id`, `kind` (`created`, `reply`, `customer_message`, `note`, `status`, `assigned`, `escalated`, `linked`, `dispute`, `resolved`, `reopened`, `csat`, `sla_breach`), `visibility` (`customer` or `internal`), `body` (≤ 4,000; personal data possible, never logged), `actor_type`, `actor_id`, `created_at`. Append-only.

Indexes: tickets (`status`, `resolve_by`), (`customer_id`, `created_at`), (`assignee_id`, `status`); entries (`ticket_id`, `created_at`).

## 3. State machine and deadlines

| From → to | Trigger | Who |
|---|---|---|
| — → `open` | created (customer on the web, or Support from any channel) | customer, staff |
| `open` → `waiting` | waiting for the customer | staff |
| `waiting` → `open` | the customer writes | customer, staff |
| `open` / `waiting` → `resolved` | resolved with a resolution in words, sent to the customer | staff |
| `resolved` → `open` | reopened within 7 days (the customer writes, or staff) | customer, staff |
| `resolved` → `closed` | 7 days after resolution, or once rated | system, customer |

| Kind | Respond by | Resolve by |
|---|---|---|
| `question` | 24 hours | 3 days |
| `complaint` | 24 hours | 7 days |
| `dispute` | 24 hours | 7 days |
| `grievance` | 24 hours (acknowledged automatically on creation) | 15 days |

The first staff reply visible to the customer is the response (for a grievance, the automatic acknowledgement). Deadlines run in calendar time; reopening gives a new resolution deadline from the kind.

## 4. API

Customers (signed in):

| Route | Does |
|---|---|
| `POST /v1/support/tickets` | Open a ticket: kind, subject, message, optional links to their own project (and milestone), quick job or order (S2). 30 an hour per person; messages on a ticket, 120 (R1-52) |
| `GET /v1/support/tickets`, `GET /v1/support/tickets/:id` | Their tickets; one with its customer-visible entries and deadlines (S1) |
| `POST /v1/support/tickets/:id/messages` | Write on their ticket (reopens a waiting or recently resolved one) |
| `POST /v1/support/tickets/:id/csat` | Rate a resolved ticket once, 1–5 with a comment (S6) |

Staff (`support:read`, `support:manage`):

| Route | Does |
|---|---|
| `GET /admin/support/tickets?status=&kind=&team=&assigneeId=&customerId=&breached=` | The queue, deadlines first |
| `POST /admin/support/tickets` | Log a ticket from a call, conversation or email, for a customer or an unknown caller |
| `GET /admin/support/tickets/:id` | The ticket and every entry |
| `POST /admin/support/tickets/:id/entries` | A reply to the customer or an internal note |
| `POST /admin/support/tickets/:id/assign` | Team and assignee |
| `POST /admin/support/tickets/:id/escalate` | Up one level, to a team, with a note |
| `PUT /admin/support/tickets/:id/links` | Link a project, milestone, quick job, order, hold or conversation |
| `POST /admin/support/tickets/:id/status` | `waiting`, `open`, `resolved` (with the resolution) or `closed` |
| `POST /admin/support/tickets/:id/dispute` | Raise the issue on the linked milestone or quick job (S5); `projects:manage` decides it on the project or dispatch board |

Macros (`templates.md`): Ops render a `macro` into the reply box with the ticket's variables and offer its actions (`escalate`, `close`; `refund` and `reschedule` link to the screens that do them, which keep their own checks).

New permissions `support:read` (Support, Ops, Admin) and `support:manage` (Support, Ops, Admin).

## 5. Events

Published (ids only): `support.ticket.opened.v1` {ticketId, customerId, kind}, `support.ticket.replied.v1` {ticketId, customerId}, `support.ticket.resolved.v1` {ticketId, customerId}, `support.ticket.sla_breached.v1` {ticketId, kind, deadline, dueAt, level}. Comms sends the customer the acknowledgement (a grievance names the officer and the 30 days), each reply and the resolution with a link to rate, and alerts `list:support` on a breach.

## 6. Calls to other modules

Through ports in `app.ts`: Projects (a project and milestone or quick job is the customer's; raise the issue as staff), Commerce (an order is the customer's). The customer's name for messages comes from Identity through Comms as today.

## 7. Failure modes

- Two staff resolving at once: the row lock and the state machine let one through; the other gets `INVALID_TRANSITION`.
- The sweep running twice: `skip locked` and the breach columns record each breach once (S4).
- Raising a dispute after the auto-release: Projects answers `MILESTONE_RELEASED`; the ticket says so and stays with Support for a goodwill decision (Finance).
- Comms down: events wait in the outbox; nothing is lost.

## 8. Tests

Integration tests: S1 and S2 (other customers' tickets and links), the state machine, deadlines per kind, the sweep (once, escalation, event), replies and notes visibility, the dispute from a ticket freezing the milestone's auto-release and Ops releasing or refunding it (the plan's verify, with the existing milestone tests), a grievance acknowledged on creation and resolved before its deadline, CSAT once, permissions and audit. Comms unit tests for the new routes. Web and Ops Playwright specs with axe.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | The grievance officer's name and contact | Brand configuration placeholders; the owner fills them before launch (R1-47) |
| Q2 | Business-hours SLAs instead of calendar time | Calendar time (the legal timelines are in days) |
| Q3 | Should an existing customer's inbound WhatsApp open a ticket instead of a lead? | No: it still reaches the CRM; Support logs a ticket from the conversation |
| Q4 | Partial settlements of a dispute | Not yet: release or refund in full, as today. **R2-06:** a split of a milestone or quick job, two staff members (`dispute-settlement.md`) |
| Q5 | Inbound email | Not yet: Support logs emails as tickets by hand |

## 10. Built

**2026-10-16.** core-api `support` with §4's routes and the sweep in the jobs loop; Comms routes the four events (`SUPPORT_ALERT_EMAILS` for `list:support`); the grievance officer in brand configuration. Tests: `services/core-api/test/support.test.ts` (S1–S7 and both halves of the plan's verify), Comms routing in `units.test.ts`.
- **web:** `/account/support` (requests and their deadlines), `/account/support/new` (kind, subject, message, a link to the customer's own project and milestone, quick job or order; the grievance officer and timelines for a grievance), `/account/support/:id` (customer-visible timeline, reply that reopens within 7 days, one rating), a public `/support` page (contacts, the grievance officer, the published timelines) in the footer and sitemap, and "Get help with this" on projects, jobs and orders. Playwright: `apps/web/e2e/support.spec.ts`.
- **Ops:** `/support` (due soon, breached, grievances, disputes, waiting, resolved, mine), `/support/:id` (every entry with internal notes marked; reply or note, assign, escalate, link, status with a required resolution, raise a dispute; macros fill the reply and turn escalate and close into prefilled forms) and `/support/new` (log from a call, conversation or email). Playwright: `apps/ops/e2e/support.spec.ts`.

**Gaps found:** the staff queue takes one status per read and lists 200 without paging (the customer's, 100); tickets carry the customer's id, not their name, so a macro's `customerName` is blank; opening a ticket takes no idempotency key (a double submit opens two); the macro schema's `support_l2` team is not a desk team (escalated to `support`, one level up); the dispatch board cannot be linked to one quick job.
