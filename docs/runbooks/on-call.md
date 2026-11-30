# On call

The checks to run each day and week, one playbook per alarm in [`infra/terraform/modules/observability/main.tf`](../../infra/terraform/modules/observability/main.tf), and what to do when a provider is down. Severity, contacts and escalation are in [README.md](README.md); the rules for money are in [incident-response.md](incident-response.md#money-rules).

## Set-up

The shell set-up from [bootstrap.md](../../infra/docs/bootstrap.md) step 8, for the environment in trouble (`prod` here):

```sh
export AWS_PROFILE=prod AWS_REGION=ap-south-1 ENV=prod
CLUSTER=brand-$ENV
alarms() { aws cloudwatch describe-alarms --alarm-name-prefix "brand-$ENV-" --state-value ALARM \
  --query 'MetricAlarms[].[AlarmName,StateUpdatedTimestamp]' --output table; }
errors() { aws logs tail "/ecs/$ENV/$1" --since "${2:-1h}" --filter-pattern '{ $.level = "error" }'; }
```

- **Logs.** Each service logs to `/ecs/<env>/<service>`. Lines carry ids and error codes, never personal data (ADR-0023). Use Ops to see a record's details: it checks permissions and audits the read.
- **Dashboards.** Each service has `brand-<env>-<service>`: latency p50/p95/p99 and requests with 5xx (public services only), CPU and memory, and outbox lag. Traces are in X-Ray; errors are in Sentry, tagged with the release (the git sha).
- **Ops** is at `https://ops.<domain>`; the screens named below are its paths.
- **Coverage.** Terraform covers R0's six deployables (identity, core-api, comms, payments, workers, ops) and the `comms-events`, `analytics-events` and `core-api-events` queues. R1's web, CMS, Seller Hub, the `media-jobs` queue and the media bucket get their alarms when the owner deploys them (**Owner**).

## Daily checks (by 10:00 IST)

| Check | Where | Healthy |
|---|---|---|
| Alarms | `alarms` | Nothing in ALARM |
| Reconciliation | Ops `/queues/reconciliation` | Today's run exists (it runs after 06:30 IST); every break explained or written off; none open more than 3 days |
| Payouts | Ops `/finance/payouts`: `failed`, `pending`, `instructed` | No failed payout without a ticket; none unsettled 2 working days after its release |
| Releases | An order's Payments card in Ops (`/marketplace/orders/<id>`): `release_overdue` | None: an order due for release and still held means the release sweep is stuck |
| Approvals | Ops `/finance/approvals` | Nothing waiting more than a working day |
| Payments errors | `errors payments 24h` | Every `payout failed`, `payout waiting too long`, `webhook parked too long` or `trial balance failed` line has a ticket. A payout waits instead of failing when its payee cannot be paid (changed details, a replaced or suspended account); after 24 hours the daily run raises a `PAYOUT_WAITING` break, which also emails Finance |
| Support deadlines | Ops `/support`: breached, due soon | Each breached ticket has an assignee and a next step |
| Grievances | Ops `/support`: grievances | Each resolved within 15 days; any older than 10 days has a plan. Takedown orders (Ops `/takedowns`): none overdue (36 hours for court and government orders, 24 for intimate-image or impersonation complaints) |
| Leads | The `PRESALES_ALERT_EMAILS` inbox | Each lead past its first-response deadline is assigned |
| Order exceptions | Ops `/marketplace/exceptions`: escalated, nobody owns | Each has an owner and a next step ([order-exceptions.md](order-exceptions.md)) |
| E-invoices | Ops `/finance/einvoices` | No refused document without a ticket; nothing waiting more than a day ([e-invoices.md](e-invoices.md)) |
| Data breaches | Ops `/breaches` | No notice overdue on an open breach ([personal-data-breach.md](personal-data-breach.md)) |

## Weekly checks (Monday)

- **Breaks.** Each explained break's note says what happens next. The same kind recurring points at a bug.
- **Notifications.** `errors comms 7d`, lines `delivery failed after the last attempt`, by `channel`. A pattern means a provider or template problem.
- **OTP.** The `platform/identity OtpVerifyFailed` metric per `code`, and WAF `BlockedRequests` (namespace `AWS/WAFV2`) for the rules `brand-<env>-otp-rate` and `brand-<env>-auth-rate`.
- **Email.** SES bounce and complaint rates (SES console, reputation).
- **Dead outbox events.** See [Outbox lag](#outbox-lag-brand-env-service-outbox-lag).
- **Money the platform records but does not hold.** Rental bookings `disputed` or settled with a retained amount ([rental-deposits.md](rental-deposits.md)); supplier-credit questions from Support ([supplier-credit.md](supplier-credit.md)).
- **Housekeeping.** Renovate and image-scan findings triaged; rotations due ([rotate-secrets.md](../../infra/docs/rotate-secrets.md)); the restore rehearsal ([restore-pitr.md](../../infra/docs/restore-pitr.md)).

## Alarm playbooks

Each alarm notifies the alarm topic when it fires: email, and the HTTPS endpoints and phone numbers when they are set ([README.md](README.md#who-is-on-call)). The p95, 5xx, DLQ and outbox-lag alarms also notify when they clear; the others do not, so check their state with `alarms`.

### p95 latency: `brand-<env>-<service>-p95-latency`

- **Means.** The ALB's `TargetResponseTime` p95 for identity, payments, comms or ops was above 1.5 s for 10 minutes. 1.5 s is the module default; the plan's budgets are 300 ms for reads and 800 ms for writes (§5.6), so this fires late. **Owner:** set `p95_latency_seconds`.
- **First checks.**
  - The service dashboard: CPU and memory, and whether autoscaling is at its ceiling (60% CPU target, at most 4 tasks).
  - `errors <service>`; X-Ray for the slow route.
  - RDS Performance Insights, and `/aws/rds/instance/brand-<env>/postgresql` (statements over 500 ms).
  - A deploy in the last hour: `aws ecs describe-services --cluster $CLUSTER --services <service> --query 'services[0].deployments'`.
- **Likely causes.** A bad deploy; a slow query or a lock held by a long transaction; a slow dependency (Razorpay calls time out at 10 s; Identity; Redis); CPU at the ceiling.
- **Safe mitigations.**
  - Roll back by deploying the previous image tag: `gh workflow run deploy-prod.yml -f tag=<previous sha>`. Migrations are not rolled back; they stay compatible with the previous release (ADR-0019).
  - At 4 tasks and still hot: raise `max_count` (Terraform, **Owner**).
  - Never kill database sessions in the payments schema without knowing what they hold.
- **Escalate.** SEV2. SEV1 when sign-in or payment fails with it.

### 5xx rate: `brand-<env>-<service>-5xx-rate`

- **Means.** More than 2% of the service's requests got a 5xx for 10 minutes.
- **First checks.**
  - `errors <service> 30m`: the error code says which kind (`INTERNAL`, `PROVIDER_UNAVAILABLE`, `OTP_DELIVERY_FAILED`, `DELIVERY_FAILED`).
  - Sentry, for the release.
  - `aws ecs describe-services --cluster $CLUSTER --services <service> --query 'services[0].events[:5]'`, for tasks failing health checks.
  - The database: connections and CPU, the RDS Proxy.
- **Likely causes.**
  - payments: Razorpay unavailable (503 `PROVIDER_UNAVAILABLE`; [Razorpay](#razorpay-down-or-webhooks-late)).
  - identity: Comms cannot send codes (503 `OTP_DELIVERY_FAILED`; [Messaging](#email-sms-or-whatsapp-failing)); the database or Redis.
  - comms: SES or the messaging provider.
  - ops: a backend is down.
  - Any service: a deploy, a migration, or a secret changed without a redeploy.
- **Safe mitigations.** Roll back (above). Follow the provider's playbook when one is down. Restart a wedged service: `aws ecs update-service --cluster $CLUSTER --service <service> --force-new-deployment`.
- **Escalate.** SEV1 for identity or payments; SEV2 otherwise.

### DLQ: `brand-<env>-<queue>-dlq`

- **Means.** At least one message failed 5 receives and moved to the dead-letter queue (kept 14 days). One message is enough to alarm.
  - `comms-events`: notifications about payments, templates and core-api events, consumed by Comms.
  - `analytics-events`: consumed by workers for the lake.
- **First checks.**

  ```sh
  URL=$(aws sqs get-queue-url --queue-name brand-$ENV-comms-events-dlq --query QueueUrl --output text)
  aws sqs get-queue-attributes --queue-url $URL --attribute-names ApproximateNumberOfMessages
  aws sqs receive-message --queue-url $URL --max-number-of-messages 5 --visibility-timeout 60
  ```

  A body is an event envelope: its type, its id and ids only. Find the consumer's error for that event id with `errors comms 2h` (or `errors workers 2h`).
- **Likely causes.** A bug in the handler for that event type; an event version the consumer does not know yet; a dependency down longer than the retries (Identity for recipients, Firehose).
- **Safe mitigations.**
  - Fix the cause first.
  - Then move the messages back. Consumers are idempotent (`consumed_events`), so a redrive is safe:

    ```sh
    aws sqs start-message-move-task --source-arn "$(aws sqs get-queue-attributes --queue-url $URL \
      --attribute-names QueueArn --query Attributes.QueueArn --output text)"
    ```

  - Never purge a DLQ: a message can be a customer's payment receipt. If you drop one, record its id and the reason in the incident.
- **Escalate.** SEV2. SEV1 when payment events are piling up and customers are not being told about their money.

### Outbox lag: `brand-<env>-<service>-outbox-lag`

- **Means.** The oldest unsent event in the service's outbox has been older than 5 minutes for 5 minutes. Notifications, analytics and other modules are waiting. Nothing is lost while the events are `pending`: they sit in the database.
- **First checks.** The dashboard's "Outbox lag" widget; `errors <service>` for `outbox relay failed`. An `AccessDenied` from SQS or KMS usually means a new event route without its IAM permission ([compliance checklist §13](../compliance-checklist.md)).
- **Likely causes.** A missing permission; the relay crashing; a slow database.
- **Safe mitigations.** Fix the permission or roll back. The relay catches up on its own, and consumers deduplicate.
- **Dead events.** The relay marks an event `dead` after 10 failed sends, about 9 minutes after the first. It logs nothing and emits no metric for it. The lag then drops and the alarm clears, though the event never left.
  - After any outbox-lag alarm, and weekly, look for dead rows in each schema (`identity`, `payments`, `comms`, `core_api`):

    ```sql
    select type, count(*), max(last_error) from payments.outbox_events where status = 'dead' group by type;
    ```

  - Once the cause is fixed, a second person reads the ids and you set them back to `pending` with `attempts = 0`; consumers deduplicate.
  - No production database access exists yet: no bastion, and ECS Exec is off. **Owner:** a read-only query path, and a metric or log line for dead events.
- **Escalate.** SEV2; SEV1 for payments.

### OTP failure spike: `brand-<env>-otp-failure-spike`

- **Means.** OTP verification failures went far above their usual band (anomaly detection, width 4, three 5-minute periods). Codes may be being guessed at scale, or a release broke sign-in.
- **Known gap.** Identity emits `OtpVerifyFailed` with a `code` dimension. The alarm reads the metric without dimensions, which CloudWatch keeps as a separate metric that never gets data. As built, this alarm cannot fire. **Owner:** emit an extra dimensionless copy of the metric, or alarm on a sum across codes. Until then, the weekly check covers it.
- **First checks.**
  - The split by code: `OTP_INVALID` and `OTP_LOCKED` mean guessing; `OTP_EXPIRED` means codes arrive late.
  - WAF `BlockedRequests` for `brand-<env>-otp-rate`.
  - The WAF log group `aws-waf-logs-brand-<env>`, by client IP.
- **Safe mitigations.** See [security-incident.md](security-incident.md#suspicious-otp-traffic). Late codes: [Messaging](#email-sms-or-whatsapp-failing).
- **Escalate.** SEV2. SEV1 when accounts were taken over.

### Trial balance: `brand-<env>-trial-balance`

- **Means.** The reconciliation run (daily, or one Finance started) found the ledger's postings do not sum to zero, or an entry whose postings do not (I1, I7). Database triggers should make this impossible (ADR-0009), so treat it as SEV1.
- **First checks.**
  - The `TRIAL_BALANCE` break in Ops `/queues/reconciliation`, with the total and the unbalanced entry ids.
  - `errors payments 24h`, line `trial balance failed`.
  - Deploys and migrations to Payments since the last clean run.
  - Who had database admin access in that window.
- **Safe mitigations.**
  - No switch pauses releases on their own (**Owner**: a release pause). If entries keep going wrong, stop Payments: `aws ecs update-service --cluster $CLUSTER --service payments --desired-count 0`.
    - While stopped, no release, refund or payout happens. Customers cannot pay.
    - Razorpay retries webhooks for hours (ADR-0012) and the sweeps resume where they stopped, so nothing is lost.
  - Correct only through a reversal or adjustment in Ops `/finance/entries`, approved by a second Finance person. Never edit postings in the database (I2).
  - Then run reconciliation again (Ops, or `POST /v1/reconciliation/run`). It must come back clean.
- **Escalate.** The owner and Finance at once. A restore follows [restore-pitr.md](../../infra/docs/restore-pitr.md).

### Notification delivery failed: `brand-<env>-notification-delivery-failed`

- **Means.** A notification failed on every attempt: 5 attempts, 1, 5, 30 and 120 minutes apart. Comms published `comms.delivery.failed.v1`.
- **Known gap.** `DeliveryFailed` is emitted with a `channel` dimension, and the alarm reads it without one, so it cannot fire as built (as for OTP above; **Owner**). The weekly check covers it.
- **First checks.** `errors comms 6h`, line `delivery failed after the last attempt`, with `channel` and `code`. One channel failing, or all of them?
- **Likely causes.** A provider outage longer than the retries; a WhatsApp or SMS template not yet approved (DLT, Meta); a bad address; SES sending paused.
- **Safe mitigations.** For a provider, see below. For one person, Support contacts them when the message was about money, a booking or a visit. The notification is still in their account (`/v1/me/notifications`).
- **Escalate.** SEV3 for one person; SEV2 when a channel is failing.

### Takedown order breached: `brand-<env>-takedown-breached`

- **Means.** A takedown order was still open at its deadline: 36 hours for a court or government order, 24 for an intimate-image or impersonation complaint. A metric filter on core-api's log counts the line `takedown order breached its deadline`; the sweep logs it once per order.
- **Do.** [takedown-orders.md](takedown-orders.md#the-breach-alarm-brand-env-takedown-breached).
- **Escalate.** SEV2; SEV1 for an intimate-image complaint. The Grievance Officer and counsel at once.

### Breach notice overdue: `brand-<env>-breach-notice-overdue`

- **Means.** A personal-data breach's notice (the Board's intimation or report, or the people's notice) is past its deadline with nothing recorded. A metric filter on core-api's log counts the line `personal-data breach notice overdue`; the sweep logs it once per notice.
- **Do.** [personal-data-breach.md](personal-data-breach.md#the-overdue-alarm-brand-env-breach-notice-overdue).
- **Escalate.** Part of its breach's SEV1. Counsel and the owner at once.

These two match log lines word for word: a change to either line in the code needs the same change in the observability module. A missed MSME payment day (FG-03) logs nothing, so it has no alarm ([supplier-credit.md](supplier-credit.md#a-micro-or-small-supplier-paid-late-msme-s43bh)).

## Provider outages

### Razorpay down or webhooks late

- **Signs.**
  - Payments 5xx with `PROVIDER_UNAVAILABLE`: creating a payment answers 503 and no hold is made.
  - Holds staying `requested` after the customer paid.
  - Refunds and payouts staying `pending`.
  - `webhook parked too long` in the payments log.
  - Razorpay's status page.
- **What the system does.**
  - Refunds are earmarked in the ledger (F6) and retried by the sweep.
  - A payout is retried and fails after the third refusal (`instruct_failed`).
  - Razorpay redelivers webhooks, and the event id drops duplicates.
  - A payment captured after its 30-minute intent expired is refunded automatically, with a `LATE_PAYMENT` break.
- **Do.**
  - Post a status update ([incident-response.md](incident-response.md#status-updates)).
  - Open a Razorpay support case.
  - After recovery:
    1. Retry failed payouts from `/finance/payouts`.
    2. Import the settlement reports for the outage days (Ops `/queues/reconciliation`, or `POST /v1/settlement-reports/import`), then run reconciliation.
    3. For each `MISSING_IN_LEDGER` capture, ask Razorpay to redeliver its webhook.
- **Never** mark a payment captured by hand, capture a payment again, or take money any other way (payment links, bank transfer): see the [money rules](incident-response.md#money-rules).
- **Escalate.** SEV1 when no one can pay for 15 minutes.

### Email, SMS or WhatsApp failing

- **The circuit breaker.** Comms keeps one per provider in each task (`createBreaker`, `services/comms/src/channels.ts`). Five failures in a row open it for 60 s; then one call is let through to test the provider.
- **Sign-in codes.** Codes and security messages are direct sends (`services/comms/src/send.ts`). They try each channel in turn and skip any provider whose breaker is open. When all fail, Identity answers `OTP_DELIVERY_FAILED` and nobody can sign in: SEV1.
- **Notifications.** They wait while the breaker is open, which does not count as an attempt, then retry on the schedule above.
- **Providers.** Email is SES. Check that sending is on with `aws sesv2 get-account --query '[SendingEnabled,EnforcementStatus]'`. The SMS and WhatsApp provider is not procured yet (MSG91 or Gupshup, `services/comms/src/providers.ts`), and production refuses the stand-ins. **Owner:** add its status page and support contact here.
- **Gap.** No alarm fires while a breaker stays open (communications.md §10 asks for one after 5 minutes). **Owner.**
- **Do.** Open a case with the provider. Post a status update for SEV1. Do not move sign-in codes to an unapproved channel or template.

### S3 and media

- **How media flows.** Uploads are presigned PUTs to the media bucket. Workers make image variants and PDFs from the `media-jobs` queue.
- **Signs.** Uploads fail. Pending counts grow where offline capture keeps photos on the device and uploads them later (plan §5.7). The `media-jobs` DLQ fills.
- **Do.** Check the AWS Health Dashboard for S3 in `ap-south-1`. Never ask sellers or customers to send photos over WhatsApp instead: those skip the EXIF stripping and the access checks.
- **Owner.** The media bucket and `media-jobs` queue are not in Terraform yet.

### Search

OpenSearch arrives with the storefront in Wave 2 (`services/search` is a skeleton and is not deployed). Add its playbook then. Search is never the source of truth (plan §5.4), so the fix for a bad index is a rebuild from Catalogue's export.
