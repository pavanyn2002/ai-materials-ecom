# Public site and customer area (Wave 1) — design

|                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**     | v1.0, 2026-10-15: built (slices A to F)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Plan task**  | R1-17                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Inputs**     | PRD §3.1 (cost anxiety: estimators, price guides), §4 (web: public site, customer area, installable PWA), §6.1 (discover, request, consult), §13.1 (principles), §16 (LCP); R1 plan §1 Wave 1, T8, D19, §5.6 (performance budgets), §5.8 (deep links); `docs/design/ui-direction.md`; `content.md` (R1-44), `crm.md` (R1-40), `identity.md` §4.1 (one-time codes), `project-home.md` (R1-23), `quick-jobs.md` (R1-25), `packages.md` (R1-26), `scheduling.md`, `pro-app.md` §9 Q5 (the public profile moves to `web`) |
| **Deployable** | `apps/web` (Next.js 15, port 3000). One line in `apps/pro` (the old profile URL redirects). No new backend route                                                                                                                                                                                                                                                                                                                                                                                                      |

---

## In this product

This note is the customer site's first build, made when the site sold building work. Much of it
belongs to the platform's other product, Projects, and is not part of this product: estimators,
city × service pages, quick-job booking and the job pages (`/estimate`, `/quick-jobs`,
`/account/jobs`), the vendor's public profile (`/pros`) and the project home. The customer site's
table of pages per product (`apps/web/src/lib/edition.ts`, [editions.md](editions.md) §4.4)
answers not found for them.

What stays in this product: the lead form into the CRM (W1, §3), the CMS pages that are not
service pages, the customer area's sign-in, URLs that carry codes (W5), the installable PWA (W6)
and the performance budgets (W7). The store itself is described in
[storefront.md](storefront.md) and [marketplace-orders.md](marketplace-orders.md).

## 1. Purpose and boundary

`web` is where a homeowner finds {Brand}, learns what work costs, asks to be called, books a fixed-price job, and follows a project. R1-44 gave it CMS pages (services, cities, localities, cost and material guides) and attribution; R1-23 gave it the customer area (sign-in with a code, projects, the project home). R1-17 joins them into one site:

- **Lead forms into the CRM** on the homepage, service, city, locality and city × service pages. Each form sends the page's service and city and the visitor's first and last campaign touch (`brand_attr`, content.md C5) to `POST /v1/leads` (crm.md L6).
- **Estimators**: a package's price for a quantity in the visitor's city, from Catalogue's public price preview (`GET /v1/packages/:slug/price`, packages.md §4), on `/estimate` and inside service pages. Total first, the lines and GST on demand (PRD §13.1 rule 2).
- **City × service pages** (`/<city>/<service>`), composed from the city and the service page like R1-44's locality × service pages, so "tiling in Bengaluru" has a page without a hand-written one.
- **Quick-job booking** (R1-25): `/quick-jobs` lists the city's fixed-price jobs; a signed-in customer freezes a package quote, picks a site and a free time, books with an `Idempotency-Key`, and pays on the aggregator's page (the mock locally). `/account/jobs/:id` follows the job: who comes and when, the money held, free cancellation until 4 hours before the start, approve or raise an issue once the work is marked done. `/account/jobs/:id/review` is the review link R1-25's message opens.
- **The vendor's public profile** at `/pros/:slug` (pro-app.md Q5), read from core-api's `GET /v1/public/pros/:slug`; Pro's `/p/:slug` redirects there permanently, and Pro's share link points there.
- **One site frame**: the header names Services, Quick jobs, Estimate and the customer's account; the customer area's header names Projects and Jobs.
- **Installable PWA**: a web manifest, icons and a service worker that keeps only an offline page and the icons.

It does **not**:

- build the blog ("Ideas and finished work" articles and galleries), the CMS admin or anything in `apps/cms` (owner, 2026-10-14). Their R1-44 routes stay as they are;
- store leads, quotes, jobs or reviews: core-api owns them (CRM, Catalogue, quick jobs; reviews are R1-15);
- show materials orders on the project home (R1-11 is in progress; its screens come after it);
- open a real aggregator's checkout: that waits for procurement (§9 Q7).

