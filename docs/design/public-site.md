# Public site and customer area (Wave 1) — design

|                |                                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**     | v1.0, 2026-10-15: built (slices A to F). Cut to this product's parts on 2026-12-01                                                                                  |
| **Plan task**  | R1-17                                                                                                                                                                |
| **Inputs**     | PRD §4 (web: public site, customer area, installable PWA), §13.1 (principles), §16 (LCP); R1 plan §1 Wave 1, T8, D19, §5.6 (performance budgets), §5.8 (deep links); `docs/design/ui-direction.md`; `content.md` (R1-44), `crm.md` (R1-40), `identity.md` §4.1 (one-time codes) |
| **Deployable** | `apps/web` (Next.js 15, port 3000). No new backend route                                                                                                             |

---

## In this product

This note is the customer site's first build, made when the site also sold building work. That
part belongs to the platform's other product, Projects, and is not part of this product:
estimators, city × service pages, quick-job booking and the job pages, the vendor's public profile
and the project home. Its pages are not in this tree, and the customer site's table of pages per
product (`apps/web/src/lib/edition.ts`, [editions.md](editions.md) §4.4) answers not found for
their paths. This note keeps only what stays here.

The store itself is described in [storefront.md](storefront.md) and
[marketplace-orders.md](marketplace-orders.md).

## 1. Purpose and boundary

R1-44 gave `web` CMS pages and attribution; R1-23 gave it the customer area (sign-in with a code).
R1-17 joins them into one site:

- **Lead forms into the CRM** on the homepage and the CMS pages. Each form sends the city
  when the page knows it and the visitor's first and last campaign touch (`brand_attr`, content.md C5)
  to `POST /v1/leads` (crm.md L6).
- **One site frame**: one header, footer and account strip across the public pages and the
  customer area.
- **Installable PWA**: a web manifest, icons and a service worker that keeps only an offline page
  and the icons.

It does **not** build the blog, the CMS admin or anything in `apps/cms` (owner, 2026-10-14), and
it stores no leads: core-api's CRM owns them.

