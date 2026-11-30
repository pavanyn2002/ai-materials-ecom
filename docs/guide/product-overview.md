# Product overview

One platform to buy building materials in Indian cities. Homeowners and trade buyers order from
checked sellers and pay once, with the money held until the goods arrive. Material sellers run
their business on it. The platform team keeps the whole thing honest from one console.

This page is for decision makers: what the product is, who it serves, what it looks like in use,
what makes it strong, and what it takes to go live. Every screenshot here comes from an automated
end-to-end run of the real product. The brand on screen is a placeholder that you replace with
your own.

## The problem, and the answer

Buying materials for a home or a site in an Indian city is hard to trust. Materials come from a
dozen suppliers, each with its own price list, delivery and invoice. Prices are hard to compare,
and a buyer who pays up front has little to hold over a short or damaged delivery. After
delivery, nobody answers the phone about a faulty product. Sellers have their own problems:
patchy demand, late payments and a lot of paperwork.

**The answer.** Customers and trade buyers shop one catalogue, compare sellers' offers, and order
with delivery to site. They pay once for an order that several sellers deliver. The money is held
by a payment aggregator, and each seller is paid only after delivering its part, which leaves time
to report a problem. Tax invoices, returns and warranties sit with the order. Trade buyers get
trade prices, bulk quotes, trade credit and machine hire from the same platform, and a platform
team watches over money, verification and support from one console.

## Who it serves: four apps

One account works across all of them. A person can belong to more than one business and switch
between them.

| App | For | What they do there |
|---|---|---|
| Customer web | Homeowners, guest shoppers, trade buyers | Shop for materials, ask for bulk quotes on a bill of quantities, buy on trade credit, hire machines, keep warranties. Built for phones and installable on the home screen |
| Seller Hub | Material suppliers, dealers, distributors | List products, take and ship orders, bill walk-in customers, offer credit, read payouts |
| Ops console | The platform's own staff | Verify sellers, run the marketplace, handle money, support and compliance, change settings |
| Content editor (CMS) | The platform's content team | Write material guides, trade events and articles for the website |

### Customer web

<img src="images/web/discover-the-platform/01-start-on-the-home-page.jpg" alt="The customer home page on a phone" width="320">

The home page leads into the materials shop: its categories, featured collections and the cities
the platform serves.

### Seller Hub

