# Multi-city — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-25: built on `feat/r3-01` (§10); checks green on the VM (realestate-checks-20261025-092346-1e9a482b); the batch gate (all tests, the stack, smoke and e2e) is the lane agent's |
| **Plan task** | R3-01 (`R3_IMPLEMENTATION_PLAN.md` §5, W1, D30) |
| **Inputs** | R3 plan W1, D30; `configuration.md` §10 S4 (R2-75: cities and the issuer as settings); `invoices-and-tax.md` (I1–I5, the issuer at the invoice's date); `pricing.md` and `templates.md` §4 (rate cards per city); `packages.md` K3 (offered in a city); `network.md` (service PIN codes); `identity.md` §3, §4.5 (staff roles, introspection); `content.md` §2 and `public-site.md` (city pages); compliance note §5 (TCS under CGST s.52, GSTR-8) |
| **Deployable** | core-api module `cities` (registry, launch gate, the staff city guard); Identity (staff city scopes on the principal); `@platform/authz` (`cityScopeOf`); Payments (issuer per state, series per registration, GSTR-8 per state); `apps/web` (chooser, city pages); `apps/ops` (cities, staff scopes, GSTR-8 by state) |

---

## 1. Purpose and boundary

{Brand} works in more than one city. A **city** is configuration with data behind it: its state, its service area (PIN prefixes), its launch status, and through its state the platform's own GST registration there. Work and orders in a city are invoiced by the platform's registration in that city's state, TCS is reported in each state's GSTR-8, and Ops staff can be limited to the cities they work in.

The `cities` module owns the registry, which city a place is in, and whether new work may be booked there. **It does not** price anything (rate cards stay Pricing's, packages Catalogue's, both already per city by name since R1), match vendors (Network's service PIN codes), or issue invoices (Payments, which picks the issuing registration from the supply's state). Staff scopes live in Identity with the roles; core-api enforces them on its routes.

| # | Invariant |
|---|---|
| I1 | A city is never removed; its slug and state never change once made |
| I2 | No two cities share a name or a PIN prefix (neither prefix covers the other) |
| I3 | A city goes live only while the platform's GSTIN for its state and that state's own place of business are in force (C5, M1) |
| I4 | No new quick job, project request, checkout or RFQ is taken at a place in a planned or paused city (C4); work already contracted there goes on (its materials, an RFQ's bids) |
| I5 | Every platform invoice for a supply in a state where the platform is registered is issued under that registration, in that registration's own consecutive series per financial year (Rule 46); elsewhere the head office's |
| I6 | Each state's GSTR-8 holds exactly the suppliers registered in it, and its TCS equals the TCS posted for them; the states add up to the month |
| I7 | A staff member scoped to cities never receives from core-api another city's quick jobs, projects (with their milestones, quotes in review, decisions and the exceptions board), materials and seller orders (with the order exceptions), checkouts, RFQs or shipments (returns' pickups and replacements included), by list or by id, reads and actions alike, nor the ratings of one project or quick job there, and never disputes from or links a support ticket to work there; enforced on the API, never only in Ops. **Not scoped (post-v1):** Payments (invoices, refunds, the ledger export, GSTR-8 and the tax CSV), CRM leads, support tickets themselves, warranties and claims, AMC plans and visits, Scheduling's calendars (a booking carries no place), Ops' feedback page and a customer's rating history (`/admin/feedback`, `/admin/customers/:userId/feedback`: ratings across every city, read for support and matching), the audit log (`/admin/audit`: its rows carry no place, and `audit:read` is the auditors' whole-platform read) and a package quote by id (`/admin/catalogue/package-quotes/:id`: a price for a package in a city, with no site or contact); a scoped person who holds those permissions sees them whole |
| I8 | Every change to a city or a staff scope is audited in the same transaction |
| I9 | Nobody changes their own cities; a scoped admin gives only cities within their own, changes only people whose cities are all within their own, and the people they provision work in their cities alone; widening anyone to every city takes two admins (H2), and at least two active admins who work in every city always remain; only staff who work in every city change the registry, settings and definitions (R3-11 ADAPT-3: the settings and Customise registers apply to every city) |

## 2. Data model

**Decisions (C1–C3).**

