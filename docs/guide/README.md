# Product guide

Everything you need to understand, use and run the platform: a marketplace for building materials
in Indian cities. Customers and trade buyers shop the catalogue, compare sellers' offers and order
with delivery to site, with the money held until the goods arrive. Suppliers sell materials and
hire out machines, and the platform team keeps it all safe and running.

<img src="images/web/discover-the-platform/01-start-on-the-home-page.jpg" alt="The platform's home page on a phone" width="320">

## Where to start

| You are... | Read |
|---|---|
| Deciding whether the platform fits your business | The [product overview](product-overview.md) |
| Going to use it every day | Your [user guide](users/README.md), then the [step-by-step flows](flows/README.md) for the jobs you do |
| An engineer who will evaluate, run or extend it | The [technical guide](technical/README.md) |

## User guides

One handbook for each kind of user: what the app is for, how to find your way, and everything you
can do in it.

| Guide | For | App |
|---|---|---|
| [Customer](users/customer.md) | Homeowners and trade buyers | The customer site, on a phone or a computer |
| [Seller](users/seller.md) | Material suppliers and machine owners | Seller Hub |
| [Operator](users/operator.md) | The platform team: verification, the marketplace, money, support, settings | The Ops console |
| [Content editor](users/content-editor.md) | Whoever writes the site's pages and articles | The content editor (CMS) |

## Step-by-step flows

23 flows with 182 steps and 180 screenshots: see the [flows index](flows/README.md).

| App | Flows | Steps |
|---|---|---|
| Customer site | 9 | 65 |
| Seller Hub | 5 | 43 |
| Ops console | 8 | 68 |
| Content editor | 1 | 6 |

## Technical guide

[Architecture](technical/architecture.md), [implementation](technical/implementation.md),
[configuration](technical/configuration.md),
[set up for a new company](technical/new-company.md), [deployment](technical/deployment.md),
[development and testing](technical/development-and-testing.md),
[integrations](technical/integrations.md) and
[security and compliance](technical/security-and-compliance.md).

## About the screenshots

Every screenshot was taken by an automated end-to-end run that walks each flow on the running
platform, the same way a person would: it signs in, fills the forms, presses the buttons and checks
the result before it captures the screen. So each picture shows the product as it really works.

- **Brand.** The screens show a placeholder brand. A deployment sets its own name, logo, colours
  and languages without code: see [configuration](technical/configuration.md#brand-and-theme).
- **Demo data.** The people, businesses, addresses and amounts are made up for the demonstration,
  and the photos are plain test images. The Ops console's footer names the environment it runs
  in, so these screens say "Environment: development".
- **Test providers.** Payments, GST e-invoicing, GSTIN lookup and lenders run against test
  stand-ins in this version, so a few screens show a test payment page or
  a stand-in lender. A deployment switches each one to a real provider by configuration: see
  [integrations](technical/integrations.md).
- **Refreshing them.** Run the gate's `guide` step
  (`GATE_STEPS="stack smoke guide" bash scripts/gate.sh`), which writes every flow's images and
  `guide.json` to `gate-logs/guide/`; review them there (`index.html`) and copy them into
  [`images/`](images/), scaling the phone screenshots to 640 pixels wide. The specs that walk the
  flows are in `apps/<app>/e2e/guide/`; see
  [development and testing](technical/development-and-testing.md).
