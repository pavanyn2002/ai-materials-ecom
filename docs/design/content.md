# Content and SEO — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-14: built. Slice A: the CMS (`apps/cms`). Slice B: content pages in `web` and attribution (`@platform/attribution`) |
| **Plan task** | R1-44 |
| **Inputs** | PRD §1 (content brings customers in), §3 (marketing attribution), §9 (Ops content publishing), §17 (headless CMS); R1 plan T8, T10, D16, §5.6 (LCP budget), §5.9 (DPDP); ADR-0006 (staff sign-in), ADR-0016 (analytics); `docs/design/catalogue.md` (categories, collections); `docs/design/trade-events.md` (the `events` collection); `docs/design/ui-direction.md` |
| **Deployable** | New app `apps/cms` (Payload CMS 3: admin UI and content API), with its own Postgres schema `cms`. Pages render in `apps/web`. A small attribution package, `@platform/attribution` |

---

## 1. Purpose and boundary

The CMS is where Ops writes the pages that bring customers in: city and locality pages, material guides, ideas articles, trade events, and the homepage. `web` renders them on the server, cached, with structured data and sitemaps. Attribution records where each visitor came from (UTM tags, click ids, referrer, landing page), so a lead (R1-40) and the analytics events carry its campaign.

It does **not**:
- hold facts that other modules own. Products, categories and collections stay in Catalogue; a page **refers** to them by code or slug and `web` reads the live data;
- store leads (CRM, R1-40) or sign customers in (Identity);
- build the rest of `web` (R1-17): the shop and the customer area.

| # | Invariant |
|---|---|
| C1 | Only published content reaches `web`. Drafts are seen only in the CMS preview, behind a staff sign-in |
| C2 | A slug change keeps the old URL working: the CMS writes a permanent redirect, so search rankings survive |
| C4 | Every published page renders valid structured data for its type and appears in the sitemap; unpublishing removes it from both and `web`'s cache within a minute |
| C5 | Attribution holds no personal data: campaign tags, click ids, referrer host and landing path only. It travels with the lead and with analytics events, never into the CMS |
| C6 | Editors sign in as staff through Identity (ADR-0006); the CMS keeps no passwords of its own (§9 Q2). Each request's staff session is checked with Identity's `/admin/me`, cached for 30 seconds, so a revoked session stops working within half a minute. Staff need `content:edit` to enter and `content:publish` to make a version live; both go to the ops and admin roles |

## 2. Data model (Payload collections, schema `cms`)

Payload creates and migrates its own tables (`payload migrate`), in the `cms` schema with its own role, as each R0 service has (ADR-0003). Every collection has drafts and versions, so a published page changes only when an editor publishes again.

| Collection | Main fields | URL in `web` |
|---|---|---|
| `cities` | name, slug, state, intro, served (bool) | `/<city>` |
| `localities` | city, name, slug, pincodes, intro | `/<city>/<locality>` |
| `material-guides` | title, catalogue category slug, body, featured product slugs | `/guides/<slug>` |
| `articles` (ideas) | title, cover image, body, rooms, styles, tags, author | `/ideas/<slug>` |
| `redirects` | from, to, kind (301); written by a slug-change hook (C2) | — |
| `media` | images uploaded in the CMS, stored in S3 (LocalStack locally) under `public/cms/`, resized with `sharp` (which drops EXIF) | — |
| `events` (trade events, R2-63) | see [trade-events.md](trade-events.md) | `/trade/events/<slug>` |
| global `homepage` | hero, featured catalogue collections, featured articles | `/` |

The other product's collections (service pages, cost guides, galleries, courses) stay registered and keep their tables, but are hidden from editors in this product (`COLLECTION_PARTS` in `apps/cms/src/build-config.ts`; editions.md §4.4, E3).

Every page has SEO fields from `@payloadcms/plugin-seo` (title, description, image). City and locality pages are hand-written once per place; the site composes the rest from live data.

## 3. State machines

Each collection uses Payload's draft and publish states: `draft` → `published` → (`draft` on unpublish). Publishing runs these hooks:
- the slug-change redirect (C2);
- the revalidation call to `web` (C4).

A failed hook fails the publish with its reason shown to the editor. Payload checks field rules (slug format, reserved city slugs, pincodes, cost ranges) when a version is published; drafts may be incomplete, as in Catalogue.

**Running it.** `apps/cms` is a Next 16 app (port 3004 locally) with the Payload admin at `/admin`, the REST API at `/api`, and `/auth/start`, `/auth/callback` and `/auth/signout` for staff sign-in. A request proxy sends visitors without a session to sign-in and refuses a cookie-carrying write from another origin. Payload owns its tables in schema `cms` and migrates them with `pnpm --filter @app/cms migrate`, which `db:reset` runs; `migrate:create` tidies each generated migration for the workspace's strict TypeScript.