- **C1. The registry is a core-api table; the GST registrations are settings.** The brief asked not to build a parallel registry where the settings register can carry it. The register carries values per key and scope, with no record type (its `object` type was never built) and no lifecycle; a city is an aggregate with an identity that URLs and staff scopes name (its slug), a service area checked against every other city's, and a launch that is a state transition with a precondition. So the city is a row (`city_registry`). What *is* a dated legal value stays in the register: the platform's GSTIN and place of business per state are `brand.legal.gstin` and `brand.legal.address` **scoped by `state:<code>`** (the default scope stays the head office's), dated and decided by two people like every `brand.legal.*` value since R2-75, and read by Payments at the invoice's instant. The home city (`commerce.cities.home`) and the next-day sample cities stay settings.
- **C2. A city is a slug, a name, a state and a service area.** The slug (`/hyderabad`, a staff scope's key) is lowercase words with hyphens, not a reserved site path. The name is spelled as addresses spell it (the `@platform/contracts/cities` rule), because the rows R1 and R2 wrote (projects, quick jobs, orders, rate cards, package quotes) carry the city as text. The state is a GST state code.
- **C3. A place belongs to the city whose service area holds its PIN code** (the longest prefix wins); where no city's area holds it, to the city of the same name; else to none. The PIN code wins because addresses spell cities many ways ("Secunderabad" is in Hyderabad's 500 area).

**`city_registry`** (core-api, migration 0122; not `cities`, a word other modules use in code, which the module-boundaries test would read as naming the table):

| Column | |
|---|---|
| `slug` | primary key; `^[a-z]+(-[a-z]+)*$`, 2–40 characters |
| `name` | unique (case-insensitive) |
| `state_code` | two digits |
| `status` | `planned` \| `live` \| `paused` (§3) |
| `pincode_prefixes` | text[], at most 50, 3–6 digits each, none covering another city's |
| `version` | optimistic lock for Ops' edits |
| `created_by`, `created_at`, `updated_at`, `launched_at` | `launched_at` set on every launch; a non-planned city has one |

The migration seeds **Bengaluru** (29, live, `560`, `561`, `562`: Bengaluru Urban and Rural; also spelt `Bangalore`), the city R1 and R2 served. A city's `aliases` are other spellings addresses use, matched like its name (M2).

**Before scoping anyone (M2), check that existing work falls in a city:** run, per table, `select city, count(*) from quick_jobs where pincode not like any (array['560%','561%','562%']) and lower(btrim(city)) not in ('bengaluru','bangalore') group by city` (and the same on `projects`, `materials_orders`, `commerce_rfqs`), then add the PIN prefixes or aliases those rows need, or accept that a scoped person will not see them. **Hyderabad** (36, live, `500`) and **Chennai** (33, planned, `600`) are added only by the local seed (`pnpm --filter @svc/core-api seed:cities`, run by `pnpm db:reset`) with **clearly fake test GSTINs** `36AAAAA0000A1Z5` and `33AAAAA0000A1Z5` (D30); it refuses `APP_ENV=production`.

**`staff_cities`** (Identity, migration 0010): `user_id` → `staff`, `city` (a slug), `granted_by`, `granted_at`; primary key (`user_id`, `city`). No rows: every city. A table rather than a column on `staff` for the same reason roles are one: it is a set, granted by someone, read into the principal.

No table holds personal data; the audit rows hold slugs, names, codes and prefixes.

## 3. State machines

**City** (`CITY_MACHINE`):

| From | To | Trigger | Who | Side effects |
|---|---|---|---|---|
| — | planned | Add a city | `cities:manage` | audit `city.created`, event `created` |
| planned | live | Launch | `cities:manage` | refused `CITY_NOT_REGISTERED` (422) unless the GSTIN in force now for its state is that state's (I3); sets `launched_at`; audit `city.launched` |
| live | paused | Pause | `cities:manage` | new work refused there (I4); work already booked runs on; audit `city.paused` |
| paused | live | Resume | `cities:manage` | as launch, audit `city.resumed` |

Name and service-area changes keep the status (`city.updated`). Every change takes the version read (`VERSION_CONFLICT` 409 otherwise); an undeclared move is `INVALID_TRANSITION` (409). Additions and changes take an advisory lock so two never claim one name or prefix.

**C4. The launch gate.** Quick-job booking, a project request and a marketplace checkout resolve the site to a city (C3) before anything is written; a planned city answers `CITY_NOT_LIVE` ("We do not work in Chennai yet."), a paused one "We are not taking new work in Hyderabad for now." A new RFQ is gated the same way. The gate sits where new work is created, not on the site read that procurement, an RFQ's bid acceptance and quotes share: a project contracted before its city paused still buys its materials, and an RFQ made before still takes its bids. A place in no registry city is not refused: the existing rules (vendors' PIN codes, sellers' delivery) decide there (§9 Q2). Installations and AMC visits are follow-ons of work already bought and are not gated.

## 4. API

### 4.1 core-api

| Route | Auth | |
|---|---|---|
| `GET /v1/cities` | public (listed in `public-operations.json`), 240/min, cached 60 s | every city: slug, name, state, status, PIN prefixes; by name |
| `GET /v1/cities/:slug` | public | one city; 404 |
| `GET /admin/cities` | `cities:read`, staff | each city with its readiness: the registration in its state (GSTIN and address, or null), whether a platform rate card names it, how many packages are offered there |
| `POST /admin/cities` | `cities:manage`, staff | add (planned); 422 `VALIDATION_FAILED` (form, reserved slug, a name or prefix clash), 409 `CITY_EXISTS` |
| `PATCH /admin/cities/:slug` | `cities:manage` | name and PIN prefixes, with `version` |
| `POST /admin/cities/:slug/status` | `cities:manage` | `live` (launch, resume) or `paused`, with `version` |

The three changes are refused `SCOPE_WIDER` (403) to a caller scoped to cities, whatever their permissions (I9): moving PIN prefixes would widen their own reach, and launching or pausing acts on a city's work wherever it is. The settings register's and the Customise register's writes (drafting, activating, rejecting, withdrawing or retiring a value or a definition, and the settings wrappers such as Pro's plan, the referral programme, vehicle bands, market-rate settings, plan rules and pack import) are refused the same way (`settingsActorOf`, R3-11 ADAPT-3).

