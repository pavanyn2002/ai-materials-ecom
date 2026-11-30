# AI assists in Ops, and the lead inbox — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18: built (R2-61) |
| **Plan task** | R2-61 (and the R1-40 lead inbox screens R1-41 left out) |
| **Inputs** | PRD §9 (support desk, lead inbox), §10 (AI assists: ticket summaries, lead summaries; always editable, labelled); R2 plan §5.1; `ai-gateway.md` (G1–G6); `support.md` (tickets, entries, S1, S7); `crm.md` (leads, activities, L2, §5 API, §11); `ops-operations.md` Q4 (the CRM inbox screens were not in R1-41) |
| **Deployable** | `services/core-api` modules `support` and `crm` (prompts and routes through the `ai` module's gateway); screens in `apps/ops` |

---

## 1. Purpose and boundary

Three assists for staff, each a draft a person reads or edits:
- **Ticket summary**: what a ticket is about, what the customer wants, what is still open, and a next step, from its subject, links and timeline (internal notes included: only staff see it).
- **Suggested reply**: a customer-facing reply to a ticket, put into the reply box for the staff member to edit and send through the normal reply. The entry that is sent records that it began as an AI draft.
- **Lead summary**: what a lead is after, what it needs, and a next step, from its source, service, city, qualification and timeline.

And the screens R1 left out (`crm.md` §10, `ops-operations.md` Q4): the lead inbox, a lead's page (timeline, pipeline moves, assignment, calls and notes, qualification, follow-up, bookings), the pipeline by stage, and presales agents and snippets.

It does **not**:
- store summaries: a summary is read on the page and gone; asking again makes a new call (and counts against the quota);
- send anything: a suggested reply reaches the customer only when a person sends it (G6 and §5.1);
- decide: no assist changes a ticket's or lead's status, assignment or money.

| # | Invariant |
|---|---|
| A1 | Only staff who may read a ticket (`support:read`) or lead (`crm:read`) can ask for its summary; a suggested reply needs `support:manage`, as replying does |
| A2 | A suggested reply is sent only through `POST /admin/support/tickets/:id/entries` by a person; an entry made from a draft carries `ai_call_id`, which must name a successful `ticket_reply` call by that same staff member about that same ticket in the last 24 hours, used once (a unique index), else the entry is refused (`AI_CALL_UNKNOWN`) |
| A3 | Prompts carry no contact details, identity numbers or platform ids (G2); a lead's name is withheld as `[name]`; a lead's brief reaches the model only for viewers who may read it (`crm:manage`, L2) |
| A4 | Staff share one quota key (`staff`), per purpose per IST day |
| A5 | The CRM screens show a lead's number masked unless the viewer has `crm:manage` (L2), as the API already does |

## 2. Data model

`support_ticket_entries` gains `ai_call_id` (text, null, unique when set): the `aic_…` call a reply began as. `ai_calls` gains `subject_ref`, what the draft was about (the ticket or lead id), so A2 can check a draft is used where it was made. Migration 0058.

**The inbox's API (R1 gap).** `GET /admin/crm/leads` pages fifty at a time with `cursor` and answers `nextCursor`; unanswered leads come first by deadline, then the rest by latest change. A lead carries `lastActivityAt` and `contactConsentAt`.

## 3. State machines

Unchanged. A summary or draft is not an aggregate.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /admin/support/tickets/{id}/ai/summary` | `support:read` | `{ draft: { summary, customerWants, openQuestions[], nextStep }, meta }` or `{ draft: null, reason }` (200 either way) |
| `POST /admin/support/tickets/{id}/ai/reply` | `support:manage` | `{ draft: { reply }, meta }` or `{ draft: null, reason }`; refused for a ticket without a customer (`NO_CUSTOMER`, nobody to reply to) or closed (`TICKET_CLOSED`) |
| `POST /admin/support/tickets/{id}/entries` | `support:manage` | Gains optional `aiCallId` for a reply (A2); audited with `aiAssisted: true` |
| `POST /admin/crm/leads/{id}/ai/summary` | `crm:read` | `{ draft: { summary, needs[], nextStep }, meta }` or `{ draft: null, reason }` |

`reason` is the gateway's (`disabled`, `quota`, `refused`, `invalid_output`, `failed`); the screen says it in words and keeps working.

## 5. Events

None.

## 6. Calls to other modules and providers

The `ai` module's gateway, passed to Support and the CRM as a port (`AiDrafts`), with three prompts registered in `app.ts`:

| Purpose | Effort | Default quota (per day, all staff) | Input | Output |
|---|---|---|---|---|
| `ticket_summary` | low | 2,000 | kind, channel, status, subject, which links it has, the timeline (kind, who, words, when) | summary ≤ 600, customerWants ≤ 300, openQuestions ≤ 5 × 200, nextStep ≤ 300 |
| `ticket_reply` | medium | 2,000 | as above, customer-visible entries and notes | reply ≤ 2,000, in plain words, no promises of money or dates the timeline does not hold |
| `lead_summary` | low | 2,000 | source, channels, service, city, status, qualification, the timeline | summary ≤ 600, needs ≤ 5 × 200, nextStep ≤ 300 |

The timeline sent is the newest 40 entries or activities, oldest first, each cut to 1,000 characters.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| AI off, over quota, refused or failed | The panel says so ("No draft: the assist is switched off in Ops", …); replying and every other action work as before |
| A forged or reused `aiCallId` | Refused (A2): it must be an `ok` `ticket_reply` call by the same staff member, made in the last 24 hours |
| The ticket changed after the draft | The draft is text the person edits; nothing is checked against the timeline |

## 8. Tests

core-api: each route's permissions; a summary through the mock with the request free of contact details and the lead's name; refusals answered as `draft: null` with their reason; a reply entry with a valid `aiCallId` audited as AI-assisted, with someone else's or an unknown call refused. Ops Playwright: the inbox lists a lead, its page moves it along and logs a call; a ticket's summary appears labelled; a suggested reply fills the box, is edited and sent; an admin switches an assist off and the panel says so.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Should summaries be kept on the ticket? | No: a summary goes stale with the next entry; asking again is cheap at `low` effort |
| Q2 | Should suggested replies use the ticket's macros? | Not in R2-61: macros stay the agent's own tool next to the draft |