| #   | Invariant                                                                                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | Every lead form sends consent explicitly ticked by the visitor, the honeypot field, and the attribution cookie's value as it is; `web` never adds personal data to attribution and never says whether a number was known (the API answers 202 either way) |
| W2  | Prices shown are Catalogue's: a preview or a frozen package quote, never computed in `web`. A booked job's money is the job's (Q1 of quick-jobs.md)                                                                                                       |
| W3  | Every price-freeze and booking call carries an `Idempotency-Key` minted when the form is rendered, so a double submit books once; paying needs none, as core-api derives the payment's key from the job                                                   |
| W4  | The customer area and the booking flow render only for a signed-in customer (Identity's session in an httpOnly cookie); after sign-in a visitor returns only to a path inside `/account/`                                                                 |
| W5  | URLs carry codes, never text: notices and errors are looked up from fixed words (R1-23's rule), and a crafted link cannot make a page say something we did not write                                                                                      |
| W6  | The service worker caches no page that holds personal data: only `/offline`, the icons and public build assets (Q10). Every page is rendered per request with its own CSP nonce                                                                           |
| W7  | Key pages meet the plan's budgets on a production build: LCP < 2.5 s on the mobile profile and Lighthouse accessibility ≥ 95; axe finds no serious violation                                                                                              |

## 2. Data model

None: `web` keeps no data of its own. Two cookies, both httpOnly and first-party: `web_session` (R1-23) and `brand_attr` (R1-44). Booking state between steps travels in the URL as ids (`pkq_…`, `adr_…`), each re-read from the API as the customer, so a forged id shows nothing that is not theirs.

## 3. Flows and states

**Lead form.** Fields: name, mobile number, the work (service), PIN code, a message, the consent box; a hidden honeypot (`website`) and hidden service and city when the page knows them (the city only when the visitor chose it: a page that falls back to the launch city sends none, so the CRM does not route the lead by a guess). The server action validates, posts, and returns to the page with `?lead=sent#lead` or `?lead=<error code>#lead`. A bot that fills the honeypot is answered as if it succeeded and nothing is sent.

**Estimate.** A plain `GET` form (works before scripts load): city, package, quantity. The page reads the city's packages (`GET /v1/packages?city=&service=`) and, with a package and a quantity, the preview. The answer is a sentence ("About ₹1,06,200 for 100 sq ft of floor tiling in Bengaluru, GST included"), then the lines and GST in a disclosure, then the next step: book it as a quick job when the package is one, else ask us to call (the lead form, with the service filled in).

**Quick-job booking.**

| Step             | URL                                      | What happens                                                                                                                              |
| ---------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Choose           | `/quick-jobs`, `/quick-jobs/:slug`       | Public. The city's quick-job packages (`quickJobs=true`) with their price and length; a measured package takes a quantity                 |
| Freeze the price | action → `/account/jobs/new?quote=pkq_…` | Signed in (sign-in returns here). `POST /v1/packages/:slug/quotes` with an `Idempotency-Key`; the quote holds its price 15 days           |
| Site             | `/account/jobs/new?quote=…`              | A saved address, or a new one saved with Identity first (as a new project does) → `&address=adr_…`                                        |
| Time             | `/account/jobs/new?quote=…&address=…`    | Free start times for the next 14 days (`GET /v1/quick-jobs/slots`), grouped by day, and a note for the professional                       |
| Book and pay     | action                                   | `POST /v1/quick-jobs` with the form's `Idempotency-Key`; then the checkout: the mock aggregator's page locally, returning to the job page |
| Follow           | `/account/jobs/:id`                      | The job's state in words, its money line (paid in → held → released), the professional once one accepted, proof photos once done          |

The job page's next step by state:

| Job status               | Shown                                                                     | Customer can                                            |
| ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------- |
| `pending_payment`        | "Pay ₹… to confirm the booking"; the time is held for 30 minutes          | pay again (`POST /v1/quick-jobs/:id/pay`)               |
| `paid`                   | "Paid and held. We are confirming a professional"                         | cancel (free until 4 hours before the start)            |
| `assigned`               | "A professional has been asked to confirm"                                | cancel (same rule)                                      |
| `accepted`               | "{Vendor} is coming on {time}"                                            | cancel (same rule)                                      |
| `completed`              | "Check the work and approve": the proof photos, and the auto-release time | approve (releases the money), raise an issue (holds it) |
| `issue`                  | "We are reviewing your issue; the money stays held"                       | —                                                       |
| `approved` / `released`  | "Paid to {vendor}"; a link to the review                                  | review (§9 Q8)                                          |
| `refunding` / `refunded` | "Being refunded" / "Refunded to the way you paid"                         | —                                                       |
| `cancelled`              | "Cancelled" with the reason                                               | book again                                              |

Cancelling after the cutoff is not offered; the page says to call us (quick-jobs.md Q2). The API is the authority: a refusal (`TOO_LATE_TO_CANCEL`, `JOB_INVALID_STATE`, …) comes back as a code and shows fixed words.

## 4. Routes in `web`

| Route                                                                                 | Auth     | Notes                                                                                                         |
| ------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| `/`                                                                                   | public   | Hero with the money line, the lead form ("Tell us about the room") and quick jobs                             |
| `/services/:slug`                                                                     | public   | R1-44's page plus the estimator (the service's packages) and the lead form                                    |
| `/:city`                                                                              | public   | R1-44's page plus the city's services as city × service links and the lead form                               |
| `/:city/:place`                                                                       | public   | A locality (R1-44) if one has the slug, else a city × service page (new); 404 otherwise                       |
| `/:city/:locality/:service`                                                           | public   | R1-44's page plus the lead form                                                                               |
| `/estimate`                                                                           | public   | The estimator for any service; `?city=&service=&package=&quantity=`                                           |
| `/quick-jobs`, `/quick-jobs/:slug`                                                    | public   | §3                                                                                                            |
| `/pros/:slug`                                                                         | public   | The vendor's public profile with `HomeAndConstructionBusiness` structured data (schema.org's type for trades) |
| `/account/jobs`, `/account/jobs/new`, `/account/jobs/:id`, `/account/jobs/:id/review` | customer | §3. The last two are the links in R1-25's messages                                                            |
| `/offline`, `/manifest.webmanifest`, `/sw.js`                                         | public   | PWA                                                                                                           |