New permissions: `cities:read` (Ops, Finance, admins) and `cities:manage` (admins). A state-scoped GSTIN is refused at drafting unless its first two digits are the state's (`valueScopeProblems`).

**C7. Staff scoped to cities, on the authorization path.** Identity reads a staff member's cities into the principal (`cities`, absent for every city) at introspection; `@platform/authz` exposes `cityScopeOf(principal)` and `inCityScope`. core-api's city guard is a `preHandler` on every route, after authorization: for a scoped staff member it (a) gives the queue routes a SQL condition, so `/admin/quick-jobs`, `/admin/projects` (and its `exceptions` board and `quotes/review`), `/admin/projects/decisions`, `/admin/milestones/issues`, `/admin/materials-orders`, `/admin/seller-orders`, `/admin/rfqs` and `/admin/logistics/shipments` (by the PIN code of the customer's site: a return's pickup PIN code, every other shipment's delivery PIN code) list their cities' rows only, before their limit, and `/admin/seller-orders/exceptions` (built in code) keeps only their cities' orders; and (b) answers **404** for any route under `/admin/quick-jobs/:id`, `/admin/projects/:id` (and `:projectId`), `/admin/materials-orders/:id`, `/admin/seller-orders/:id`, `/admin/checkouts/:id`, `/admin/rfqs/:id`, `/admin/logistics/shipments/:id` (a shipment is where the order it carries is; a return's pickup and its replacement, whose reference is the return, are where the returned order is) or `/admin/feedback/:subjectKind/:subjectId` (a project's or quick job's ratings) whose work is in another city, reads and actions alike, with the owning route's own not-found body (`No such shipment.`), so work elsewhere reads as work that does not exist. Support's `POST /admin/support/tickets/:id/dispute` answers 404 when the linked milestone's project or the quick job is in another city, and `PUT /admin/support/tickets/:id/links` refuses a project, quick job or order there as it refuses one that does not exist (`LINK_NOT_FOUND`, 422); the tickets themselves stay unscoped (I7). Each place is read by the module that owns the row (`projectPlaces`, `commercePlaces` with a return's order, `shipmentPlaces`), never by table name in `app.ts` (M3). Migration 0122 adds `text_pattern_ops` indexes on the PIN codes these conditions read (L3). Unscoped staff, users and services are not affected. A scope change reaches core-api within the introspection cache's 60 seconds, or at the person's next session (a known limit, L2: core-api keeps a principal for up to a minute, so a narrowed person may see the wider queue for that minute).

### 4.2 Identity

`PUT /admin/staff/:userId/cities` (`roles:assign`, staff) takes either `{ cities: [...] }` (1 to 50 slugs; an empty list is refused, never read as every city) or `{ allCities: true }` (H2):

