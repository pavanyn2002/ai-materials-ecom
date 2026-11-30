# Operator guide: the Ops console

This guide is for **the platform's own team**: the people who check new sellers, run the
materials marketplace, look after the money, answer support, grow the business and keep the
platform's settings right. You use the **Ops console** on a computer.

The console is where the platform keeps its promises to customers:

- every seller is **checked** before it can sell;
- customers' money is **held** until the goods arrive, and the books are matched to the payments
  every day;
- every complaint has a **deadline**, every review is **moderated** fairly, and every change is
  **audited**.

Each section says what a part of the console is for and why it works the way it does. It then
links to a step-by-step page with a screenshot of every step.

> The screenshots come from a demonstration copy of the platform. People, businesses and amounts
> in them are test data, and some labels say "smoke" because they were made by automated test
> runs. Some parts rely on outside providers: the payment aggregator, GST e-invoicing, tax-number checks and lenders. Until a real provider is connected, these run on a
> test stand-in. See [Integrations](../technical/integrations.md) and
> [Configuration](../technical/configuration.md).

## Contents

- [Getting started](#getting-started)
- [Sign in and find your way](#sign-in-and-find-your-way)
- [Verify sellers](#verify-sellers)
- [Money](#money)
- [The marketplace](#the-marketplace)
- [Support and trust](#support-and-trust)
- [Growth](#growth)
- [Platform settings](#platform-settings)
- [Brand, look and languages](#brand-look-and-languages)
- [More the console does](#more-the-console-does)
- [Tips](#tips)
- [Common questions](#common-questions)
- [Where to get help](#where-to-get-help)

## Getting started

### Roles decide what you see

Every staff member has one or more roles. The left menu shows only the modules your roles allow.

| Role | What it covers |
|---|---|
| **admin** | Staff and roles, cities, pricing, promotions, brand and settings, AI assists, templates and providers, plus what the other roles do (except editing statutory tax values). |
| **finance** | Holds and refunds, settling disputes, reconciliation, payouts, set-offs, e-invoices, the ledger and tax values. Finance members are also the second person who activates sensitive settings. |
| **support** | Tickets, warranties, raising disputes, data requests, takedown orders and signing people out. |
| **ops** | Orders, claims and logistics, review moderation, verifying businesses, the catalogue, website content, disputes, the lead inbox, referrals and recording data breaches. |

An admin can also limit a person's queues to the work of certain cities.

### Four eyes on anything sensitive

Many actions need a **second person**. Whoever asks can never approve their own request.

- refunds of disputed holds, and manual journal entries (a second Finance member);
- set-off write-offs;
- rejecting a buyer's claim about a materials order;
- settings changes that touch money, tax, access, personal data or outside systems. This includes
  automations that change records, tax rule packs, configuration imports, languages and webhook
  endpoints.

Items waiting for you appear under **Approvals** (Finance) and **My approvals** (Settings). Your own
open work is under **My tasks**.

### Notifications, theme and language

The console has no notification bell. Your work comes to you through the queues, **My tasks** and
**My approvals**, and a short message confirms each action you take. The **System / Light / Dark**
switch in the top bar sets the theme for your browser. The console itself is in English, whatever
languages customers see.

## Sign in and find your way

Staff sign in with the **company account** their employer already gives them, such as a Google
Workspace or Microsoft account. The console keeps no passwords of its own. Only staff an admin has
added can get in, and two-step verification can be required.

After signing in, you land on the first module your roles allow. The menu on the left has three
groups: **Work**, **Finance** and **Admin**.

![The console after sign-in: the left menu, the search box with its slash shortcut, the theme switch, and the Reconciliation breaks queue](../images/ops/sign-in-and-overview/02-start-from-your-first-module.jpg)

Press **/** anywhere to search. In any queue, **j** and **k** move up and down and **Enter** opens
the selected item.

**Every queue works the same way.**

- The oldest or most urgent item comes first.
- A **View** picker filters the queue, and you can save a view.
- Tick items to work on several at once, or export the view as a CSV file.
- A details pane on the right shows the selected item.

**People and audit.**

- Search finds a business by name, or a person by email or phone. A person's page shows their
  status, devices and contacts, partly hidden. From there you can sign them out everywhere, or
  suspend and reactivate them. Every such action asks first and says exactly what it will do.
- **Staff and roles** is where you tick each staff member's roles. **Roles** lists what every staff
  and business role allows.
- The **audit log** records every change, with who made it and when.

From there, **Marketplace orders** and **Order exceptions** show the shop's orders and the ones
that need someone to act (see [The marketplace](#the-marketplace)).

Step by step: [Sign in and overview](../flows/ops/sign-in-and-overview.md)

## Verify sellers

Every seller that applies to sell on the platform waits in the **network queue** (**Vendors &
sellers** in the menu). Switch the
view between in review, verified, suspended, rejected and drafts, or search by name, GSTIN or PAN.

A business's page shows:

- its application;
- its eligibility (whether anything stops it selling);
- its checks, with the PAN partly hidden;
- any warnings recorded against it.

Approve or reject an application in review. You can also suspend a verified business, or return it
to draft so it can correct its details.

![A verified business's page: the application with PAN and GSTIN verified, eligibility, and the Decide and Issue a warning panels](../images/ops/verify-partners/02-check-an-application-and-decide.jpg)

Record your decision with a note. It is kept with your name.

**Takedown orders.** Court orders and government notices asking for content to be removed are kept
in a register, each with its deadline.

1. Record the order as it arrived: who sent it, its reference, when it was received, and what
   content it names. The deadline runs from the time it was received.
2. Remove each piece of content from the order's page. The page records what was done and when.
3. Record the reply exactly as it was sent, and close the order. Its trail keeps every step for an
   audit.

Step by step: [Verify sellers](../flows/ops/verify-partners.md)

## Money

**Finance** keeps customers' money safe and the books right.

- **Reconciliation breaks.** When a payment and the books disagree, the break waits here, oldest
  first. Write what happened and clear it. Your explanation is audited.
- **Manual entries.** A manual entry corrects the books by hand. Its debits and credits must add up
  to the same amount, or it is refused. It then waits under **Approvals** for a second Finance
  member.
- **Invoice discounting.** Suppliers can ask a partner lender for an advance against a delivered
  invoice. Finance follows every request here, by state and by what was offered.
- **Commission changes.** Commission and platform fees change by adding a new version. Say who it
  applies to and the rate, then **preview** it. The preview shows which checkouts, seller orders and
  releases the change would reach. Contracts already drawn up keep the price they were made with.
- **Credits a seller refused.** When a buyer reports missing goods and the seller refuses the
  credit, Ops decide. Read both sides, write why, and authorise or decline the credit. The order
  keeps a record of the decision.

![Approvals: a manual entry waiting for another person, with its debit and credit lines in the details pane](../images/ops/money/05-another-person-approves-it.jpg)

The person who proposed an entry sees **Waiting for another person**. Someone else in Finance
approves or rejects it.

Step by step: [Money](../flows/ops/money.md)

## The marketplace

The marketplace is the materials shop. Ops keep its catalogue clean and its orders moving.

- **Products and offers.** Search finds a product by its exact SKU. Its page shows the product as
  customers see it, with every seller's offer, price and stock. To take down an offer that breaks
  the rules, give the reason. Customers stop seeing it at once. Restore it when the seller has
  fixed it.
- **Collections.** A **smart collection** fills itself. Choose a category, brands and how many
  products to show, and the shop lists the matching products that are in stock. Tick the category
  pages it should appear on. A collection is a draft until you publish it.
- **The orders board** groups orders that need attention, such as failed deliveries, with what the
  carrier reported.
- **Exceptions.** Every order problem opens an exception. Filter the queue by owner and kind to
  find the ones nobody has taken.
  1. **Take** an exception so everyone knows it is yours.
  2. **Answer** it with the next step and a note of who you called and what was agreed.
  3. **Resolve** it with what shows the problem is fixed. It closes with its full history.
- **Order notes.** An order's page shows its lines, shipments, handovers and exceptions. Add a note
  whenever you speak to the customer or the seller.

![An exception's page with the Answer it dialog: the next step, a note of the call, and an optional due time](../images/ops/marketplace/08-take-it-and-answer-with-the-next-step.jpg)

An answer stops the exception's first deadline. It must still be resolved by its second deadline.

Step by step: [Marketplace](../flows/ops/marketplace.md)

## Support and trust

- **The support desk.** Every ticket waits here, with its reply and resolve deadlines. Views gather
  those due soon, those breached, grievances, disputes and your own. A missed deadline escalates the
  ticket.
- **Log a call.** When a customer calls, log what they said, the kind of request and how they
  reached you. The ticket's deadlines start at once.
- **Summaries and suggested replies.** Ask for a summary of the ticket and a suggested next step.
  It is clearly marked as a draft for you to check. A suggested reply fills the message box. Edit
  it into your own words before you send it. The timeline marks replies that started from a draft.
- **Notes and resolving.** Internal notes stay with the team and are marked as such. To resolve a
  ticket, write the resolution. It is sent to the customer.
- **Review moderation.** New reviews wait here before they are published. The policy is on the
  page: **a low or negative rating is never a reason to reject a review.**
- **Personal-data breaches.** If personal data may have been exposed, record what happened, when you
  became aware of it, and whose data and which kinds were involved. Recording it starts the clocks
  for each notice the law requires: to the Data Protection Board and to each person affected.
  Record the containment, the people affected and each notice with its exact text, then close the
  breach.

![The support desk: tickets soonest deadline first, with counts of breached tickets and open grievances, and Log a ticket](../images/ops/support-and-trust/01-work-the-support-desk.jpg)

**Why drafts are marked.** AI help saves time, but a person is always responsible for what a
customer is told. Marking drafts keeps that visible in the record.

Step by step: [Support and trust](../flows/ops/support-and-trust.md)

## Growth

- **The lead inbox.** Every enquiry lands here, one lead per phone number: the web form, WhatsApp,
  SMS, ad forms, calls, referrals and walk-ins. Unanswered leads come first. The first response is
  due within 15 minutes during business hours. Views show all open leads, your own, those overdue
  for a first response, and follow-ups due.
- **Working a lead.** Log a walk-in or a call. Ask for a summary and a suggested next step (marked
  as a draft). Record the budget, timeline, property and services, move the lead through its
  stages, and set the next follow-up. The **pipeline** counts the leads at each stage.
- **Coupons.** Name the promotion, give the coupon code, the discount and its cap, the dates and the
  budget. It saves as a draft. Once it is active, customers can use it and its terms are fixed. You
  can still pause it.
- **Referrals.** Change what a customer and the friend they refer each receive. Each save makes a
  new version, numbered on the page; until the first save the platform's defaults apply.
- **Automations without code.** Choose the event a rule starts on, the conditions it checks and the
  actions it takes. A **dry run** says what the rule would have done over the last seven days,
  without doing anything. A rule that changes records waits for a second admin to activate it.
  Its run log then shows each time it acted.

![The lead inbox: open, overdue and follow-up counts, a lead with its source and first-response deadline, and the Log a call, referral or walk-in form](../images/ops/growth/01-work-the-lead-inbox.jpg)

Step by step: [Growth](../flows/ops/growth.md)

## Platform settings

**Settings** gathers everything the platform lets you change without code, grouped by area. Each
setting says who decides it and when a change takes effect.

- **Change a setting.** Open it, enter the new value and an optional note. The form only accepts
  values the setting allows.
- **History.** A setting's history lists every value it has had, who set it, when it took effect,
  and the note they left. Values are never overwritten.
- **Cities.** Each city shows whether it is ready: its state's GST registration and its service
  area. Pause a city to stop new work there, and resume it later.
- **Document templates.** Invoices and other documents are printed from templates you can
  edit, in each language the platform offers. Check a template against every rule, and open a
  printed sample, before it is used.
- **Configuration packages.** Export the settings and fields in force as a file, and compare or
  import a file from another copy of the platform. Comparing first shows what would change, and
  stores nothing.
- **Tax rule packs.** When tax rates or limits change, Finance imports them as a rule pack. Each row
  shows the value, the date it applies from, and the notification behind it.
  1. Accept the rows that apply and exclude the rest. Worked examples in the pack must pass.
  2. Whoever reviewed a pack cannot activate it. A second Finance member does that, in their own
     session.
  3. Only the accepted rows take effect, each from its own date.

![The Settings console: every setting with its group, the value in force and where it came from](../images/ops/platform-settings/01-open-the-settings-console.jpg)

**Why settings instead of code?** The rules the platform runs on change often: how long a seller
has to accept an order, when sellers are paid, tax rates. Keeping them as audited settings means
they change safely, the same day, with a record of who changed what and why.

Step by step: [Platform settings](../flows/ops/platform-settings.md)

## Brand, look and languages

- **Name and colour.** The product's name, and the name of Seller Hub, are settings. Pick the
  primary colour with the colour picker. Every app builds its colours from it and keeps text
  readable. Within a minute, the website and Seller Hub show the new name and colour, and the console shows the new name; the console keeps its own fixed colours, so staff
  screens look the same for every brand. No release is needed.
- **Languages.** Add a language. It starts as a draft that customers cannot see.
  1. Export the spreadsheet of every phrase with its English beside it, and have it translated.
  2. **Check** the file. The check shows how much of each app it covers, and any phrase that would
     break.
  3. Import it, and record who reviewed the translation.
  4. Ask for the language to go live. A second admin confirms it, and customers can then choose it.

![A new language, Tamil, as a draft: the translation pack checked, with the coverage it would give each app before you import it](../images/ops/brand-look-and-languages/06-import-the-translations.jpg)

This screenshot was taken after the product had been renamed in the first step of this flow, so
the console shows the new name.

Step by step: [Brand, look and languages](../flows/ops/brand-look-and-languages.md)

## More the console does

The console covers more than the guides above show. These parts have no screenshots in this guide:

- **Work**: bulk quote requests and bids, calendars, seller price lists and stock, data requests
  (customers' downloads and erasures), after-sales warranty claims, shared delivery trips, product
  test certificates, shipments, custom fields, and catalogue upkeep (categories, duplicates,
  imports, product requests and proposals).
- **Finance**: holds, payouts, set-offs (refunds made after a payout, recovered from later payouts),
  tax returns, the government e-invoice queue, and ledger export.
- **Admin**: sponsored ad review, promotions, service deadlines (SLAs), AI assists, configuration,
  and presales settings.
- **Settings**: features, versions, providers and webhook endpoints.

## Tips

- **Work queues from the top.** They are sorted so the most urgent item comes first.
- **Use the keyboard.** Press **/** to search, **j** and **k** to move, and **Enter** to open.
- **Write notes for the next person.** Every note, decision and resolution is kept on the record.
- **Preview before you change prices.** The preview shows exactly what a commission change would
  reach.
- **Dry-run automations.** See what a rule would have done before anyone activates it.

## Common questions

**Why can't I approve my own entry?**
Money and sensitive settings always need a second person. This protects customers and you.

**Why don't I see a module a colleague sees?**
The menu shows only what your roles allow. Ask an admin to change your roles.

**Can I reject a review because it is unfair to a seller?**
Not because of its rating. A low or negative rating is never a reason to reject one. Follow the
policy shown on the moderation page.

**Does a commission change affect signed contracts?**
No. Contracts already drawn up keep the price they were made with.

## Where to get help

- **Roles** shows what each role allows. An admin can change yours under **Staff and roles**.
- **The audit log** shows who changed what, and when.
- For how the platform is built, configured and deployed, see the
  [technical guides](../technical/README.md).