Server actions call the APIs as the customer; nothing new in core-api or Identity. `@platform/contracts` gains `pros`, `quick-jobs`, `estimate` and `offline` in `RESERVED_SLUGS`, so the CMS refuses a city with one of those slugs.

## 5. Events

None. `web` publishes no events; analytics events wait for the analytics consent (content.md Q3, R1-47).

## 6. Calls to other modules and providers

| Call                                        | Through                                                                           | Cached                                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| CMS pages, cities, localities               | `cmsReader` (R1-44)                                                               | Data cache, tag per collection                                                           |
| Catalogue services, packages, price preview | `GET /v1/catalogue/services`, `/v1/packages`, `/v1/packages/:slug/price` (public) | Services an hour (as CMS content); package lists five minutes (Q12); previews not cached |
| CRM                                         | `POST /v1/leads` (public)                                                         | —                                                                                        |
| Package quotes, quick jobs                  | core-api as the customer                                                          | Never                                                                                    |
| Addresses, sessions                         | Identity as the customer                                                          | Never                                                                                    |
| Public profile                              | `GET /v1/public/pros/:slug`                                                       | 10 minutes                                                                               |
| Mock aggregator                             | Payments' mock webhook (development only, R1-23)                                  | —                                                                                        |

## 7. Failure modes

| Case                                               | Behaviour                                                                                                                                            |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| core-api down on a public page                     | The page renders its CMS content; the estimator and quick jobs say prices are unavailable and offer the phone number; nothing throws                 |
| CRM refuses or is down                             | The form keeps nothing and says "We could not send that; call us on …" (`lead=failed`); a rate limit says "Too many requests; try again in a minute" |
| Package not offered in the city                    | The estimator says so and offers the lead form                                                                                                       |
| The time is taken between the list and the booking | core-api books the next free professional at that time or answers `SLOT_TAKEN`; the page shows the times again                                       |
| A booking's answer is lost                         | Resubmitting the same form replays the stored answer (same `Idempotency-Key`)                                                                        |
| Payment page closed                                | The job page offers "Pay again" while the job is `pending_payment`; it lapses in 30 minutes and frees the time                                       |
| Signed out mid-flow                                | Sign-in returns to the same step (W4)                                                                                                                |
| A profile slug that is unknown or not verified     | 404                                                                                                                                                  |
| core-api down on a vendor's page                   | The error page: the profile is core-api's data, so there is nothing to render without it (cached profiles are served for ten minutes)                |
| No network (installed app)                         | The service worker shows `/offline` with the phone number                                                                                            |

