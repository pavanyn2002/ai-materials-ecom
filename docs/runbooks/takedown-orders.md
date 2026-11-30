# Takedown orders

What to do when a court, a government agency or a person asks for content on the platform to be removed, and when an order misses its deadline. Severity, contacts and escalation are in [README.md](README.md).

> An engineering reading of the IT Rules 2021, not legal advice. Whether an order is lawful, and what the reply says, is for the Grievance Officer and counsel.

**How it works.** Ops record each order or complaint in the takedown queue with when it reached the platform; its deadline is fixed then (FG-02, [intermediary-takedowns.md](../design/intermediary-takedowns.md)):

| Kind | Deadline from receipt | Rule |
|---|---|---|
| A court order, or a government order (the appropriate Government or its authorised agency) | **36 hours** (`takedowns.deadlines.order_hours`) | IT Rules r.3(1)(d) |
| A person's complaint about content showing their private area, nudity or a sexual act, or impersonating them (morphed images too) | **24 hours** (`takedowns.deadlines.complaint_hours`) | r.3(2)(b) |

Content is removed through the module that owns it: a review or a seller's listing. (Portfolio photos, project galleries and project-thread messages belong to the platform's Projects product, not this one; their kinds are refused here.) What was removed is kept as evidence, never shown, and erased 180 days after the reply (`takedowns.evidence.retain_days`, r.3(1)(g)). Every setting here is marked "CA/lawyer to confirm". An ordinary grievance goes to the support desk instead: acknowledged in 24 hours and resolved in 15 days (r.3(2)(a)).

## Who acts

| Who | Does | Where |
|---|---|---|
| Grievance Officer | Receives orders and complaints (the email on `/support#takedowns`); decides with counsel whether to comply; signs and sends the reply from their own mailbox | Outside the platform; the reply's words are recorded in Ops |
| Nodal officer | The contact for government and police requests; passes each to the Grievance Officer at once | — |
| Support with `takedowns:manage` (and admins) | Records the order, adds content, removes each piece, records the reply | Ops `/takedowns`, `/takedowns/new`, `/takedowns/<id>` |
| Ops with `takedowns:read` | Read the queue and the audit trail | Ops `/takedowns` |
| Counsel | Lawfulness, the reply, producing preserved evidence on a lawful request | — |
| On-call engineer | A removal that fails (`MESSAGES_UNAVAILABLE`, a module down); the breach alarm; producing evidence by order id | `errors core-api` |

Both officers are unnamed today ([README.md](README.md#who-is-on-call)): until they are, the owner receives and decides.

## An order or complaint arrives

**Symptoms.** An email or letter to the Grievance Officer; a police or agency notice; a person reporting an intimate image or an impersonation through support.

**Checks.**
- Which kind it is, and **when it reached us**: the clock starts then, not when it was read.
- What it names: find each piece of content's id on the screen it points at (`rev_…`, `pfi_…`, `prj_…`, `cpi_…`, `cmg_…`).
- Content the platform does not host as user content (the catalogue, CMS pages, Ops' own text, the WhatsApp and SMS inbox) is not in this queue: its owner's own tools remove it.

**Steps.**
1. **Record it at once** (`/takedowns/new`): kind, source, reference, received at (IST), the requester and contact, the details, and the content as ids, one per line, each optionally with how the order names it. A complaint about intimate images is a SEV2 from the start.
2. Tell the Grievance Officer. For a government or court order, the nodal officer and counsel too.
3. **Remove** each piece on the order's page. Content already gone is recorded `not_found`, never an error (T3); a second press records nothing new.
4. Content found later: **add** it to the same order while it is not closed; the deadline does not move (T1).
5. **Record the reply** once nothing waits: `complied`, or `declined` when nothing was removed, with the words sent. This closes the order. The platform sends nothing itself (D6).

**Rollback.**
- A review removed under an order can be written again by its author and waits for moderation; a listing taken down can be unblocked by Ops on the offers screen. Do either only on counsel's word.
- A closed order takes nothing more. A mistake in it is a new order with a note.

## The breach alarm: `brand-<env>-takedown-breached`

**Means.** The sweep found an order still `open` at its deadline and flagged it once (T6). The core-api log line `takedown order breached its deadline` carries the order id, its kind and the deadline only; the alarm counts that line ([observability module](../../infra/terraform/modules/observability/main.tf)).

**First checks.** Ops `/takedowns`: breached orders lead the queue with a "Breached" badge. Which content still waits, and why: nobody acted, or a removal failed.

**Steps.**
1. SEV2 at once, SEV1 for an intimate-image complaint. Call the Grievance Officer and counsel.
2. Act now: late removal is allowed and shows how late.
3. A removal that fails with `MESSAGES_UNAVAILABLE` means Comms is down: [on-call.md](on-call.md#5xx-rate-brand-env-service-5xx-rate). Another module failing: `errors core-api 1h`.
4. Note in the incident why it was late. Counsel decides whether to tell the requester.

**Clears** after five minutes with no new breach. Check the queue, not the alarm.

## A lawful request for the preserved copy

An investigating agency asks for what was removed (r.3(1)(g)). No route serves the evidence (D8). With counsel's written approval and the order's id, an engineer reads `takedown_targets.evidence` for that order and hands it over as counsel directs. Record who read it, when and for whom in the incident. **Owner:** write this step with the lawyer (intermediary-takedowns.md §9).
