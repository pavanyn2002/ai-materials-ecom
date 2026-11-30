# CRM and lead inbox — design

| | |
|---|---|
| **Status** | v0.3, 2026-10-14: slices A, B and C built; v0.4, 2026-10-30: a lead's projects (§12, TP-14) |
| **Plan task** | R1-40 |
| **Inputs** | PRD §2 (first response under 15 minutes in business hours), §3 (sales and presales pains), §9 (lead inbox, presales), §11 (lever 4), §14.2; R1 plan D16, T7, §5.8; `docs/design/messaging.md` (inbox, events); `docs/design/content.md` (attribution); `docs/design/scheduling.md`; compliance note §5.7 (DPDP) |
| **Deployable** | `services/core-api` module `crm`; a small internal API and one event in `services/comms` |

---

## 1. Purpose and boundary

The CRM is the **one inbox for demand**. Every way a homeowner reaches {Brand} (a web or SEO form, a WhatsApp or SMS message, a call, an ad platform's lead form, a referral or a walk-in) becomes a **lead**, and contacts from the same phone number join the same open lead. Each lead is assigned to a presales agent with a **first-response deadline**, moves through a pipeline, and carries its campaign attribution.

It does **not**:
- hold message threads: WhatsApp and SMS live in the Comms inbox, which the lead links to;
- send messages: agents reply in the Comms inbox, and alarms go out as Comms notifications;
- schedule: consultations and inspections are booked through Scheduling (§11);
- build quotes or contracts (Projects, R1-21).

| # | Invariant |
|---|---|
| L1 | **One open lead per phone number.** A contact from a number with an open lead joins it; otherwise it opens a new lead. The database enforces it (a unique index on the number's hash over open leads), so two channels arriving at once still make one lead |
| L2 | A phone number is kept sealed (AES-256-GCM) with an HMAC for lookups; names, emails and messages are personal data, never logged, and masked in the audit log |
| L3 | Every new lead gets an agent (when one is active) and a first-response deadline: 15 minutes within business hours (09:00–21:00 IST), else 15 minutes after the next opening |
| L4 | The first response is the first agent action that reaches the customer: a reply in the Comms inbox, a logged call, or moving the lead out of `new`. A deadline passed without one is a **breach**: recorded once, published as an event and a metric (the alarm), and sent to the presales list |
| L5 | The pipeline moves only along its state machine; closing (`won`, `lost`, `junk`) needs a reason for lost and junk |
| L6 | The public form endpoint takes leads only with the visitor's consent to be contacted, drops bot submissions (honeypot), and is rate-limited |
| L8 | **Projects move a lead only forward** (§12): a project event takes its lead to a later stage, skipping those between; never back, never out of `won`, `lost` or `junk`; the qualified stages still need a qualification (L7); applied once per event. A cancelled project closes its lead as `lost` only when no other live project is on it |

## 2. Data model (`core_api` schema)

**`crm_leads`** (`led_…`)

| Column | Notes |
|---|---|
| `status` | §3 |
| `phone_hash`, `phone_enc` | L1, L2. Unique on `phone_hash` where `status` is open |
| `name`, `email_enc` | Optional; personal data |
| `source` | The first channel: `web_form`, `whatsapp`, `sms`, `call`, `ad_form`, `referral`, `walk_in` |
| `channels` | Every channel this lead came through |
| `service_code`, `city`, `pincode` | What and where, when known |
| `attribution` | `@platform/attribution`'s first and last touch, from the form. A contact that joins the lead moves the last touch; the first stays |
| `contact_consent_at`, `contact_notice_version` | The lead's first consent on the web form (compliance.md K5). A later form keeps that time; every consent, first or later, is an audit row `crm.lead.contact_consented` with its time and notice (R1-52) |
| `assigned_to` | A presales agent (staff user) |
| `first_response_due_at`, `first_responded_at`, `sla_breached_at` | L3, L4 |
| `next_follow_up_at` | Slice C |
| `lost_reason` | L5. An agent's words: the audit row of the status change keeps only its length (R1-52) |
| `qualification` | Slice C: budget band, timeline, property type, scope |
| `version`, `created_at`, `updated_at` | |

**`crm_activities`** (`act_…`): the lead's timeline. `kind` (`form`, `inbound_message`, `reply`, `call`, `note`, `status`, `assignment`, `follow_up`, `sla_breach`; `qualification` and `booking` in slice C; `project` since TP-14, §12), `summary` (may hold personal data), `ref` (a conversation or message id, unique per lead so an event replayed adds nothing), `actor` (`customer`, `system` or a staff id), `at`.

**`crm_agents`**: presales agents, `user_id` PK, `name`, `active`, `cities` (empty means every city).

## 3. Pipeline

| From → to | Who |
|---|---|
| `new` → `contacted` | An agent; the first response (L4) |
| `contacted` → `qualified` → `consult_booked` → `inspection_booked` → `quoted` → `won` | An agent; later steps also by Scheduling and Projects |
| Any open state → `lost` (reason) · `junk` (reason) | An agent |
| `lost` · `junk` → `new` | An agent reopens; refused if the number has another open lead (L1) |
| Any open state → a later one, `won` or `lost` | Projects' events (L8, §12), as `system`: not an agent's first response (L4) |

Open states are `new` through `quoted`. Every move writes an activity and an audit row.

## 4. Ingestion

| Channel | Path |
|---|---|
| Web and SEO forms | `POST /v1/leads` (public, rate-limited, L6), called by `web`'s forms (R1-17) with the attribution cookie's value |
| WhatsApp, SMS | Comms publishes `comms.conversation.message_received.v1`; the CRM asks Comms for the thread's number (`GET /internal/conversations/:id`, service-only `comms:conversations:read`) and adds the message to the lead |
| Agent replies | Comms publishes `comms.conversation.replied.v1`; the lead linked to that conversation counts it as the first response |
| Calls, referrals, walk-ins | Agents create or update leads in Ops (`POST /admin/crm/leads`, `…/activities`). A call-tracking provider's webhook comes with voice procurement (slice C) |
| Ad lead forms (Meta, Google) | Slice C, behind a provider interface with a mock |

## 5. API

| Route | Auth | Purpose |
|---|---|---|
| `POST /v1/leads` | public, 10 a minute per address | A form submission (L6); answers 202 and never says whether the number was known |
| `GET /admin/crm/leads?status=&assignedTo=&overdue=&cursor=` | `crm:read` | The inbox: unanswered leads by deadline, then the rest by latest activity |
| `GET /admin/crm/leads/:id` | `crm:read` | The lead and its timeline; the number in full for `crm:manage`, masked otherwise |
| `POST /admin/crm/leads` | `crm:manage` | A call, referral or walk-in |
| `POST /admin/crm/leads/:id/status` · `/assign` · `/activities` | `crm:manage` | Pipeline moves, reassignment, calls and notes |
| `GET /admin/crm/pipeline` | `crm:read` | Open leads per stage |
| `GET`/`PUT /admin/crm/agents` | `crm:read` / `crm:admin` | Presales agents and their cities |

New permissions: `crm:read` (support, ops, admin), `crm:manage` (ops, admin), `crm:admin` (admin), and `comms:conversations:read` for core-api's service client.

## 6. Events

Published (ids only): `crm.lead.created.v1` `{ leadId, source }`, `crm.lead.sla_breached.v1` `{ leadId, assignedTo, dueAt }`. Comms routes the breach to the presales list (`PRESALES_ALERT_EMAILS`), and a `LeadSlaBreached` metric line feeds the CloudWatch alarm **(owner)**.

Consumed on a new `core-api-events` queue: `comms.conversation.message_received.v1`, `comms.conversation.replied.v1`, and since R2-62 `comms.conversation.enquiry_completed.v1` (a finished WhatsApp enquiry: the lead gains its service, pincode, property type and budget band, `crm_leads.property_type` and `budget_band`; whatsapp-onboarding.md §5). Each is applied once: the outbox's consumed-events table commits with the lead's changes, and an activity's `ref` is unique. The Comms thread lookup runs before that transaction opens (ADR-0023). Since TP-14 the queue also takes core-api's own `projects.` events: an inspection, a quote, a contract or a project's end moves its lead (§12, L8), applied once in the same way.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A form and a WhatsApp message from one number at once | One lead (L1): the second insert hits the unique index and joins the first |
| Comms unavailable when a message event arrives | The event is retried (SQS), then dead-lettered and alarmed |
| No active agent | The lead waits unassigned; the deadline still runs and its breach alarms |
| The breach job runs twice | A breach is claimed by the update that records it, so it fires once |
| Form spam | Honeypot, consent required, rate limit; a junk lead can be marked `junk` |

## 8. Tests

- Units: business-hours deadlines across nights and days; assignment choice; the pipeline.
- Integration: **the plan's verify**: a WhatsApp message (through the Comms events and lookup) and a web form from the same number make one lead with both channels; a lead not answered by its deadline breaches once, publishes its event and metric, and an agent's reply in time prevents it; concurrency (form and message at once make one lead); permissions and masking; reopening refused when another lead is open.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Business hours | **09:00–21:00 IST every day** (configuration); holidays later |
| Q2 | Who gets the breach alarm | **The presales list** by email, plus the metric for on-call; per-agent nudges when Ops has push |
| Q3 | Voice and ad-platform providers | **Mocks** until procurement (Exotel or Ozonetel; Meta and Google lead forms through their webhooks) |

## 10. Slices

| Slice | Scope | State |
|---|---|---|
| A | Leads, one per number (L1, L2); the public form (L6); WhatsApp and SMS through the Comms events; calls, referrals and walk-ins from Ops; assignment | Built 2026-10-14 |
| B | Pipeline (L5); first-response deadlines and the breach sweep, event, metric and presales email (L3, L4); local stack: the `core-api-events` queue and routes; the smoke suite joins a WhatsApp message and a form into one lead with its campaign | Built 2026-10-14 |
| C | §11: qualification (L7), follow-ups, scripts and quick replies, consultation and inspection booking through Scheduling, the ad lead-form and call-tracking webhooks behind mock providers; the smoke suite joins a Meta lead and a missed call into one lead and qualifies it | Built 2026-10-14 |

The Ops screens for the inbox and pipeline were left out of R1-41 (`ops-operations.md` Q4) and came with R2-61 (`ai-assists-ops.md`): the inbox (views, stage filter, paging with `cursor`), a lead's page (moves, assignment, calls and notes, qualification, follow-up, bookings, an AI summary), the pipeline, and agents and snippets. `web`'s forms came with R1-17.

## 11. Slice C

**L7.** A lead becomes `qualified` only with a qualification on record, and a consultation or inspection is booked only for a qualified lead. The qualification's brief is what Projects (R1-21) starts from.

| Part | Design |
|---|---|
| Qualification | `PUT /admin/crm/leads/:id/qualification` (`crm:manage`): budget band, timeline, property type, the services in scope and a free-text brief (personal data, never logged). Kept in `qualification`; each save writes an activity and an audit row (without the brief) |
| Follow-ups | `PUT /admin/crm/leads/:id/follow-up` (`crm:manage`) with a time up to 90 days ahead, or `null` to clear. The inbox filter `followUpDue=true` lists open leads whose follow-up has come, earliest first. A logged call or closing the lead clears it |
| Scripts and quick replies | `crm_snippets` (`snp_…`): `kind` (`script` or `quick_reply`), title, body, an optional service, `active`. `GET /admin/crm/snippets` (`crm:read`), `POST` and `PUT /admin/crm/snippets/:id` (`crm:admin`). Quick replies are free text that agents paste into the Comms inbox inside the 24-hour window; they are not provider templates |
| Bookings | `POST /admin/crm/leads/:id/bookings` (`crm:manage`): a consultation or site visit through the Scheduling service for the customer's account (`userId`, found by the agent in Identity's staff user search; the customer signs up by OTP), with the lead as the booking's `contextRef`. The lead keeps the customer's `user_id`, records the booking as an activity, and moves to `consult_booked` (a consultation, from `qualified`) or `inspection_booked` (a site visit, from `qualified` or `consult_booked`). A lead holds at most one upcoming booking of each type, checked under its row lock with the booking in the same transaction, and the route takes an `Idempotency-Key` (ADR-0023) |
| Ad lead forms | `POST /v1/webhooks/lead-ads/:provider` (public, signed over the exact bytes like Comms' webhooks). A `LeadAdsProvider` verifies and parses; each lead joins or opens the number's lead as `ad_form`, with the provider's lead id as `ref` (a redelivery adds nothing) and the campaign as attribution (`source` `meta` or `google`, `medium` `paid_social` or `cpc`). The platform's form carries the consent |
| Calls | `POST /v1/webhooks/calls/:provider` (public, signed). A `CallTrackingProvider` verifies and parses call records: an inbound call joins or opens the number's lead as `call` (the call id as `ref`); an answered call is a first response (L4), a missed one is not, so its clock keeps running and the breach alarm catches an unreturned call; an outbound call an agent made to an open lead's number is logged on it |
| Providers | `LEAD_ADS_PROVIDER` and `CALL_PROVIDER`: `mock` (signed with `LEAD_ADS_WEBHOOK_SECRET` / `CALL_WEBHOOK_SECRET`) or unset (the route answers 404). The mock is refused in production, like the video mock; real adapters follow procurement **(owner)** |

New: `crm_leads.user_id`; `crm_snippets`; activity kinds `qualification` and `booking`. Quote review waits for Projects (R1-21).

## 12. A lead's projects (TP-14)

Projects owns the handoff (projects.md §12) and reaches the lead through `crm.projectLinks` (`crm/project-links.ts`): what a project starts from, the project on the lead's timeline, a customer's request joining the number's lead, and the moves of L8. No project table is read here.

| Part | Design |
|---|---|
| From a lead | `POST /admin/crm/leads/:id/project` (registered by Projects; `projects:manage` and `crm:manage`; `Idempotency-Key`): an open, qualified lead (L7) starts a project whose request is the qualification (the brief as its scope). The lead's row lock serialises starts, and a lead with a live project is refused (`LEAD_HAS_PROJECT`). The lead's agent becomes the project's owner when they may own projects (projects.md §11); otherwise the project starts unowned and the timeline says why. The lead keeps the customer's account (`user_id`) and a `project` activity (ref `project:<id>`); audit `crm.lead.project_linked` |
| A customer's request | `POST /v1/projects` joins the customer's number's open lead or opens one (L1), as a `web_form` contact with ref `project:<id>` and the system's words ("Project requested (prj_…), tiling": never the scope), and keeps the customer's account on the lead. A lead it opens has no contact consent: the request page shows no privacy notice yet |
| Stages (L8) | In core-api's event consumer: an inspection completed → `inspection_booked`, a quote sent → `quoted`, a contract generated or signed → `won`; with TP-09's events, a project completed → `won`, cancelled → `lost` (reason "Its project was cancelled", Q11.4). Each move is a `status` activity by `system` whose ref is the event's id (`project-event:<id>`), so a redelivery changes nothing, and an audit row `crm.lead.status_changed` with the project. Closing clears the follow-up |
| Ops | The lead's page lists its projects and offers **Start a project** (customer id unless the lead has one, the site's address id, one of the lead's services) |

Data rights: the `project` activity's summary is the system's words (ids, the service, why no owner), not the person's; it stays on erasure like the other system activities.