- a list narrows the person at once, audited `staff.cities.changed` with before and after;
- every city takes two admins: the first call records a request (`staff_city_widenings`, audited `staff.cities.widening_requested`) and the person stays scoped; a second admin's call widens them (`staff.cities.widened`, naming the asker); the asker approving is `OWN_REQUEST` (409);
- nobody changes their own cities (`OWN_SCOPE`, 403); an actor who is scoped gives only cities within their own and never every city, and changes only people whose current cities are all within their own: never someone who works in every city, other admins included (`SCOPE_WIDER`, 403);
- narrowing one of the last two active, unscoped holders of `roles:assign` is refused (`LAST_UNSCOPED_ADMIN`, 409), so two admins always remain who can widen anyone (H2);
- the person's cached principal is dropped.

`PUT /admin/staff/:userId/roles` and `POST /admin/staff/:userId/disable` take the same two checks under the same lock: a scoped actor changes the roles of, or disables, only people whose cities are all within their own (`SCOPE_WIDER`, 403), so never grants `admin` to, demotes or disables someone who works in every city, though they may change their own roles; and removing every `roles:assign` role from, or disabling, one of the last two active unscoped holders is `LAST_UNSCOPED_ADMIN` (409) for any actor, since `LAST_ADMIN` counts scoped admins too (H2).

`POST /admin/staff` by a scoped admin gives the new person that admin's cities in the same transaction, audited `staff.cities.changed`; an unscoped admin's new person works in every city, as before. The body is unchanged.

`GET /admin/staff` lists each person's cities, `allCities`, and who asked to widen them. Ops' form chooses "Every city" or "These cities"; these cities with none ticked is refused in the form. Identity checks the slugs' form only: core-api owns the registry, and a slug it does not know narrows the person to nothing there.

### 4.3 Payments

- **C5. The issuing registration.** For a release, Payments reads `brand.legal.*` at the release's instant in the default scope and in `state:<customerStateCode>` (the site's state, which the city's state is). When the state's GSTIN is that state's own, it issues; else the head office's does (an inter-state supply from the head office). A state's registration must have its own address row (M1): one whose address would fall back to the head office's issues nothing (`REGISTRATION_INCOMPLETE`, 503, retried), and core-api refuses to launch its city. The issuer is kept on the invoice (`platform_issuer`, `issuer_gstin`), so a later registration never changes an earlier invoice. Intra-state is decided against the issuing GSTIN's state. A goods invoice's "issued on behalf by" line names the registration in its place of supply the same way; its credit notes copy the invoice's own (M4), whatever registration starts later.
- **Series per registration (Rule 46).** A state registration other than the head office's numbers in a series of its own (`<prefix>@<gstin>`, same prefixes and layout), so each GSTIN's numbers run 1, 2, 3 without gaps; the head office keeps its plain series, so nothing issued before changes. `invoices_issuer_number_uq` was already per GSTIN.
- `GET /v1/invoices?platformGstin=` lists the platform's own invoices under one registration.
- **C6. GSTR-8 per state.** `GET /v1/tax/gstr8?month=&state=` returns the suppliers (each with its `stateCode`) and `states[]`: per supplier state, the platform's GSTIN there (null when not registered), the suppliers, taxable value, TCS reported and TCS posted (postings of TCS lines joined to their release's sub-merchant GSTIN), and `reconciled`. With `state`, one state's return. TCS is posted only by releases, so the states add up to the month.

### 4.4 Apps

- **Web:** the city chooser (`/cities`, linked from the header with the visitor's city) lists live cities and those coming soon; choosing one keeps it in the place cookie and opens its page. City pages (`/<slug>`) are **generated from the registry**: status (we work here, coming soon, paused), the services with each one's packages priced in that city, the lead form with the city filled in, and LocalBusiness data; a CMS city page of the same slug adds its intro and localities but is no longer required. The served cities everywhere on the site (estimator, buy box, quick jobs) are the registry's live cities, with the CMS and then the home city as fall-backs when core-api cannot answer. The sitemap lists every live registry city (and the CMS's own served cities). The header shows the visitor's city (from the place cookie, no call) linking to the chooser.
- **Ops:** Settings › Cities (`/admin/cities`): the registry with each city's readiness, add, edit the service area, launch, pause, resume; the GSTIN itself is set in Settings › Brand › Legal entity with scope `state:<code>`. Staff and roles gains each person's cities. Finance › Tax shows GSTR-8 by state with each state's registration.

## 5. Events

