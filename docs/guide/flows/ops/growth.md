# Win customers and keep them coming

**For:** the sales and marketing team, and admins who set up automations.
**App:** Ops, the operations console for the platform's own team.

This guide covers the growth tools in the console: working enquiries in the lead inbox, reading the
pipeline, running a coupon, setting referral rewards, and building an automation that follows up
leads for you. Automations that change records are switched on by a second admin.

## Before you start

- You are signed in to Ops (see [Sign in and find your way around](sign-in-and-overview.md)).
- Coupons, referrals and automations need the **admin** role, and a second admin to activate an
  automation.

## 1. Work the lead inbox

![The Lead inbox with its views, one open lead, and the form to log a call, referral or walk-in](../../images/ops/growth/01-work-the-lead-inbox.jpg)

Click **Lead inbox** in the menu. Every enquiry from the website, messages, ad forms, calls,
referrals and walk-ins lands here, one lead per phone number, with unanswered leads first. Use the
views **All open**, **Mine**, **Overdue first response** and **Follow-up due**, and the counts at the
top show what is open, overdue and due.

## 2. Log a walk-in and get a summary

![A new walk-in lead's page with a summary marked Drafted by AI and a suggested next step](../../images/ops/growth/02-log-a-walk-in-and-get-a-summary.jpg)

Under **Log a call, referral or walk-in**, choose **How they reached us**, enter the **Phone number**
and, if you have them, the name and city, then click **Log the lead**. If that number already has an
open lead, the visit joins it. On the lead's page, click **Summarise this lead** for a short summary
and a **Next step**. It is marked **Drafted by AI**, so check it against the timeline before you act.
Summaries depend on the AI provider the platform has configured (see
[integrations](../../technical/integrations.md)).

## 3. Qualify the lead and plan the follow-up

![The lead's full page: qualification saved, stage moved to Qualified, a follow-up set, and the timeline](../../images/ops/growth/03-qualify-the-lead-and-plan-the-follow-up.jpg)

Log a call or an **Internal note** under **Log a call or note**. Under **Qualification**, record the
**Budget**, **Timeline to start**, **Property type**, **Services in scope** and a **Brief**, then click
**Save qualification**. Use **Move to** and **Move** to take the lead through its stages, and set
**Follow up at (India time)** with **Set follow-up**. Every step appears on the **Timeline**.

## 4. Read the pipeline

![The Pipeline page counting open leads at each stage from New to Quoted](../../images/ops/growth/04-read-the-pipeline.jpg)

Click **Pipeline** from the lead inbox. It counts the open leads at each stage, from **New** to
**Quoted**, and each stage's share. Click a stage to see its leads in the inbox; closed leads are
under the **won**, **lost** and **junk** links.

## 5. Make a coupon

![The New promotion form filled in for a ten per cent coupon with a cap, dates and a budget](../../images/ops/growth/05-make-a-coupon.jpg)

Open **Promotions** and click **New promotion**. Give it a **Name**, choose the **Kind** (here a
coupon code the customer types in the cart), and fill in the **Coupon code**, the **Discount,
percent** and its cap, the **Starts** and **Ends** dates and the **Budget, rupees** it may spend.
Click **Save as a draft**; nothing is given until you activate it.

## 6. Activate it

![The promotion's page marked Active, with its terms, status buttons and budget](../../images/ops/growth/06-activate-it.jpg)

Click **Activate**. Customers can now use the coupon from its start to its end, within its budget,
and its discount, scope and dates are frozen. You can still **Pause** it, change what is allowed
while it runs, or **End it** for good. The **Budget** panel shows what has been spent and reserved.

## 7. Set the referral rewards

![The Referral programme settings, with what the programme now gives listed on the right](../../images/ops/growth/07-set-the-referral-rewards.jpg)

Open **Referrals**, then **Programme settings**. Change what a customer and the friend they refer
each receive, and the rewards for vendor and trade referrals, then click **Save the programme**.
Each save makes a new version, numbered at the top right (until the first save, the platform's
defaults apply), and referrals already made keep their terms. **What it gives now** says in plain
words what the programme offers.

## 8. Build an automation without code

![The New automation form: a rule that starts when a lead's first response is overdue, with a condition and two actions](../../images/ops/growth/08-build-an-automation-without-code.jpg)

In Settings, open **Automations** and click **New automation**. Name the rule, then choose the
**Event** it starts on (here, **A lead's first response is overdue**), add any conditions under
**Only when (optional)**, and add actions. Here the lead goes round robin to the next of the chosen
agents, and its next follow-up is set two hours later.

## 9. Dry-run it first

![The dry-run result for the last seven days](../../images/ops/growth/09-dry-run-it-first.jpg)

Click **Dry run over the last 7 days**. The dry run replays the last week and says what the rule
would have done, without doing anything. On a new platform no lead has waited too long yet, so here
it says the rule would not have run.

## 10. Save it for a second admin

![The automation's page, Waiting for approval, describing in plain words what it will do](../../images/ops/growth/10-save-it-for-a-second-admin.jpg)

Click **Save automation**. A rule that changes records waits for a second admin and shows **Waiting
for approval**. Its page says in plain words when it starts and what it does, and notes **You
drafted this, so someone else activates it.**

## 11. A second admin activates it

![The same automation, now In force, seen by the second admin, with an empty run log](../../images/ops/growth/11-a-second-admin-activates-it.jpg)

The second admin signs in as themselves, opens the rule, clicks **Activate…** and confirms. The rule
shows **In force**, and from then on its **Run log** lists each time it acted. They can **Retire…**
it later.

## What happens next

New leads are followed up on time, the coupon runs until its end or its budget, and the run log
shows what the automation did.

**Related guides**

- [Look after customers and their data](support-and-trust.md)
- [Change how the platform works](platform-settings.md)
- [Look after the money](money.md)
- [Discover the platform](../web/discover-the-platform.md)
- [The operator guide](../../users/operator.md)
