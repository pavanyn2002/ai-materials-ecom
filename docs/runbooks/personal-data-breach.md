# Personal-data breach

What to do when personal data may have been exposed, lost or changed: detect, contain, assess, preserve evidence, notify. It closes the "Breach-notification runbook" row of the [compliance checklist](../compliance-checklist.md) §4.

A personal-data breach is any unauthorised processing of personal data, or its accidental disclosure, acquisition, sharing, use, alteration, destruction or loss of access, that compromises its confidentiality, integrity or availability (DPDP Act 2023 s.2(u), paraphrased). Examples:
- one customer seeing another's order;
- a staff session used by someone else;
- a leaked database key;
- KYC files reachable without a signed URL;
- a vendor copying customers' phone numbers;
- a provider that processes data for us reporting a breach of its own.

> Not legal advice. Every notice decision below is made with counsel (legal review, **Owner**). Where this runbook and counsel differ, counsel wins; update this file afterwards.

## The clocks

They start when we **become aware**. Write that time down first.

| Whom | When | Duty |
|---|---|---|
| CERT-In | Within **6 hours** of noticing | CERT-In Directions of 28 April 2022: report specified cyber incidents, data breaches and data leaks among them |
| Data Protection Board | An intimation **without delay**; a detailed report within **72 hours** of becoming aware, or longer if the Board allows | DPDP Act 2023 s.8(6) and DPDP Rules 2025 Rule 7 |
| Each affected Data Principal | **Without delay** | DPDP Act 2023 s.8(6) and Rule 7 |
| Razorpay | **At once**, when payment data or payment flows are involved | It is the regulated entity that holds customer money. **Owner:** check the PA agreement for its own notice terms |

