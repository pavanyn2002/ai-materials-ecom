# ADR-0016: Analytics pipeline

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-10) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` R0-10, §5.10; PRD §16; compliance note §5.7 (DPDP) |

## Context

R1 needs product metrics from day one, and the same events must work locally and in AWS. Personal data must never reach the lake (§5.10): it is hard to find and delete there, and DPDP obliges both.

## Decision

**One envelope.** `@platform/analytics` defines `{ id, event, actor {type, id}, org, props, at, requestId }`.
- `props` holds scalars only. `track()` is the one way to build an event.
- **The PII guard** refuses:
  - a prop named like personal data (the kernel's sensitive-key list, also used by the logger and audit log);
  - a value that looks like an Indian mobile, an international number or an email address.
- Actors and organisations appear only as platform ids (`usr_…`, `org_…`), never as contact values.

**Domain events become analytics events by an allow-list.** `fromDomainEvent` maps 11 domain events to named analytics events:
- sign-ups and sign-ins, with staff and users counted separately;
- organisations and memberships;
- captures, releases, refunds and payouts;
- reconciliation breaks and failed notifications.

Only ids, kinds and amounts cross over; references such as `purposeRef` stay behind. Unlisted events are ignored. The analytics event keeps the source event's id, so SQS redeliveries collapse in queries that count distinct ids.

**Transport.**
- Every producer's outbox relay fans out to an `analytics-events` queue as well as its other consumers.
- The workers service consumes that queue and writes to a sink. A malformed message throws, so it lands in the queue's DLQ.
- Apps send explicit events to `POST /v1/events` on workers: any signed-in caller, 50 events at most, PII refused with 422. The caller becomes the actor.

**Sinks.**
- **Local:** JSONL files under `.local/analytics/events/dt=<UTC day>/`.
- **AWS:** Kinesis Data Firehose writes the same newline-terminated lines to `s3://<lake>/events/dt=<day>/`. Batches of 500; failed records are retried once, then the write throws.
- Production refuses the file sink.

**Query.**
- `infra/athena/events.sql` defines the table with date partition projection on `dt`, so new days are queryable without a crawler.
- `infra/athena/daily_active_staff.sql` is the first saved KPI: distinct staff signing in per IST day.
- Terraform (R0-11) creates the Glue table, the Firehose stream and the saved query.

## Alternatives considered

| Option | Why not |
|---|---|
| Send domain events to the lake as they are | They carry references and future fields that may be personal; an allow-list keeps the lake clean by construction |
| A third-party product analytics SaaS | Data residency and DPDP review for every new field; the lake stays in `ap-south-1` |
| Glue crawler for partitions | Slower to show new days and another job to run; partition projection needs neither |
| Hash contacts into the events | Hashes of phone numbers can be reversed by enumeration; ids already identify the person inside the platform |

## Verification

- **Analytics package (5 tests):** PII refusals, strict envelope, staff and user sign-ins kept apart, only amounts and kinds carried, every mapped type, unlisted types ignored.
- **Workers (7 tests):**
  - a staff sign-in written to its day partition (R0-10 local Verify);
  - ignored and malformed messages;
  - the explicit endpoint with the caller as actor, and refusing PII and anonymous callers;
  - Firehose batching with retry of only the failed records, and failure after retry;
  - config.
- **Local stack:** after `pnpm db:reset` and a staff sign-in, `.local/analytics/events/dt=2026-10-13/events.jsonl` held `staff_signed_in` with only the user id. After `pnpm smoke`, it also held `payment_captured`, `hold_released` and `payout_settled`.

## Consequences

- R0-11 provisions the lake bucket, Firehose (dynamic partitioning on `dt`), Glue database and table, and the saved query. The staging check ("event visible in Athena within 15 minutes") runs there.
- A new metric is a new case in `fromDomainEvent`, or an app event through `/v1/events`. Either way the PII guard applies.
- Erasure under DPDP: events carry user ids, so a deletion request is a delete-by-id over the lake (R1 runbook).
