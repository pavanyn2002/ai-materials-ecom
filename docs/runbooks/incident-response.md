# Incident response

How to run an incident once it is declared ([README.md](README.md#declare-an-incident)): who does what, the timeline, messages to customers and vendors, the rules for money, and the review afterwards.

## Roles

| Role | Does | Who |
|---|---|---|
| **Incident lead** | Sets and changes the severity; decides; assigns work; keeps the timeline; closes the incident | The on-call person, until they hand over in the timeline |
| **Comms** | Writes customer and vendor messages and the status updates; briefs Support | For SEV1, a second person when there is one; otherwise the lead |
| **Finance** | The second approver for every money action ([money rules](#money-rules)) | Finance on the contact list |
| **Counsel** | Advises on notices to regulators and people ([personal-data-breach.md](personal-data-breach.md)) | Counsel on the contact list |

The lead does not fix things and lead at once during a SEV1 if anyone else can help: hand the fixing to them.

## The timeline

Keep it in the incident record, newest last, with times in IST. Write it as you go, not afterwards.

| Time (IST) | Who | What |
|---|---|---|
| 09:12 | on call | `brand-prod-payments-5xx-rate` fired |
| 09:15 | on call | Declared INC-20270115-1, SEV1; lead: on call |
| 09:20 | lead | `PROVIDER_UNAVAILABLE` on intent creation; Razorpay status page shows an incident |
| 09:25 | comms | Status update 1 sent (template A) |

Record:
- detection, declaration and every change of severity;
- each action, and who took it;
- each decision, and why;
- each message sent, and to whom (as counts and ids);
- each notice to an authority or the aggregator, with its reference;
- when the impact ended, and when the incident closed.

No personal data, tokens or secrets: use ids (`usr_…`, `hold_…`, `po_…`).

## Status updates

| Level | Internal update | Customers and vendors |
|---|---|---|
| SEV1 | Every 30 minutes, even when nothing changed | When the impact is clear, then at each real change and at the end |
| SEV2 | Every 2 hours | Those affected, when it is fixed |
| SEV3 | When it changes | The person affected |

Internal update, one message:

```text
INC-<id> SEV<n> | Impact: <who cannot do what, since when> | Cause: <known: … / not known yet>
Doing: <next steps> | Money: <affected / not affected> | Next update: <hh:mm IST>
```

**Channels.**
- For one person: a reply on their support ticket (Ops `/support/:id`), or a call from Support.
- For many: no status page or broadcast tool exists yet. **Owner:** choose one before launch.

## Messages

Keep them short and plain, with no blame and no guesses about the cause. Never promise a time you do not control.

**A. Service disruption (customers)**

```text
Some of {Brand} is not working right now: <what people cannot do>. We are fixing it and will
update you by <time>. Money you have paid stays with our payment partner, as always.
```

**B. Paid, but not showing yet (customers)**

```text
We can see your payment of ₹<amount> for <what>. It is not showing in your account yet because
<plain reason>. You do not need to pay again. If you were charged twice, the extra payment goes
back to the way you paid, without you asking.
```

The second sentence holds because a duplicate or late payment is refunded automatically (ADR-0010).

**C. Payout delayed (vendors and sellers)**

```text
Your payout of ₹<amount> for <job or order> is delayed because <plain reason>. The amount is
recorded and owed to you. We expect it by <date> and will tell you when it is sent.
```

**D. Resolved**

```text
<What was affected> is working again since <time>. <What we did for anyone affected, if anything>.
If something still looks wrong, reply here or contact support at <support address>.
```

Messages about personal data use the notice in [personal-data-breach.md](personal-data-breach.md#notice-to-affected-people), not these.

## Money rules

Customer money is held by the payment aggregator (Razorpay), never by {Brand} (RBI Payment Aggregator Directions; `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` §2.1). The ledger records money held elsewhere. In an incident these rules hold, whatever the pressure:

1. **Never move money by hand outside the ledger and the aggregator's flows.** That rules out:
   - transfers from the Razorpay dashboard;
   - payments from {Brand}'s bank account to customers, vendors or sellers;
   - marking a payment "paid" or "captured";
   - taking money any other way (bank transfer, cash, a payment link made for the occasion). Offline payments have no place (ops-finance.md Q1);
   - collecting for, or paying, anyone who is not an onboarded sub-merchant (compliance note §2.1, para 13(f)).
2. **Refunds go back to source,** through Ops `/finance/holds/:id`. The aggregator executes them. A disputed hold's refund needs a second Finance person. No store credit or wallet balance, ever (D12).
3. **Freeze before you fix.** To stop money leaving for a job or order in question, dispute the hold (Ops `/finance/holds/:id`). The auto-release then stops, and a dispute wins over a release already due (ADR-0011).
4. **Payouts are retried, not re-sent.** Fix the cause (bank details, the linked account), then retry from Ops `/finance/payouts`. A settled transfer cannot be reversed in R1 (no clawback, ADR-0011); tell Razorpay at once if one went to the wrong party.
5. **Corrections are journal entries.** Use Ops `/finance/entries`: an adjustment, reversal or write-off, approved by a different Finance person. Never update or delete ledger rows; the database refuses (I2).
6. **A write-off** clears one break, for exactly its amount, against an approved write-off entry (ops-finance.md F2). It is for a difference that is understood, not for hiding one.
7. **Reconciliation ends at zero unexplained breaks.** After any incident that touched money:
   - import the settlement reports for the affected days;
   - run reconciliation (Ops `/queues/reconciliation`);
   - explain or write off every break before the incident closes.
8. **Tell Razorpay at once** when customer money may be affected: it is the regulated entity that holds it.
9. **A database restore** loses ledger entries the aggregator already acted on. Follow [restore-pitr.md](../../infra/docs/restore-pitr.md) step 6.
10. **Goodwill** (a payment beyond a refund) is Finance's decision, made through the same screens and recorded on the support ticket.

## Post-incident review

Blameless: describe what people knew and decided at the time, and fix the system that let it happen. Name roles, not people, in the causes.

- **When.** Within 5 working days for SEV1 and SEV2; optional for SEV3.
- **Where.** Next to the incident record (**Owner**).
- **Who.** The lead writes it; everyone involved reads it.
- **Done when.** Every action item is done or deliberately dropped, with the reason.

```markdown
# INC-<id>: <short title>

| Severity | Started | Detected | Resolved | Lead | Written by |
|---|---|---|---|---|---|

## Summary
Three sentences: what broke, who it affected, how it was fixed.

## Impact
Customers and vendors affected (counts); money (holds, refunds and payouts affected, amounts);
personal data (categories and counts, or "none"); how long.

## Timeline
Link to the incident record, plus the key moments.

## What happened
The technical story, step by step.

## Contributing factors
Code, configuration, process and detection gaps. No "human error" as a cause: ask why the
system made the mistake easy.

## What went well, and what was hard

## Detection
How we found out; how we could have found out sooner (an alarm, a check).

## Notices
Data Protection Board, CERT-In, Razorpay, affected people: sent when and with what reference,
or not owed and why.

## Action items
| # | Action | Kind (prevent / detect / respond) | Owner | Due | Ticket |
|---|---|---|---|---|---|
```