- **Dates.** The DPDP duties apply from **13 May 2027** (checklist §4). Before then, counsel decides whether {Brand} notifies the Board and the people affected anyway. The CERT-In Directions apply now.
- **Channels.** **Owner:** with counsel, record here how each report is made (the CERT-In form and address, the Board's channel) and who makes it.

## Who acts

| Who | Does | Where |
|---|---|---|
| Incident lead (the on-call engineer until handed over) | Declares, contains, keeps the timeline, records the breach and its steps | [README.md](README.md#declare-an-incident); Ops `/breaches` (`privacy:breaches:manage`) |
| Counsel | Decides each notice and its words, or that it is not owed | The [decision record](#decision-record) |
| The owner | Signs off notices to regulators; talks to the press and the payment aggregator | — |
| Grievance Officer | Answers the people affected; named in their notice | `support.grievanceOfficer` / `brand.grievance_officer.*` |
| Support and Finance | Read the register; Support answers people, Finance answers for payment data | Ops `/breaches` (`privacy:breaches:read`) |

The register's clocks run from awareness by the hours in force then: the Board's intimation `breaches.clocks.board_intimation_hours` (24), its report `…board_report_hours` (72), the people's notice `…principal_notice_hours` (72), each a working reading for counsel to confirm (FG-07, [dpdp-loose-ends.md](../design/dpdp-loose-ends.md) §7).

## 1. Detect and declare

- **Sources.**
  - Alarms and Sentry.
  - A customer, vendor or staff member reporting it; a grievance.
  - A security researcher.
  - A provider or Razorpay telling us.
  - Journalists.
- **Declare.** A SEV1 ([README.md](README.md#declare-an-incident)) with a lead. Call the owner and counsel. Start the [decision record](#decision-record).
- **Record it in Ops.** Ops › Data breaches › Record a breach (`/breaches`, `docs/design/dpdp-loose-ends.md`), with the time you became aware: the Board's and the people's clocks run from it and the register flags each one overdue. Add each step as it is taken, and each notice once sent, with its text (or as not owed, with counsel's reason). Nothing is sent from the register. Ops manage it; Support and Finance read it.
- **Do not:**
  - delete or "clean up" anything before the evidence is kept;
  - tell the person who reported it more than "thank you, we are looking into it";
  - negotiate with anyone who claims to hold the data: tell counsel.

## 2. Contain (first hour)

| Situation | Do |
|---|---|
| A staff or customer account misused | [security-incident.md](security-incident.md#compromised-staff-account): disable, revoke sessions |
| A leaked secret | [rotate-secrets.md](../../infra/docs/rotate-secrets.md). `IDENTITY_HMAC_KEY`, `IDENTITY_DATA_KEY` and `COMMS_HMAC_KEY` cannot be rotated in place: call the owner and leave them unchanged |
| A bug showing one person's data to another | Roll back (`gh workflow run deploy-prod.yml -f tag=<previous sha>`), or ship a fix that closes the route |
| A file or page public that should not be | Remove the access. Media is private behind 5-minute signed URLs (media.md), so look for what made a copy public: a gallery published without consent, a link pasted somewhere |
| A vendor or seller misusing data | Suspend the party (Ops `/queues/network/:orgId`, decision `suspend`) and revoke their sessions |
| A provider's breach | Get their report in writing: what data of ours, whose, and when |

Keep a note of each step in the timeline: the Board's detailed report asks what was done.

## 3. Preserve evidence

Do this before logs age out. Service and WAF logs are kept 90 days and VPC flow logs 30 (see [Retention](#logs-and-retention)).

```sh
export AWS_PROFILE=prod AWS_REGION=ap-south-1 ENV=prod INC=inc-<yyyymmdd>-<n>
aws rds create-db-snapshot --db-instance-identifier brand-$ENV --db-snapshot-identifier brand-$ENV-$INC
for g in identity core-api comms payments workers ops tools; do       # keep the logs past 90 days
  aws logs put-retention-policy --log-group-name /ecs/$ENV/$g --retention-in-days 400
done
aws logs put-retention-policy --log-group-name aws-waf-logs-brand-$ENV --retention-in-days 400
aws cloudtrail lookup-events --start-time <start, ISO 8601> --end-time <end> > cloudtrail-$INC.json
```

- **Terraform** sets the retention back on the next apply. Record the change in the incident, and do not apply until the evidence is safe elsewhere.
- **Identity's purge** erases sign-in codes, sessions and audit rows once they are 366 days old, every hour (`services/identity/src/retention.ts`). The snapshot keeps what the incident window needs.
- **Also keep:**
  - the audit logs: Ops `/audit`, with `source` set to `identity`, `core` or `payments` and `actorId`;
  - the ALB access logs in the `brand-<env>-logs` bucket (365 days);
  - the RDS log `/aws/rds/instance/brand-<env>/postgresql`;
  - the Sentry events;
  - the provider's report.
- **Evidence location.** **Owner:** a place for exported evidence that nobody can change, for example an S3 bucket with Object Lock in the shared account. Counsel decides how long it is kept.
- **The evidence list.** List each item in the decision record: what it is, where, who collected it, and when.

## 4. Assess

Answer these in the decision record. They feed every notice.

- **What data.** The categories, from the map below.
- **Whose.** Customers, leads, vendors, sellers or staff.
- **How many.** Count them by id from the database, the audit log or the access logs. Never estimate when you can count.
- **When.** When it started, when it was found, when it was contained.
- **How.** The cause, as far as it is known.
- **Was it readable?** Contact details are encrypted, and their lookups are keyed hashes: a database copy without the keys does not reveal them.
- **What it can do to them.** Phone numbers mean spam or fraud calls. KYC, PAN or background checks mean identity fraud. An address with a visit time is a risk to physical safety.

| Data | Where | Notes |
|---|---|---|
| Phone numbers, emails | Identity | Encrypted with `IDENTITY_DATA_KEY`; looked up by `IDENTITY_HMAC_KEY` hashes |
| Names, addresses, consents | Identity | |
| Leads: name, phone, messages, notes | core-api (`crm_leads` and related) | |
| Support tickets and their entries | core-api (`support_tickets`, `support_ticket_entries`) | Entries can hold anything a customer wrote |
| WhatsApp and SMS conversations | Comms | |
| Messages sent | Comms | Details purged after 90 days; addresses kept as `COMMS_HMAC_KEY` hashes |
| Site photos, KYC and background-check files, contracts | The media bucket (S3), private | KYC and check files expire after verification (plan §5.5) |
| PAN, last four digits of a bank account | Payments (`sub_merchants`) | Full bank details are at Razorpay only |
| Invoices (names, GSTINs, addresses) | Payments | |
| Logs, traces, errors | CloudWatch, X-Ray, Sentry | Redacted at source (ADR-0023); see the RDS log below |
| Analytics | The lake bucket | Ids and amounts only (ADR-0016) |
| Backups | RDS (14-day PITR, snapshots) | |

Card and UPI details never reach {Brand}: the customer enters them at Razorpay's checkout.

## 5. Notify

1. Decide with counsel, for each row of [the clocks](#the-clocks), whether the notice is owed. Write down the decision and the reason, including a decision **not** to notify.
2. **CERT-In:** send within 6 hours of becoming aware, even if the facts are incomplete; follow up as they firm up.
3. **The Board:** send the intimation at once. Then send the detailed report within 72 hours of becoming aware. Counsel confirms what it must contain under Rule 7. Prepare at least: what happened and why, the timeline, what was done to contain it and to prevent a repeat, what is known about who caused it, and the notices given to the people affected.
4. **The people affected:** send the notice below to each of them, through their account and their registered contact. **Owner:** no tool sends one message to many people today; choose one before launch.
5. **Razorpay:** at once, by its support channel and the account manager, when payments are involved.
6. Record each notice in the decision record and on the breach in Ops (`/breaches/<id>`, Record a notice): time, channel, reference, the text as sent, and who sent it. A Board's extension of the report goes there too, with its reference. The people's notice form starts from the template below.

### The overdue alarm: `brand-<env>-breach-notice-overdue`

- **Means.** A breach's notice (the Board's intimation, its report, or the people's notice) is past its deadline and nothing is recorded for it, neither sent nor not owed. The sweep flags each clock once (B3) and logs `personal-data breach notice overdue` with the breach id, the notice and its deadline only; the alarm counts that line ([observability module](../../infra/terraform/modules/observability/main.tf)).
- **First checks.** Ops `/breaches`: overdue breaches lead the register. On the breach, the clocks table says which notice and by how much.
- **Steps.**
  1. Call counsel and the owner at once; this is part of a SEV1 already.
  2. Sent but not recorded: record it now, with its real time, channel, reference and text.
  3. Not sent: counsel decides today whether it is owed. Send it, or record it as not owed with counsel's reason.
  4. The Board granted more time for the report: record the extension with its reference; the flag clears and the new deadline is watched.
- **Clears** after five minutes with no new flag. The register, not the alarm, says what is still open.
- **Rollback.** A notice is recorded once (`NOTICE_RECORDED` the second time) and steps are appended, never changed (B4). A wrong entry is corrected by a step saying what was wrong; awareness never changes once recorded (B2).

### Notice to affected people

Plain words, no legal terms. Counsel reads it before it goes out.

```text
Subject: About your {Brand} account: a security incident

What happened: On <date> we found that <plain description>. It began on <date> and we stopped
it on <date>.
What data: <the categories, e.g. your name and phone number>. <What was not affected, e.g.
your payments: we never receive card or UPI details>.
What we did: <e.g. closed the gap, signed out every session, informed the authorities>.
What you can do: <e.g. be careful with calls or messages claiming to be from {Brand}. We never
ask for your sign-in code. Sign in again to see your account>.
Questions: our Grievance Officer, <name>, <email>, or <support phone>. See <web>/support#grievance.
```

The Grievance Officer's details come from `support.grievanceOfficer` in `packages/brand-config/src/brand.config.ts` (placeholders until the owner fills them, **Owner**).

## Decision record

One per breach, kept with the incident record. It is the record the Board's report and any later question will rely on.

| Field | Entry |
|---|---|
| Incident id | |
| Became aware: date, time (IST), how, who | |
| Decision makers; counsel consulted (who, when) | |
| Data categories | |
| People affected: kinds and counts | |
| Started; found; contained (times) | |
| Cause, and how sure we are | |
| Is it a personal-data breach? Yes, no or unclear, and why | |
| CERT-In: reportable? Sent when, reference | |
| Board: intimation sent when; detailed report due (aware + 72 h) and sent when | |
| People affected: notified when, how, how many | |
| Razorpay and other providers: told when, by whom | |
| Decisions not to notify, with reasons | |
| Evidence kept (item, location, collected by, when) | |
| Follow-up actions (link to the review) | |

## Logs and retention

**The rules.**
- CERT-In requires logs of ICT systems to be kept for 180 days, in India.
- The privacy notice (`apps/web/src/lib/policies/privacy.tsx`) promises: "Sign-in codes, sessions and access logs: one year, then erased."
- The compliance note (§5.7, DPDP Rule 8(3)) sets one year.

One year covers 180 days, so the promises agree with each other. The infrastructure does not match them yet.

AWS resources stay in `ap-south-1` or `ap-south-2` (the organisation SCP). Sentry is outside India and holds scrubbed errors only, so it is not the log of record.

| Log | Where | Kept today | Needed |
|---|---|---|---|
| Service logs | `/ecs/<env>/<service>`, `/ecs/<env>/tools` | 90 days | One year (at least 180 days): **Owner** |
| WAF logs | `aws-waf-logs-brand-<env>` | 90 days | One year: **Owner** |
| VPC flow logs | `/vpc/brand-<env>/flow` | 30 days | One year: **Owner** |
| ALB access logs | The `brand-<env>-logs` bucket | 365 days | Matches |
| RDS PostgreSQL log | `/aws/rds/instance/brand-<env>/postgresql` | No retention set, so kept forever | One year. Also set `log_parameter_max_length = 0`: slow statements (over 500 ms) are logged with their bind values, which can be personal data. **Owner** |
| CloudTrail | Event history only; no trail in Terraform | 90 days | An organisation trail to S3, kept one year: **Owner** |
| Identity's sign-in codes, sessions, staff sign-ins and audit rows | The identity schema | 366 days, then erased hourly by `services/identity/src/retention.ts` (checklist §4) | Matches |