`cities.city.changed.v1` (`@platform/contracts` config events): `slug`, `stateCode`, `status`, `change` (`created`, `updated`, `launched`, `paused`, `resumed`), `version`. No GSTIN, no personal data. Nothing consumes it yet; it is for the KPIs per city and a later push revalidation of the site (the site's pages cache for 60 seconds meanwhile). Changes of a registration are the existing `config.setting.activated.v1`.

## 6. Calls to other modules and providers

- core-api `cities` reads the settings register in-process (`brand.legal.gstin` and `.address` at `state:<code>`) and, for the readiness view, Pricing's platform rate cards and Catalogue's offered packages through ports wired in `app.ts`. Projects and Commerce call its gate through an optional port (`takesWork`). The guard reads each guarded row's city and PIN code by id.
- Payments reads the register through core-api's `GET /internal/settings/values` with `scope` (already supported); its reader caches per key, minute and scope.
- No provider.

## 7. Failure modes

- **Settings unreadable** (Payments): the release or goods invoice fails closed and is retried, as before (no guessed issuer).
- **A state registration ends or changes:** invoices from its start date use the new value; earlier ones keep theirs (they store it). A city whose registration ends stays live (the gate checks at launch); Finance sees the state's `platformGstin` null in GSTR-8 and the readiness view shows no registration (§9 Q4).
- **Concurrent edits:** the advisory lock serialises additions and changes; the version refuses a stale edit; a launch and a pause racing on one row serialise on its row lock and the version.
- **A scoped staff member's queue** costs one registry read per request (a handful of rows).
- **A city renamed:** rows written before keep the old spelling; places still resolve by PIN prefix first, so a rename with a service area loses nothing (§9 Q3).

## 8. Tests

- `services/core-api/test/cities.test.ts`: the rules (C3 placing, prefixes, the machine, the gate); the registry (add, launch refused without a registration then allowed, pause, resume, versions, audit, events, the public and Ops reads, clashes and reserved slugs, `cities:manage`); a state GSTIN for the wrong state refused; the launch gate on quick jobs, projects and a marketplace checkout; **a Hyderabad quick job from booking to its release, whose breakdown names Telangana (36) as the place of supply**; Hyderabad Ops' quick-job queue holding only Hyderabad's job, Bengaluru's 404 by id and on an action; projects and materials orders by list and id. `commerce-rules.test.ts`: a marketplace order's release names the site's state.
- `services/payments/test/multi-city.test.ts`: a Hyderabad job's commission, platform-fee and 9(5) invoices issued by the Telangana registration with its address, CGST and SGST for a Telangana customer, IGST on commission to a Karnataka vendor; the head office where there is no registration; a registration starting later leaves earlier invoices alone; **property: whatever the order of states, each registration's numbers per kind are 1..n**; GSTR-8 per state with the registration, the states summing to the month, each reconciled with the postings.
- `services/identity/test/staff-cities.test.ts`: scopes set, audited, read into the principal, cleared; only `roles:assign`; slug form; a scoped admin's new person gets that admin's cities; a scoped admin cannot narrow, demote, promote or disable anyone wider than them; the last two unscoped admins stay unscoped admins, neither narrowed, demoted nor disabled.
- Security review (R3-11): `cities.test.ts`: a Bengaluru-scoped admin with `cities:manage` cannot change, launch, pause or add cities; a return's pickup from a Hyderabad order to a Bengaluru seller is Hyderabad's, by id (404 with the route's own body for Bengaluru) and in the list; a Hyderabad project's ratings are not found for Bengaluru staff. `support.test.ts`: a Bengaluru support person cannot dispute from, or link a ticket to, a Hyderabad project.
- `packages/authz/test/city-scope.test.ts`: `cityScopeOf` and `inCityScope`.
- Playwright: web `cities.spec.ts` (the chooser from the header, choosing Hyderabad keeps it and opens its generated page, Chennai's coming-soon page with its lead form, a city nobody knows is a 404); Ops `cities.spec.ts` (the registry's readiness, pause and resume, the admin limited to Hyderabad sees no Bengaluru quick job by list or id, GSTR-8 by state).
- Smoke (`scripts/smoke-quick-jobs.ts` `smokeSecondCity`, run by `pnpm smoke` on the stack): a Hyderabad quick job from booking to release across core-api and Payments, whose commission invoice is issued by the seeded Telangana GSTIN and the vendor's own invoice names Telangana as the place of supply; a booking in planned Chennai is refused. The demo vendor serves 500032 for it.
- Unit: web `city-registry.test.ts` and the header's city in `site.test.tsx`; Ops `cities.test.ts` and GSTR-8's state column in `tax.test.ts`.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 (owner, D30) | Which cities next, and the platform's GSTINs there | Hyderabad and Chennai seeded locally with fake GSTINs; **the owner registers the real GSTINs** (Settings › Brand › Legal entity, scope `state:<code>`, two people) before launching any city in production |
| Q2 | Refuse work at places in no registry city? | No: Network's PIN codes and sellers' delivery decide there, as in R1/R2. Strict refusal is a later switch |
| Q3 | Renaming a city | Allowed; rows keep the spelling they were written with, places resolve by PIN prefix first |
| Q4 | A registration ending while its city is live | Not blocked; shown in the readiness view and GSTR-8. A pause is Ops' call |
| Q5 (CA) | TCS registration | GSTR-8 per state carries the platform's GSTIN in that state from `brand.legal.gstin`. If the CA confirms a separate TCS registration (GST REG-07) per state, a `brand.legal.tcs_gstin` scoped by state replaces it in the report only |
| Q6 | Other queues to scope | Payments, CRM leads, support tickets, warranties and claims, AMC, Scheduling's calendars, Ops' feedback page and rating history, the audit log and package quotes are not city-scoped (I7); scoped staff who hold those permissions see them whole. Post-v1 |

**Owner follow-ups.** Register the real GSTINs (and the place of business per state) before launching a city; CA review of the per-state issuing and TCS reading (Q5); in each environment, Ops admins hold `cities:manage` through the admin role (no Terraform change).

**Decisions taken unattended.** C1 (table for cities, settings for registrations); C3 (PIN prefix before name); C4 (no refusal outside every city; installations and AMC not gated); C5 (the site's state picks the registration; head office fallback; series per registration with an `@<gstin>` key); C6 (supplier's state for GSTR-8); C7 (404 for other cities' work; queues filtered in SQL); Bengaluru seeded in the migration, other cities only by the local seed.

## 10. Built

Built 2026-10-25 on `feat/r3-01` (from `batch/realestate-2026-10-24d`):

- **core-api:** module `cities` (`rules.ts`, `schema.ts`, `service.ts`, `guard.ts`, `routes.ts`), migration 0122 (`city_registry`, Bengaluru seeded); the guard and the queue filters wired in `app.ts` and the quick-job, project, materials-order, seller-order and RFQ lists; the launch gate in quick-job booking, project requests and checkout; `brand.legal.gstin` and `.address` scoped by `state`, with a state GSTIN checked against its state; event `cities.city.changed.v1`; `pnpm seed:cities` (run by `pnpm db:reset`).
- **Identity:** migration 0010 (`staff_cities`, `staff_city_widenings`), `PUT /admin/staff/:userId/cities`, the scope in introspection; `cities:read` for Ops and Finance, `cities:manage` for admins. **`@platform/authz`:** `cityScopeOf`, `inCityScope`, the staff principal's `cities`.
- **Payments:** the issuing registration per state with its own series, the goods invoice's issuer by place of supply, `platformGstin` on the invoice list, GSTR-8 per state. No migration (the reserved 0027 is unused; core-api's 0122 and Identity's 0010 are used; Comms' 0010 is unused).
- **Apps:** web `/cities`, the header's city, registry-generated city pages, served cities and the sitemap from the registry; Ops `/admin/cities`, cities per staff member, GSTR-8 by state with its CSV.
- **Review fixes (2026-10-25):** H1 the gate moved from the shared site read to new checkouts and RFQs; H2 explicit every-city with two admins, no own changes, no wider grants; H3 the remaining project, commerce and logistics queues and shipments by id; M1 a state's own address before launch and issuing; M2 Bengaluru's 561 and 562 and the `Bangalore` spelling; M3 places read by their modules; M4 credit notes keep their invoice's issuer; L1 the Ops message; L3 PIN indexes; L4 coming-soon city pages are `noindex`.
- **Security review fixes (2026-10-26, R3-11):** returns' pickups and replacements placed by the returned order (by id) and by the site's PIN code (the list); the registry closed to scoped staff; a scoped admin's new staff scoped to that admin's cities; scoped admins change only people within their cities, and two unscoped admins always remain; support disputes and links checked against the linked work's city; a project's or quick job's ratings scoped; the guard's 404 reads as the owning route's.
- **Not built:** city scopes on Payments, CRM, support, warranties, AMC and calendars (I7, Q6); a consumer of `cities.city.changed.v1`; a separate TCS registration key (Q5).
