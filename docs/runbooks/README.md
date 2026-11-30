# Runbooks

What to do when something breaks in production, and who does it (R1-52, FG-30). {Brand} has no ops team yet. The owner runs AWS, deploys and production (R1 plan, "Who does what"), so the owner holds every role below until other people are named.

| Runbook | Use it when |
|---|---|
| [on-call.md](on-call.md) | Daily and weekly checks; an alarm fired; a provider is down |
| [incident-response.md](incident-response.md) | Running an incident from declaration to review; the rules for money |
| [personal-data-breach.md](personal-data-breach.md) | Personal data may have been exposed, lost or changed |
| [security-incident.md](security-incident.md) | A staff account, a secret or a vendor may be compromised; OTP abuse |
| [takedown-orders.md](takedown-orders.md) | A court, a government agency or a person asks for content to be removed; the takedown alarm fired |
| [order-exceptions.md](order-exceptions.md) | A marketplace order is late, undelivered, short, returned or its money does not match |
| [e-invoices.md](e-invoices.md) | A document waits for its IRN or the IRP refused it; an IRN to cancel; a debit note stuck; a seller cannot dispatch |
| [supplier-credit.md](supplier-credit.md) | A credit account's statement, block or reminder is wrong; an MSME supplier paid late; an account must stop |
| [rental-deposits.md](rental-deposits.md) | An equipment hire's deposit is not seen, not refunded, disputed or retained |

The infrastructure runbooks stay in `infra/docs/`:
- [bootstrap.md](../../infra/docs/bootstrap.md): shell set-up and one-off tasks;
- [rotate-secrets.md](../../infra/docs/rotate-secrets.md);
- [restore-pitr.md](../../infra/docs/restore-pitr.md).

## Severity

| Level | Means | Examples |
|---|---|---|
| **SEV1** | Customers' money or data is at risk, or the product is down for everyone | The `trial-balance` alarm; money released, refunded or paid out to the wrong party or for the wrong amount; many Razorpay captures missing from the ledger; personal data exposed, or suspected exposed; sign-in down (no OTP reaches anyone); the site or an API down; Razorpay down, so no one can pay |
| **SEV2** | A part is degraded or late, and there is a workaround | Payouts later than 2 working days after release; a reconciliation break nobody can explain; a DLQ filling; one channel (email, SMS or WhatsApp) failing; a p95 or 5xx alarm on one service; grievances close to their 15 days; a takedown order past its deadline (SEV1 for an intimate-image complaint); a breach notice overdue is part of its SEV1 |
| **SEV3** | One customer, seller or record, with a known cause | One failed payout (a wrong IFSC); one notification failed; a break with a known cause; one support ticket past its deadline |

- A suspected personal-data breach starts at SEV1 until it is assessed. CERT-In's 6-hour clock starts when we notice ([personal-data-breach.md](personal-data-breach.md)).
- When in doubt, pick the higher level. Lowering it later costs nothing.

## Who is on call

**Every role below is unfilled.** Until the owner names a person, the owner holds it. Fill in the name, phone and backup when someone takes a role, and remove "unfilled". Keep phone numbers out of the repository if it is ever shared: write where they are kept instead (**Owner**).

| Role | What they do | Person | Phone | Backup | State |
|---|---|---|---|---|---|
| On-call engineer (incident lead by default) | Acknowledges alarms, leads incidents, runs the playbooks in [on-call.md](on-call.md) | `<name>` | `<phone>` | `<name>` | **Unfilled**: the owner |
| Finance (refunds, write-offs, the second approver) | Every money correction, with a second Finance person (`MAKER_CHECKER`); the e-invoice queue; the reconciliation | `<name>` | `<phone>` | `<name>` | **Unfilled**: the owner |
| Grievance Officer | Grievances (24-hour acknowledgement, 15-day resolution), takedown orders and complaints, the people's breach notices (IT Rules r.3(2); E-Commerce Rules r.4(4)). Named on the site from `brand.grievance_officer.*` (today placeholders, as is `support.grievanceOfficer` in `packages/brand-config/src/brand.config.ts`) | `<name>` | `<phone>` | `<name>` | **Unfilled**: the owner |
| Nodal officer | The contact, resident in India, for compliance and for government and police requests (E-Commerce Rules r.4(1)(b); lawyer to confirm it applies), passing each order to the Grievance Officer | `<name>` | `<phone>` | `<name>` | **Unfilled**: the owner |
| Support lead | Customer and seller messages during an incident | `<name>` | `<phone>` | — | **Unfilled**: the owner |
| Counsel | Breach and regulatory notices; takedown lawfulness | `<name>` | `<phone>` | — | **Unfilled**: the owner |
| Payment aggregator account manager and support | Payment outages, refunds stuck at the provider | `<name>` | `<phone>` | — | **Unfilled**: the owner |
| AWS Support plan and case link | AWS faults | `<plan>` | — | — | **Unfilled**: the owner |