![Seller Hub's Orders page: an order to accept, with 23 hours 59 minutes left, and the rule that sellers are paid 7 days after delivery](images/seller/seller-sell/01-see-new-orders.jpg)

Sellers see each paid order with the time left to accept it and when they will be paid.

### Ops console

![The Settings area of the Ops console: every setting with its group, the value in force and where it came from](images/ops/platform-settings/01-open-the-settings-console.jpg)

The platform team works from one console. Its Settings area lists everything that can change
without a release.

### Content editor

![The content editor's dashboard, listing the collections an editor can edit](images/cms/publish-content/01-sign-in-to-the-content-editor.jpg)

Editors write the website's material guides and trade events, save drafts and publish without a
developer.

## A tour of the journey

### The supply side: materials, trade credit, machines

Customers and trade buyers shop for materials from checked sellers, with prices that include GST
and one payment across sellers. Designers and contractors buy at trade prices, share priced boards
with clients, and turn a bill of quantities into a cart.

<img src="images/web/buy-on-trade-credit/03-your-credit-line-is-ready.jpg" alt="Trade credit: a credit line from the lending partner, the limit, what is owed and what is left to use" width="320">

A verified business can buy on a lender's credit line. The lender shown is the test stand-in that
ships with this version.

Machine owners list machines for hire in Seller Hub, and customers hire them on the website: see
[Hire out your machines](flows/seller/seller-hire-out-machines.md).

### The platform team's controls

![Finance approvals: a manual adjustment entry waiting for another person, with its debit and credit lines](images/ops/money/05-another-person-approves-it.jpg)

Money corrections need a second person: whoever proposes an entry can never approve it.

The same rule covers tax rule packs, legal settings, configuration imports and new providers. The
[flows](flows/README.md) show every step of these and the other journeys.

## What makes it strong

**Money is handled carefully, and every change is recorded.**

- The platform never holds customer money itself. Payments are collected by an RBI-authorised
  payment aggregator. The platform instructs holds, releases and refunds.
- The ledger cannot be edited. The database refuses unbalanced entries and any change to a posted
  one; corrections are reversals, and manual entries need two people.
- Bank and aggregator statements are matched to the books every day. Any difference waits as a
  break until someone explains it.
- Every change by anyone is written to an audit trail in the same step as the change itself.

**Trust is built on checks and evidence.**

- Sellers are verified before they can sell: PAN and GSTIN checked at the source, a background
  check with consent, and a review by the platform team.
- Deliveries, handovers, claims and messages stay with the order, so a disagreement is settled on
  the record.
- Anything written by AI (summaries, suggested replies, suggested matches for a bill of
  quantities) is labelled, and a person checks it before it is used.

**Configurable without code.**

- The product's name, the apps' names and the brand colour are settings; the website and Seller Hub
  follow within a minute (the staff console takes the new name but keeps its own fixed colours). A colour that would make text hard to read is refused.
- Cities open, pause and resume from the console, and a city cannot open without a GST
  registration in that state.
- Customer web comes in English, Hindi and Kannada. More languages can be added from the
  console with a translation file. The Hindi and Kannada shipped in this version are machine
  drafts that need a professional translator's review before launch.
- Every setting keeps a full history of its values. Printed documents come from editable
  templates. Tax rates arrive as dated rule packs. Automations are built without code and tried
  on a dry run first. A whole configuration can be exported and imported between deployments.

**Built for Indian law.**

- GST, e-commerce TCS and TDS are worked out on the server and kept with each order. Invoices
  follow GST numbering, e-invoices get their IRN through a GST Suvidha Provider, and e-way bill
  rules apply.
- The Digital Personal Data Protection Act: versioned notices and consents, adult-only accounts,
  self-service data download and erasure, a named Grievance Officer, and a breach register with
  the legal notice deadlines.
- Lenders' key facts statements are shown before anyone borrows. Consumer protection rules for
  e-commerce, takedown orders and MSME payment terms each have their own handling.
- Details: [security and compliance](technical/security-and-compliance.md).

**Works where the signal does not.** Seller Hub's shop counter keeps working offline and sends
once the signal returns. Nothing is lost if the app is closed.

**Accessible.** The apps are designed to WCAG 2.1 AA. Every shared component is scanned for
accessibility problems at phone and desktop widths, and several end-to-end suites run the same
checks on real screens.

**Tested end to end.** Every package has an 80% test coverage floor, and a check fails the build
if any route lacks an access rule. Each app has its own end-to-end suite against production
builds. The flows in this guide (23 flows, 180 steps across the four apps) were walked and
captured by an automated end-to-end run, not staged by hand. More in
[development and testing](technical/development-and-testing.md).

## What you get, and what you configure to go live

**What you get:** the four apps and their services; the full source; the infrastructure as code;
the CI/CD pipeline; design notes, runbooks and these guides.

**What you configure.** Each outside service plugs in behind an adapter. This version ships test
stand-ins for most of them, and production will not start while a stand-in is still selected.
That is on purpose: a stand-in must never take a real customer's money or signature.

| Service | In this version |
|---|---|
| Payments (payment aggregator) | A real client for one aggregator, plus a test checkout page |
| GST e-invoicing | A client built to the government API, not yet tried against a provider's sandbox |
| GSTIN lookup, PAN and background checks | Test stand-ins |
| Lenders (trade credit, consumer finance, invoice discounting) | Test stand-ins |
| SMS and WhatsApp (sign-in codes) | Test stand-ins; the first provider any launch needs |
| Email, web push, video calls, AI | Real clients |

Provider by provider, with what each needs: [integrations](technical/integrations.md). Brand,
cities, languages and settings: [configuration](technical/configuration.md).

**Deployment in brief.** The platform runs on AWS in Mumbai (ap-south-1), described entirely in
Terraform: containers on ECS Fargate, PostgreSQL on RDS, queues, encrypted storage and monitoring.
Staging deploys automatically when the checks pass; production deploys by hand with an approval,
and rolls back by itself if a health check fails. Two things to plan for: the production
environment is written but has not been applied yet, and hosting for the customer web,
Seller Hub, the content editor and the search service is yours to choose and add. An external
penetration test before launch is part of acceptance. Details:
[deployment](technical/deployment.md).

## Where to read next

- [User guides](users/README.md): how customers, sellers, operators and content editors use
  the platform, in plain words.
- [Flows](flows/README.md): every journey step by step, with a screenshot of each step.
- [Technical guides](technical/README.md): architecture, configuration, deployment, integrations,
  security and testing.
- [Guide index](README.md).