## 8. Tests

- **Unit** (`apps/web/test`, vitest, 80% threshold over `src/lib` and `src/components`; Next.js glue in `src/app` is excluded as in Pro): lead-form parsing and the honeypot; estimator choices and money sentences; the booking steps (`quote`/`address` from the URL, slot grouping by IST day, the cancellation cutoff, the job's next step for every status); safe return paths; the profile's structured data; the city × service resolver; the PWA manifest; and rendering tests for the R1-23 customer-area components and the new ones.
- **Playwright** (`apps/web/e2e`, Pixel 7 profile, axe on every page, no sideways scroll): (1) a visit to a city page with campaign tags sends a lead that reaches the CRM with its campaign; (2) a quick job booked, paid on the mock aggregator, confirmed by Ops and accepted, completed and approved from the job page, ending on the review link; a second one cancelled before the cutoff; (3) the estimator; (4) the public profile and Pro's redirect; (5) R1-23's project-home flows, unchanged.
- **Lighthouse** (mobile, production build): home, a city × service page, a service page, quick-job booking and the project home.

## 9. Open questions

The owner was not available; each default below is built and can be changed.

| #   | Question                                    | Default built                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | City × service URL                          | **`/<city>/<service>`**, sharing the level with localities: a locality with the slug wins, then a service page. The CMS should refuse a locality slug that equals a service-page slug; that check belongs to `apps/cms` and waits with the CMS work                                                                                                                                                                                                                                         |
| Q2  | Which city the estimator and quick jobs use | **The page's city** on city pages; elsewhere a city picker of the CMS's served cities, defaulting to the launch city **Bengaluru** (`LAUNCH_CITY`, one constant)                                                                                                                                                                                                                                                                                                                            |
| Q3  | Estimators for work without a package       | **Packages only.** A service without a package in the city shows its cost guide link (R1-44) and the lead form; template-priced estimates for custom projects wait for real rate data                                                                                                                                                                                                                                                                                                       |
| Q4  | The visitor's address for rate limits       | **Not forwarded.** core-api's lead limit (10 a minute) and Identity's code limits count per address, and every request from `web` comes from `web`'s server, so in production they limit the whole site, not one visitor. **Owner:** forward the visitor's address in `X-Forwarded-For` from the load balancer, and set Fastify `trustProxy` for the load balancer's and `web`'s addresses in core-api and Identity (infrastructure; R1-52 should load-test it). Locally it does not matter |
| Q5  | Sign-in before booking                      | **Required before choosing a time**: the slot and booking APIs are the customer's. Browsing and pricing need no account                                                                                                                                                                                                                                                                                                                                                                     |
| Q6  | Rescheduling a quick job                    | **Not self-serve** (quick-jobs.md Q3): cancel before the cutoff and book again, or call                                                                                                                                                                                                                                                                                                                                                                                                     |
| Q7  | The aggregator's real checkout              | **Mock only until procurement.** A non-mock checkout shows "Online payment is not available yet; we will call you to pay" (R1-23's behaviour). Razorpay Checkout needs its script origin in the CSP and keys; it comes with the payment provider's procurement                                                                                                                                                                                                                              |
| Q8  | Reviews before R1-15 | Superseded 2026-10-16: `/account/jobs/:id/review` is the review form (`docs/design/reviews.md`) |
| Q9  | Public profiles in the sitemap              | **Not listed** (there is no public list of verified vendors); profiles are linked from shared links. A `GET /v1/public/pros` list for the sitemap is a small core-api addition for later                                                                                                                                                                                                                                                                                                    |
| Q10 | What the PWA keeps offline                  | **Only the offline page, the icons and the public build assets** (`/_next/static/`, at most 60, so the offline page keeps its look); no page holding personal data (W6). The customer area needs a signal                                                                                                                                                                                                                                                                                   |
| Q11 | Package prices shown before a booking       | **Catalogue's figures as they are**: a fixed job's total with GST, measured work per unit **plus GST** (Catalogue gives the per-unit price before GST), and a preview's total with GST. A platform fee, when a fee rule exists, is not in a package quote: the booking says the payment page shows the total, and the job page lists the fee and its GST apart. A quote route that returns the fee would let the booking show it first (core-api, later)                                    |
| Q12 | How fresh price lists are                   | **Five minutes**, served stale while they refresh (Next's data cache). Catalogue does not tell `web` when Ops publish a package; a revalidation call like the CMS's (content.md C4) would make it immediate                                                                                                                                                                                                                                                                                 |

## 10a. As built

- **Routes** are as §4. Server actions live beside their pages (`src/app/actions/lead.ts`, `src/app/account/(signed-in)/jobs/actions.ts`); the rules they use are in `src/lib` (`leads.ts`, `estimate.ts`, `site.ts`, `pros.ts`, `pwa.ts`, `account/jobs.ts`, `account/paths.ts`, `account/forms.ts`, `account/checkout.ts`) and are unit-tested with the components.
- **Coverage.** `vitest.config.ts` measures `src/**` except Next.js glue (everything in `src/app`, and the server-only loaders that only call the APIs), as Pro does; the gate is 80% on lines, branches, functions and statements.
- **After a form.** A server action's redirect drops the URL fragment, so the lead form's answer (`?lead=`) brings its section into view and moves focus to it with a small client component; without scripts the words are still at the form.
- **Playwright** (`apps/web/e2e/public-site.spec.ts`, Pixel 7, axe with reduced motion so text is not read mid-entrance): the lead with its campaign (the test lead is closed as junk afterwards to keep the inbox's first page clear), the estimator and the city × service page, booking through sign-in to the review page, a free cancellation, and the public profile with Pro's redirect. It needs the smoke suite's `smoke-tile-repair` package and the demo vendor; the CMS city and service page are made if missing. API sessions for tests are cached in `.local/e2e-sessions/`.
- **Lighthouse** was run on a production build (`next build`, `next start`) with Lighthouse 12's mobile defaults (simulated slow 4G, Moto G Power), Chrome headless with `--disable-gpu` (without it, headless Chrome on the Windows dev machine held the first paint for a second or more and never painted one page at all, which the simulation charged to the page), median of five runs per page; results are in the R1-17 row of the plan. Two changes brought price pages under the budget:
  - **The rupee sign is in Plex's `latin-ext` file**, so every page with a price fetched it late, from the stylesheet; it is now preloaded with `latin` (two small files).
  - **What is first on screen settles into place instead of fading in from nothing** (`ui-settle`, transform only, for the page head, what follows it and the home hero). Chrome counts an element for LCP only once it is visible, so a fade from opacity 0 made the eyebrow the LCP at its fade-in rather than the first paint.
- **The materials shop (R1-16)** joins this site: `/products`, `/categories/:slug`, `/search`, `/products/:slug`, `/compare`, `/boards` and `/account/boards`, with "Materials" in the header and a materials band on the homepage. Its design, caching and invariants are in `docs/design/storefront.md`; the frame, CSP, consent and Lighthouse rules here apply unchanged. `web` gains `SEARCH_URL` (required) and `WORKERS_URL` (optional, analytics for consenting customers), and the account's privacy page gains the analytics choice.

## 10. Slices

| Slice | Scope                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Test groundwork: R1-23's customer area made testable (logic in `src/lib`, components rendered in tests) so `web` passes its 80% coverage gate |
| B     | Site frame and lead forms into the CRM on every public page; city × service pages; reserved slugs                                             |
| C     | Estimators: `/estimate` and the service-page estimator                                                                                        |
| D     | Quick-job booking, the job page, cancel, approve or raise an issue, the review page; the customer area's Jobs                                 |
| E     | The vendor's public profile on `web`; Pro's redirect and share link                                                                           |
| F     | Installable PWA; Playwright, axe and Lighthouse                                                                                               |
