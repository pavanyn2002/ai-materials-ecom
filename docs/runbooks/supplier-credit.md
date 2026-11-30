# Supplier credit

What to do when a supplier's credit to a buying business goes wrong: a statement that does not add up, a buyer blocked or reminded wrongly, a payment to a micro or small supplier past its legal day, or an account that should stop. Severity, contacts and escalation are in [README.md](README.md).

**How it works.** A supplier gives a verified business a limit and days to pay (TD-17, [supplier-credit.md](../design/supplier-credit.md)). The buyer pays the supplier directly; the supplier records each payment in Seller Hub. {Brand} never holds, lends or collects this money (SC1): nothing here moves money at Payments, so the [money rules](incident-response.md#money-rules) are about the book, not a ledger. Each account has an append-only **credit book** with a monthly statement (§12). A supplier with a Udyam number may give at most 45 days with a written agreement, 15 without, and both sides see its unpaid orders with where each stands for the buyer's income tax (FG-03, [msme-payments.md](../design/msme-payments.md)).

## Who acts

| Who | Does | Where |
|---|---|---|
| The supplier (its owners, `org:money:manage`) | Records and reverses payments; sets the limit, days, written agreement and state; approves orders over the limit | Seller Hub › Credit accounts (`/credit-accounts`, `/credit-accounts/<id>`, `/credit-accounts/msme`) |
| The buying business (`org:purchases:*`) | Pays the supplier; accepts the terms; flags a payment "This is not ours" | Web › Purchases › Supplier credit (`/account/purchases/credit`, `…/credit/<account>`, `…/credit/msme`) |
| Support | Answers both sides; reads the account and its statement | Ops order page, "Supplier credit" card; the statement route below |
| Ops with `commerce:manage` | Pauses an account with a reason, and resumes it; never records a payment or changes a limit (D15) | `POST /admin/supplier-credit/:accountId/pause` and `…/resume` (no Ops button yet: **Owner**) |
| On-call engineer | The sweep that stamps due days and sends reminders; a book that disagrees with its entries | `errors core-api` ([on-call.md](on-call.md#set-up)) |
| Counsel and the CA | MSME questions: the Act's days, s.43B(h), interest under s.16 | — |

The platform answers no question of who owes what beyond its record. A dispute about money between the two businesses is theirs; Support says what the record shows.

## A statement does not add up

**Symptoms.**
- The buyer or the supplier says a month's statement is wrong, or its closing balance is not what their books say.
- A ticket quoting a payment the statement does not show.

**Checks.**
1. Read the statement as Ops: `GET /admin/supplier-credit/<sca_…>/statement?month=<yyyy-mm>` (`commerce:read`). Compare its closing balance with "the account's figures now": owed on orders less paid ahead. They must agree to the paisa (CB1).
2. Read the lines. Each shows when it was dated and when it was written:
   - a payment is dated on the day the supplier says it received the money, so one recorded late (up to 400 days back) changes an earlier month;
   - a `given_back` is dated when the refund or lapse reached the book, not when the order was cancelled;
   - money paid ahead lowers the balance, which may go below zero (the supplier owes the buyer).
3. A payment the buyer says is not theirs shows as flagged on the account's page (D10).

**Steps.**
- **A payment recorded wrongly** (wrong amount, day or buyer): the supplier reverses it in Seller Hub with a reason and records it again. Nobody edits a payment or a movement.
- **A flagged payment**: the flag is a note to the supplier, audited; it opens no Ops exception (supplier-credit.md §11). Support asks the supplier to check it and to reverse it if it was wrong.
- **The two figures in check 1 differ**: that is a bug, not a data entry. Declare a SEV2, note the account id and the month, and leave the rows alone: a trigger refuses any change to a movement (CB3).

**Rollback.** A reversal is the only undo of a payment, and it is itself kept. There is nothing to roll back in Payments: no money moved.

## A buyer is blocked, or reminded wrongly

**Symptoms.**
- The web checkout does not offer the supplier's credit and says an order is overdue.
- A reminder for an order the buyer already paid, or for one in dispute.
- No reminders at all from one supplier.

**Checks.**
- The account's orders, their due days and standing (Ops card, or the statement). A due day exists only once the order is delivered in full (D8).
- A disputed order is not due, takes no reminder and does not block (D11).
- The supplier's settings: `commerce.supplier_credit.block_when_overdue` and `…_days`, `…reminders_enabled`, `…reminder_offsets_days` (scope `party:<supplier org>`).
- `errors core-api 24h`, line `materials order sweep failed`: the sweep that stamps due days and sends reminders runs inside Commerce's sweep. Comms' `delivery failed after the last attempt` for the reminder.

**Steps.**
- **Paid but blocked or reminded**: the supplier has not recorded the payment. The buyer asks the supplier to record it; the block lifts on the next checkout. A reminder states the balance when it was sent (SC6), so one sent before the payment was recorded is not wrong.
- **No reminders**: check the switch and the offsets first. A sweep error that repeats is a SEV3 for the engineer: the next run catches up, each offset is sent once.
- **A supplier who wants no block**: its own setting, `block_when_overdue` off.

**Rollback.** Settings are dated values; set the earlier value again.

## A micro or small supplier paid late (MSME, s.43B(h))

**Symptoms.**
- Web or Seller Hub's MSME dues list an order as `late` (past its due day) or `moved` (the financial year it was accepted in ended unpaid).
- A supplier complains it is being paid after 45 days; a buyer's accountant asks what the list means for its income tax.
- An account change refused with `SUPPLIER_CREDIT_MSME_DAYS`.

**No alarm.** FG-03 logs nothing when an MSME due day passes, so no alarm can match it. The signals are the lists and the buyer's reminders (sent `warn_days_before` days before the due day too, MP4). **Owner:** a log line or metric if a missed MSME day should page someone.

**Checks.**
- On the order's entry: the supplier's Udyam number and whether the days were agreed in writing, as they stood when the order was placed (MP2).
- On the account: `writtenAgreement`, days, `msmeMaxDays`.
- The settings `commerce.msme_payments.enabled`, `…max_days_with_agreement` (45) and `…max_days_without_agreement` (15), each marked "CA/lawyer to confirm".

**Steps.**
- The platform does not chase, charge interest or report to anyone (msme-payments.md §1). Support explains the list's words: what is late, and that the deduction moves to the year it is paid.
- The buyer pays the supplier directly; the supplier records it; the order leaves the list.
- **Days refused above the cap**: by design. With a written agreement the supplier ticks it on the account, which is a new terms version the buyer accepts (MP3), and up to 45 days are allowed.
- **A wrong Udyam number** on the supplier's profile: correcting it changes new orders only; each order keeps the number it was placed under.
- Any question about interest (s.16), the MSME-1 return or the buyer's tax: the CA, not Support.

**Rollback.** Turning `commerce.msme_payments.enabled` off stops the caps on new accounts and orders and keeps what is recorded. Do it only on the CA's or lawyer's word; it takes two people to change.

## An account must stop now

**Symptoms.** Suspected fraud (payments recorded that never happened, a buyer running up orders it will not pay), a court or police request, or a supplier asking for help it cannot give itself.

**Steps.**
1. Declare an incident if money or data may be at risk ([README.md](README.md#declare-an-incident)).
2. Ops pause the account with a reason: `POST /admin/supplier-credit/<sca_…>/pause` (`commerce:manage`). No new order is placed on it; what is owed stays owed; the supplier cannot lift Ops' pause.
3. For a party misusing the platform more widely, suspend it in Network (Ops `/queues/network/<orgId>`, decision `suspend`) as for any vendor fraud ([security-incident.md](security-incident.md)).

**Rollback.** `POST /admin/supplier-credit/<sca_…>/resume` with a reason. The pause and the resume are audited.
