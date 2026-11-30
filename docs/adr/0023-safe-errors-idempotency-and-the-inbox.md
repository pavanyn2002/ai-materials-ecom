# ADR-0023: Safe error logs, idempotent requests and remote lookups outside transactions

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-14 |
| **Deciders** | Product owner (asked for the fixes); Claude Code (R1-40 review follow-up) |
| **Plan / design refs** | `R1_IMPLEMENTATION_PLAN.md` R1-40; `docs/design/crm.md` §6, §11; ADR-0018 (observability); compliance note §5.7 |

## Context

The R1-40 review found three platform-wide weaknesses:

1. **Personal data in error logs.** drizzle-orm 0.45's `DrizzleQueryError` message is `Failed query: … params: <every bound value>`. PostgreSQL's `detail` repeats the failing row (`Failing row contains (…)`) or key. Our logger redacted by key name only, so a failed write logged customers' names, messages and notes. The same text reached traces (`span.recordException`) and Sentry.
2. **Double clicks.** A booking route clicked twice could book two consultations with different colleagues. The database already refused two bookings on one calendar at one time.
3. **Transactions waiting on the network.** Event consumers ran the whole handler in the consume transaction, including calls to other services: the CRM asked Comms for a thread, and Comms asked Identity for recipients. A slow service held a database connection and its locks.

## Decision

**1. Errors are scrubbed at every sink** (`@platform/kernel` `scrubError`). The logger's `err`/`error` serializer, `reportError`, the span helpers and Sentry's `beforeSend` all use it. A Drizzle query error keeps its SQL text (placeholders only) and a parameter count. A PostgreSQL error keeps `code`, `constraint`, `table`, `column`, `schema`, `routine` and `severity`. It loses `detail`, `where` and `hint`, and quoted values in its message are masked; quoted object names are kept. The cause chain is scrubbed too, and the outbox's stored `lastError` drops parameter lists. This follows OWASP's logging guidance and CWE-532: keep identifiers and error codes, never values.

**2. Routes that create bookings take an `Idempotency-Key`**, as Stripe's API does (`@platform/db-kit` `idempotent`, `@platform/http` `IdempotencyHeaders`):
- The key is per user action (a UUID) and scoped by operation and caller.
- The first result is stored for 24 hours and replayed to a retry with the same key.
- The same key with a different request is refused (422).
- The key, the booking and the stored result commit in **one transaction**: the form Brandur describes for requests that change only the local database. A request racing one with the same key waits on the key's primary key, then replays. A crash or error before the commit leaves neither booking nor key, so a retry at any time runs afresh. There is no in-progress state to strand. (The first version stored the key, ran the work, then stored the result; a crash between the work and the result let a retry after 5 minutes book twice.)

The header is optional, so existing clients keep working. The Ops and web booking screens (R1-41, R1-17) must send one per submit. The CRM also enforces a rule of its own: a lead has at most one upcoming booking of each type. The lead's row lock serialises the check and the booking, and Scheduling books inside that transaction. Two racing requests therefore make one booking even without a key.

**3. Remote lookups and provider calls run before the transaction** (the inbox pattern). `consumeEvent` takes an optional `prepare(event)`. It runs first, is skipped for an event already consumed, and must not change anything. The transaction then records the event as consumed and runs the handler with what `prepare` returned:
- the CRM's thread lookup at Comms is a `prepare`, and the lead's changes commit with the consumed-event record (savepoints inside the consumer's transaction);
- Comms resolves recipients at Identity in `prepare`.

The same holds for a third party called while booking. Scheduling makes the video meeting first, keyed by the booking id, then books with it in the transaction, and cancels it if the booking does not stand (a compensation, as in a saga). Calendly and NeetoCal likewise keep the meeting link a separate step from the booking.

## Consequences

- A database failure in a log or trace shows the statement, the SQLSTATE code and the constraint, which is enough to debug, and no personal data. Values needed for a specific investigation come from the database itself, under its access controls.
- Each service that takes idempotency keys needs the `idempotency_keys` table (core-api migrations 0015, 0016) and the prune job. The table holds response bodies for a day, and those are exactly what the caller already received.
- Consumers now commit the business change and the dedupe record together. A crash after `prepare` only repeats a read.
- A reply event now costs one Comms lookup even when its lead is already linked.

## Alternatives considered

- **Turning off Drizzle's parameter logging or wrapping every query.** The parameters are in the error message itself, not in a logger option, so only scrubbing at the sinks covers every path.
- **Disabling the submit button only.** It does not cover retries after a timeout or two agents at once; Stripe's docs recommend both.
- **An outbox for outbound calls.** These calls are reads, so running them before the transaction is enough. Outbound commands would need an outbox, as Comms' dispatcher already does for sending.