**Alarms.** Every alarm goes to the SNS topic `brand-<env>-alarms` (`infra/terraform/modules/observability/main.tf`). The topic emails the `alarm_emails` addresses and, when they are set, also:
- posts to each of `alarm_https_endpoints`: a paging tool's SNS integration URL, or a relay that posts to a chat channel. The endpoint must confirm the SNS subscription itself; a plain Slack or Teams incoming webhook cannot, so use AWS Chatbot or a small relay. The URL is a secret: pass it as `TF_VAR_alarm_https_endpoints` when applying, never in a tfvars file;
- texts each of `alarm_sms_numbers` (E.164, `+91…`). SMS to Indian numbers needs the AWS account out of the SNS SMS sandbox and a DLT-registered sender and template. A text is short: read the alarm itself with `alarms` ([on-call.md](on-call.md#set-up)).

Both are empty by default, so email alone reaches anyone, and email does not wake anyone. **Owner:** set at least one of them in prod so a SEV1 alarm reaches the on-call engineer's phone, and name the tool here.

**Staff alert lists.** Comms emails three staff lists:
- `FINANCE_ALERT_EMAILS`: reconciliation breaks and claim refunds due;
- `SUPPORT_ALERT_EMAILS`: missed support deadlines;
- `PRESALES_ALERT_EMAILS`: leads past their first-response deadline.

**Owner:** set all three in prod. Terraform sets only the finance list today (`modules/platform/main.tf`).

## Response targets

Defaults until the owner confirms them (**Owner**):

| Level | Acknowledge | First update | Then updates | Hours |
|---|---|---|---|---|
| SEV1 | 15 minutes | 30 minutes | Every 30 minutes | Any hour |
| SEV2 | 1 hour | 2 hours | Every 2 hours | 08:00–22:00 IST |
| SEV3 | Next working day | — | When it changes | Working hours |

## Escalation

1. The on-call person acknowledges and leads.
2. No acknowledgement within the target: call the backup.
3. A money action needs a second Finance person (a disputed refund, a write-off, a reversal): call Finance. Payments refuses the same person as maker and checker (`MAKER_CHECKER`), and an incident does not change that.
4. Personal data, a regulator, the payment aggregator or the press: call the owner and counsel at once.
5. AWS or Razorpay at fault: open a case with them and put the case id in the timeline.

## Declare an incident

Declare when an alarm or a report means real impact on customers or sellers, or when a SEV1 is possible. A false alarm costs a short note; a late declaration costs hours.

1. Pick the severity and an id: `INC-<yyyymmdd>-<n>`.
2. Open the incident record. Where it lives: **Owner** (default: a private GitHub issue labelled `incident`).
   - Never put personal data, tokens or secrets in it.
   - Refer to people and records by id (`usr_…`, `hold_…`, `po_…`, `tkt_…`).
3. Name the incident lead and, for a SEV1, a comms person ([incident-response.md](incident-response.md)).
4. Start the timeline, with times in IST.
5. Follow the alarm's playbook ([on-call.md](on-call.md)) or the breach runbook.

## Close an incident

Close it when the impact has ended and money and messages are checked:
- the alarms are back to OK;
- for anything that touched Payments, a reconciliation run after the fix has zero unexplained breaks;
- the customers and sellers affected got the final message;
- each notice owed ([personal-data-breach.md](personal-data-breach.md)) is sent, or recorded as not owed with the reason.

Hold the review within 5 working days for SEV1 and SEV2 ([incident-response.md](incident-response.md#post-incident-review)).
