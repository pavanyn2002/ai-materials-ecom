# ADR-0013: Event-driven notifications, retries and SES status webhooks

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-07 slice 2) |
| **Plan / design refs** | `docs/design/communications.md` §4.1, §5, §7–§10; ADR-0008; ADR-0010 to ADR-0012 |

## Context

Payments & Ledger now emits events for captures, releases, refunds, payouts and reconciliation breaks. Customers, vendors and Finance must hear about them. Slice 1 built direct send for OTP and invitations. This slice adds the event path: retries, the dead-letter signal, delivery receipts from SES, and the in-app list.

## Decision

**Routing rules are code.** `routing.ts` maps six events to their templates:

| Event | Template | Recipient |
|---|---|---|
| Payment captured | `hold.held` | The customer |
| Hold released | `hold.released` | The customer |
| Hold refunded | `hold.refunded` | The customer |
| Payout settled | `payout.settled` | The payee organisation's owners |
| Payout failed | `payout.failed` | The payee organisation's owners |
| Reconciliation break found | `reconciliation.break_found` | The Finance list (`FINANCE_ALERT_EMAILS`) |

The design's `routing_rules` table and admin API wait until R1 has rules worth editing at runtime. Two events gained fields so the messages can name what they are about: `hold.released` carries `customerRef`, and `hold.refunded` carries `purpose` and `purposeRef`. These are additions to unpublished v1 schemas.

**Consume, then dispatch.**
- Inside the consumer's transaction (deduplicated by event id), each route becomes one notification per person and one queued delivery per allowed channel.
  - Organisations are expanded to their owners, so preferences apply per person.
  - The dedupe key is `event:template:recipient`.
  - Missing templates or invalid variables throw, so SQS retries the event and its redrive policy moves it to the dead-letter queue (design §10). That queue is configured in R0-11 and R0-14.
- A separate dispatcher job sends what is due. A slow provider therefore never holds up the event queue.

**Channels.**
- Email plus one phone channel: SMS, or WhatsApp when SMS is switched off or unavailable. Phone channels are alternatives, not copies, so a customer is not messaged three times.
- Push waits for R1.
- Security messages ignore preferences. Staff lists receive email only.

**Addresses are never stored.** The dispatcher asks Identity for verified contacts on every attempt, through the new `POST /internal/recipients` endpoint. That endpoint needs the new permission `users:contacts:read`, which the Communications service client must be granted. Staff lists come from config.
- A channel with no address is `suppressed` with `RECIPIENT_UNRESOLVED`.
- A staff list counts as reached when anyone on it got the message.

**Retries and the dead-letter signal.**
- A failed attempt waits 1 minute, 5 minutes, 30 minutes, then 2 hours. The fifth failure is final.
- On the final failure, the delivery is marked `failed`, `comms.delivery.failed.v1` is emitted, and a CloudWatch embedded-metric line `DeliveryFailed` is logged with a `channel` dimension for the R0-13 alarm.
- An open circuit breaker postpones a send by a minute without counting an attempt.
- The notification is `dispatched` when any channel was sent; `failed` or `suppressed` once nothing is left queued.
- Variables are purged after 90 days.

**SES status webhook** (`POST /v1/webhooks/ses`, public, on the allow-list).
- **Verification:** SNS messages are checked against AWS's RSA signature, version 1 (SHA-1) or 2 (SHA-256), before anything is used. The certificate URL must be an `https://sns.<region>.amazonaws.com` host ending in `.pem`. The topic must match `SES_EVENTS_TOPIC_ARN` when it is set.
- **Age limit:** messages older than an hour are refused. Status updates are idempotent, so the limit bounds abuse rather than duplicates.
- **Subscription:** confirmations visit the SNS `SubscribeURL`, after the same host check.
- **Mapping:** permanent bounces, complaints and deliveries update deliveries and suppressions. Transient bounces are left to SES.
- **No `provider_events` table:** the design proposed one, but the updates are idempotent, so it is not needed.

**In-app list.**
- `GET /v1/me/notifications` (cursor `before`) and `POST /v1/me/notifications/:id/read`.
- Titles are rendered from the template while variables exist, and are `null` after the purge.
- Another person's notification returns 404.

**Local email.** `EMAIL_PROVIDER=smtp` sends plain SMTP to Mailpit, so R0-14 shows real emails from the brand sender. Production allows only `ses`. The client is about 70 lines with no dependency: it does no TLS or auth, which a local Mailpit does not need.

**The kernel gains `emitMetric`** in `@platform/kernel/logger`. R0-13 builds its alarms on it.

## Alternatives considered

| Option | Why not |
|---|---|
| Send inside the event consumer | A provider outage would stall every event behind it and redeliver events already turned into notifications |
| Store encrypted addresses on deliveries | Another copy of PII to protect and purge; Identity already holds them and is called once per attempt |
| A routing-rules table now | Six rules, all owned by engineering in R0; a table and admin API add surface with no user |
| nodemailer for local SMTP | A dependency for a dev-only path that a short client covers |

## Verification

20 new Communications tests (43 total, 81.7% branches):
- **Event path (5):** email plus SMS with brand and amount; exactly-once per event; preferences and missing addresses; organisation owners and the Finance list; a missing template refuses the event.
- **Retries (2):** backoff, then failure with event and metric; an open breaker counts no attempt.
- **In-app list (2):** listing, marking read and hiding others; the 90-day purge.
- **SES webhook (2):** bounce suppression and subscription confirmation; forged, re-pointed and stale messages refused.
- **SMTP (1):** a fake server shows the brand sender, the encoded subject and dot-stuffing.
- **Units (7):** routing, the recipient resolver, SES mapping, SNS v1 and topic checks, URL checks, certificate caching.
- **Config (1).**
- **Elsewhere:** 2 Identity tests for `/internal/recipients`, and 1 kernel test for the metric record.

## Consequences

- Each environment's Communications service client needs `users:contacts:read` added (R0-14 seeds, R0-11 runbook).
- The Mailpit check in R0-07's Verify runs with the local stack (R0-14). The SQS dead-letter queue and the alarm on `DeliveryFailed` are Terraform work (R0-11, R0-13).
- `session.new_device` is seeded but not routed: Identity's `session.created` event does not say whether the device is new. Identity must add that before the route can exist.
