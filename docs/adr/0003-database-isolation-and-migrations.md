# ADR-0003: Database isolation, migrations and the shared kernel

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-03) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` §2 S3/S4, §5.2, §5.3, §5.5, R0-03; ADR-0001 |

## Context

Decision S4 says each service owns one PostgreSQL schema and one login role, with no access across schemas. R0-03 had to make that real and testable, give every service the same migration, audit and outbox mechanics, and keep browser-safe and server-only code apart.

## Decision

**Provisioning.** `provisionService(admin, { service, password })` creates or updates the role `<service>_rw`, creates schema `<service>` owned by it, sets the role's `search_path` to its schema and revokes everything on `public` from `PUBLIC`. Names must match `^[a-z][a-z0-9_]{0,40}$`; the password is escaped by the driver. The admin grants itself the role first, which RDS requires because its master user is not a superuser.

**Tables are unqualified.** Service tables, `audit_log`, `outbox_events` and `consumed_events` are declared with `pgTable` and no schema; the role's `search_path` places them in its own schema. Shared tables come from `@platform/db-kit` and `@platform/outbox` and are re-exported in each service's Drizzle schema so drizzle-kit generates them per service.

**Our own migration runner.** `migrateService` reads drizzle-kit migration folders with Drizzle's `readMigrationFiles` and applies pending ones in one transaction, as the service role, under a per-schema advisory lock, recording them in `<schema>.__drizzle_migrations`. Drizzle's built-in migrator always issues `CREATE SCHEMA IF NOT EXISTS`, which PostgreSQL checks against the database-level CREATE privilege even when the schema exists; granting that would let any service role create new schemas. It also takes no lock, so two deploy tasks could race.

**Kernel split.** `@platform/kernel` is browser-safe: `Money` (bigint paise, basis-point percentages with half-up rounding, largest-remainder allocation, string wire format), prefixed ULIDs, `Result`, `AppError` and the error envelope, `stateMachine`, `Clock` and `financialYear` (India time, 1 April), and `maskPii`. The pino logger is the server-only subpath `@platform/kernel/logger`; lint blocks it in apps and browser packages. Logger and audit masking share one list of sensitive keys.

**HTTP factory.** `createApp` in `@platform/http` gives every service Zod validation and serialisation, OpenAPI, a validated or generated `x-request-id`, the error envelope (documented on every route as `4XX`/`5XX`), opt-in rate limits returning `RATE_LIMITED`, and `GET /v1/health`. Unexpected errors and responses that break their schema become `INTERNAL` with no message leak.

**Outbox.** `enqueueEvent` validates and stores an event in the caller's transaction. `relayOutbox` sends due events oldest first with `FOR UPDATE SKIP LOCKED`, exponential backoff from 1 s to 15 min, and marks events `dead` after a maximum number of attempts. `consumeEvent` validates, records `(event_id, consumer)` and runs the handler in one transaction, so a failing handler leaves no dedupe record and the message is retried. SQS transport and `pollSqsOnce` delete only handled messages. Consumers must not rely on ordering.

**Tests use real infrastructure.** `@platform/testing` starts PostgreSQL 16 and ElasticMQ containers with Testcontainers; Docker is required to run the database and outbox suites.

## Verification at adoption

| Check | Result |
|---|---|
| Role `identity_rw` reads `payments.things` | Refused, SQLSTATE 42501 |
| Role `identity_rw` creates a table in `public` | Refused, SQLSTATE 42501 |
| Migration run twice | Applied once |
| Three relays over 20 events concurrently | No event sent twice |
| Handler fails | Dedupe record rolled back; retry handles it |
| SQS handler fails | Message redelivered after the visibility timeout |
| Coverage (lines) | kernel 100%, http 100%, db-kit 98%, outbox 97%; all above the 80% gate |

## Alternatives considered

| Option | Why not |
|---|---|
| Grant `CREATE ON DATABASE` so Drizzle's migrator works | Lets a compromised service create schemas; weakens S4 |
| Run migrations as the admin and grant tables to the role | Tables owned by the admin; every grant becomes a migration concern |
| Schema-qualified Drizzle tables (`pgSchema`) | Shared table definitions would need a factory per schema; `search_path` gives the same result with one definition |
| pg-boss or similar Postgres queue instead of an outbox | The plan routes events through SQS/EventBridge for cross-service fan-out; the outbox is the reliable hand-off to it |

## Consequences

- A service role can only see its own schema; the database enforces the boundary even if code does not.
- Every service gets the same audit, outbox and error behaviour by construction.
- We own about 30 lines of migration logic; the journal format stays drizzle-kit's, so drizzle-kit `generate` keeps working.
- OpenTelemetry tracing is not wired yet; the request id is. Tracing arrives with R0-13.