| #   | Invariant                                                                                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | Every lead form sends consent explicitly ticked by the visitor, the honeypot field, and the attribution cookie's value as it is; `web` never adds personal data to attribution and never says whether a number was known (the API answers 202 either way) |
| W4  | The customer area renders only for a signed-in customer (Identity's session in an httpOnly cookie); after sign-in a visitor returns only to a path inside `/account/`                                                                                    |
| W5  | URLs carry codes, never text: notices and errors are looked up from fixed words (R1-23's rule), and a crafted link cannot make a page say something we did not write                                                                                      |
| W6  | The service worker caches no page that holds personal data: only `/offline`, the icons and public build assets (Q10). Every page is rendered per request with its own CSP nonce                                                                           |
| W7  | Key pages meet the plan's budgets on a production build: LCP < 2.5 s on the mobile profile and Lighthouse accessibility ≥ 95; axe finds no serious violation                                                                                              |

W2 and W3 were about package prices and quick-job bookings (Projects) and are not part of this
product.

## 2. Data model

None: `web` keeps no data of its own. Two cookies, both httpOnly and first-party: `web_session`
(R1-23) and `brand_attr` (R1-44).

## 3. Flows and states

**Lead form.** Fields: name, mobile number, the work asked about (`serviceCode`, optional), PIN
code, a message, the consent box; a hidden honeypot (`website`) and a hidden city when the page
knows it (only when the visitor chose
it: a page that falls back to the launch city sends none, so the CRM does not route the lead by a
guess). The server action validates, posts, and returns to the page with `?lead=sent#lead` or
`?lead=<error code>#lead`. A bot that fills the honeypot is answered as if it succeeded and
nothing is sent.

## 4. Routes in `web`

| Route                                         | Auth   | Notes                               |
| --------------------------------------------- | ------ | ----------------------------------- |
| `/`                                           | public | The homepage, with the lead form    |
| `/offline`, `/manifest.webmanifest`, `/sw.js` | public | PWA                                 |

The CMS pages keep R1-44's routes. Server actions call the APIs as the customer; nothing new in
core-api or Identity.

## 5. Events

None. `web` publishes no events; analytics events wait for the analytics consent (content.md Q3,
R1-47).

## 6. Calls to other modules and providers

| Call                          | Through                    | Cached                         |
| ----------------------------- | -------------------------- | ------------------------------ |
| CMS pages, cities, localities | `cmsReader` (R1-44)        | Data cache, tag per collection |
| CRM                           | `POST /v1/leads` (public)  | —                              |
| Addresses, sessions           | Identity as the customer   | Never                          |

## 7. Failure modes

| Case                       | Behaviour                                                                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| core-api down on a public page | The page renders its CMS content; nothing throws                                                                                                 |
| CRM refuses or is down     | The form keeps nothing and says "We could not send that; call us on …" (`lead=failed`); a rate limit says "Too many requests; try again in a minute" |
| Signed out mid-flow        | Sign-in returns to the same page (W4)                                                                                                                |
| No network (installed app) | The service worker shows `/offline` with the phone number                                                                                            |

## 8. Tests

- **Unit** (`apps/web/test`, vitest, 80% threshold over `src/lib` and `src/components`; Next.js
  glue in `src/app` is excluded): lead-form parsing and the honeypot; safe return paths; the PWA
  manifest; and rendering tests for the customer-area components.
- **Playwright** (`apps/web/e2e`, Pixel 7 profile, axe on every page, no sideways scroll): the
  public pages and the store's flows.
- **Lighthouse** (mobile, production build): the home page and the store's key pages.

## 9. Open questions

The owner was not available; each default below is built and can be changed.

| #   | Question                              | Default built                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q4  | The visitor's address for rate limits | **Not forwarded.** core-api's lead limit (10 a minute) and Identity's code limits count per address, and every request from `web` comes from `web`'s server, so in production they limit the whole site, not one visitor. **Owner:** forward the visitor's address in `X-Forwarded-For` from the load balancer, and set Fastify `trustProxy` for the load balancer's and `web`'s addresses in core-api and Identity (infrastructure; R1-52 should load-test it). Locally it does not matter |
| Q10 | What the PWA keeps offline            | **Only the offline page, the icons and the public build assets** (`/_next/static/`, at most 60, so the offline page keeps its look); no page holding personal data (W6). The customer area needs a signal                                                                                                                                                                                                                                                                                   |

The other questions of the first build were about estimators, quick jobs and the vendor's public
profile (Projects) and are not part of this product.

## 10a. As built

- **Server actions** live beside their pages (`src/app/actions/lead.ts`); the rules they use are in
  `src/lib` (`leads.ts`, `site.ts`, `pwa.ts`, `account/paths.ts`) and are unit-tested with the
  components.
- **Coverage.** `vitest.config.ts` measures `src/**` except Next.js glue (everything in `src/app`,
  and the server-only loaders that only call the APIs); the gate is 80% on lines, branches,
  functions and statements.
- **After a form.** A server action's redirect drops the URL fragment, so the lead form's answer
  (`?lead=`) brings its section into view and moves focus to it with a small client component;
  without scripts the words are still at the form.
- **Lighthouse** was run on a production build (`next build`, `next start`) with Lighthouse 12's
  mobile defaults (simulated slow 4G, Moto G Power), Chrome headless with `--disable-gpu` (without
  it, headless Chrome on the Windows dev machine held the first paint for a second or more and
  never painted one page at all, which the simulation charged to the page), median of five runs
  per page; results are in the R1-17 row of the plan. Two changes brought price pages under the
  budget:
  - **The rupee sign is in Plex's `latin-ext` file**, so every page with a price fetched it late,
    from the stylesheet; it is now preloaded with `latin` (two small files).
  - **What is first on screen settles into place instead of fading in from nothing**
    (`ui-settle`, transform only, for the page head, what follows it and the home hero). Chrome
    counts an element for LCP only once it is visible, so a fade from opacity 0 made the eyebrow
    the LCP at its fade-in rather than the first paint.
- **The materials shop (R1-16)** joins this site: `/products`, `/categories/:slug`, `/search`,
  `/products/:slug`, `/compare`, `/boards` and `/account/boards`. Its design, caching and
  invariants are in [storefront.md](storefront.md); the frame, CSP, consent and Lighthouse rules
  here apply unchanged. `web` gains `SEARCH_URL` (required) and `WORKERS_URL` (optional, analytics
  for consenting customers), and the account's privacy page gains the analytics choice.

## 10. Slices

| Slice | Scope                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Test groundwork: R1-23's customer area made testable (logic in `src/lib`, components rendered in tests) so `web` passes its 80% coverage gate |
| B     | Site frame and lead forms into the CRM on every public page                                                                                   |
| F     | Installable PWA; Playwright, axe and Lighthouse                                                                                               |

Slices C to E (estimators, quick-job booking, the vendor's public profile) were Projects' and are
not part of this product.
