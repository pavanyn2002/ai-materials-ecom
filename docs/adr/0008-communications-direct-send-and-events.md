# ADR-0008: Communications direct send, template copy and event plumbing

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-07 slice 1) |
| **Plan / design refs** | `docs/design/communications.md` §2–§10; plan §5.5, R0-07; ADR-0005, ADR-0007 |

## Context

Identity needed to send OTP codes and invitations for real, and every service needed a way to exchange events when running, not only in tests. The SMS and WhatsApp providers are not chosen yet (R1 procurement); SES is available for email.

## Decision

**Direct send** (`POST /internal/send`, `comms:send:direct`, services only). Communications renders the newest published version of a platform template, adds `brand` from `@brand/config`, validates variables against the template's JSON Schema, and tries the recipient's channels in order: SMS then WhatsApp for a phone, email for an email address. Each attempt has a 3-second limit and is recorded as a channel delivery; the first success wins. Outcomes: `sent`, `RECIPIENT_SUPPRESSED` (409) when every channel is suppressed, `DELIVERY_FAILED` (502) when every attempt fails. A `dedupeKey` makes the call idempotent and replays report the original outcome.

**What is stored.** Message bodies never. Template variables for 90 days, except `otp.*` templates, whose variables are not stored at all. Addresses only as keyed hashes (`COMMS_HMAC_KEY`).

**Suppression.** Hard bounces and complaints suppress an address per channel. Security email honours hard bounces only; a later complaint never downgrades a hard bounce.

**Circuit breaker.** Five consecutive failures open a provider for 60 seconds; while open, sends skip straight to the fallback channel.

**Template copy.** Communications keeps `template_versions_rm`, fed by `templates.version.published.v1` and `templates.template.unpublished.v1` (platform `message` templates only) and loaded from core-api's internal feed at start-up. The message content schema lives in `@platform/contracts` so Templates and Communications validate the same shape.

**Preferences.** Security cannot be switched off; transactional must keep at least one channel; marketing is off by default.

**Identity integration.** With `OTP_SENDER=comms`, Identity sends through Communications using a 15-minute service token it signs for itself with `comms:send:direct`; no extra credentials. Invitation links come from `@brand/config` for the `APP_ENV`.

**Event plumbing.** `@platform/outbox` gains `startEventRelay` (each service relays its own outbox; fan-out by event-type prefix to SQS queues, configured by `EVENT_ROUTES`) and `startQueueConsumer` (long-poll a queue, cancelled on shutdown). In AWS, EventBridge replaces the fan-out (R0-11). `@brand/config` (part of R0-01) was built now to supply the brand name and senders.

## Verification

25 Communications tests (SMS send without storing the code, WhatsApp fallback, all-channels failure, HTML escaping for email, unknown template and invalid variables, idempotency, suppression rules including security email, breaker open and recovery, service-only access, template copy from events and the feed, preferences rules, admin view without message content, delivery receipts, SES request shape and error, timeouts); Identity's messenger test checks the self-signed token; outbox tests run the relay against Postgres and the consumer against ElasticMQ and prove shutdown does not wait for a long poll.

## Consequences

- SMS and WhatsApp print to the log until providers are integrated; production refuses the log email provider, and SMS/WhatsApp adapters must exist before production OTP by phone.
- Event-driven notifications (holds, payouts, reconciliation breaks) and SES/SNS status webhooks arrive in slice 2, after Payments & Ledger defines its events.