## 4. API

- **Content API** (Payload REST): `GET /api/<collection>?where[slug][equals]=…&depth=1`. `web` calls it server-side without credentials: anyone may read published documents and nothing else (C1), and fields marked for editors are readable by editors only. No API key is needed.
- **Revalidation** (`web`): `POST /api/revalidate` with a shared secret, called by the CMS publish hook. It refreshes the page's cache tag and the sitemap.
- **Sitemaps and robots** (`web`): `/sitemap.xml` (published CMS pages, and the city and locality pages of served cities; products and collections join with the storefront in R1-16), `/robots.txt` (crawling allowed in production only). Both render per request from cached CMS reads.
- **Caching** (`web`): pages render per request, so each carries its own CSP nonce (R0-15). What they read from the CMS sits in Next's data cache under the collection's tag (`cms:<collection>`) for up to an hour, and the CMS's revalidation call drops it at once. A redirect lookup uses the moved collection's tag, so it refreshes when the page moves. Catalogue's live lists are cached for an hour.
- **Rich text** is rendered from Lexical JSON as React elements, never as HTML strings; links keep only `http`, `https`, `mailto`, `tel` and site-relative URLs.
- **Structured data** (`web`, JSON-LD): `Article` on ideas and guides, `BreadcrumbList` everywhere, and `LocalBusiness` on city pages. A unit test validates each against the schema.org shapes the search engines document.
- **Attribution** (`@platform/attribution`, used by `web`): the middleware reads `utm_*`, the click ids (`gclid`, `gbraid`, `wbraid`, `fbclid`, `msclkid`) and an outside referrer, and keeps a first touch and a last crediting touch in one httpOnly, first-party cookie (`brand_attr`, 90 days, under 2 KB). A direct visit or a move within the site credits nobody. Source and medium are inferred from click ids and referrers (organic search, social, referral) when there are no tags. Tags that look like an email or a phone number are dropped. Lead forms (R1-17, R1-40) read the cookie and send it with the lead; analytics events take `attributionProps()`, flat scalar props, so ADR-0016's envelope needs no change.

## 5. Events

None published or consumed in R1-44. Publishing calls `web` directly (§4); search does not index CMS pages in R1.

## 6. Calls to other modules and providers

- **core-api, Catalogue** (public routes): categories for material guides, collections for the homepage. Read when the page renders, cached with the page.
- **Identity**: staff sign-in for the CMS admin (§9 Q2).
- **S3**: CMS images, through `@payloadcms/storage-s3`.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| CMS down | `web` serves cached pages (stale-while-revalidate); new pages wait. No customer flow depends on the CMS |
| Revalidation call fails | The publish succeeds and the CMS retries; the page's cache also expires on its own after 1 hour (C4 within an hour in the worst case, alarmed) |
| Two editors edit one page | Payload's document lock warns the second editor; versions keep both |
| Slug clash | Payload's unique index refuses the save |

## 8. Tests

- CMS: hook unit tests (redirect on slug change, revalidation retry); an integration test that boots Payload on a test Postgres and publishes a page.
- `web`: rendering tests for each page type (published shown, draft 404), JSON-LD validation per type, the sitemap including and dropping pages, and cache revalidation.
- Attribution: unit tests for first-touch and last-touch, cookie size, PII stripping (an email in a UTM value is dropped).
- The plan's verify, end to end on the local stack: publish a page in the CMS → it renders in `web` with valid structured data and a cache hit on the second request; a visit with UTM tags carries the campaign into the lead payload and the analytics event. The CRM end of that lead is verified in R1-40.

## 9. Decisions (owner accepted the defaults, 2026-10-14)

| # | Question | Decision |
|---|---|---|
| Q1 | **Next.js version for the CMS.** Payload 3.90 supports Next 15.4.11+ (the last 15.4 release) or 16.3+, not 15.5 (what `ops` uses, T8) | **`apps/cms` on Next 16** as its own deployable; `web` and `ops` stay on 15.5 per T8 and move to 16 together later. Pinning 15.4.11 would put the CMS on a line that gets no more releases |
| Q2 | **How editors sign in** | **Staff SSO through Identity**: a Payload auth strategy that accepts an Identity staff session and maps new permissions `content:edit` and `content:publish` (ops and admin roles). No CMS passwords (C6). Payload's own email-and-password login stays disabled |
| Q3 | **Attribution cookie and DPDP** | **Set before consent**, because it holds no personal data (C5) and drives lead routing. The cookie notice (R1-47) names it. If the legal review (R1-47) says otherwise, attribution waits for the analytics consent |
