# Configuration and the Settings console — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-22: a proposal for the owner; built against the defaults in §9 once confirmed |
| **Plan task** | None yet: proposed as five tasks, one per slice in §10 (R2-72 to R2-76 if added to R2 §6, group 2F) |
| **Inputs** | Owner's instruction, 2026-10-22 (everything a deploying company may change is data, edited in a separate admin panel, with no development work); `../SUITE_CONFIGURABLE_RATES_PROPOSAL.md` (D33, approved 2026-10-12: effective-dated rows, never edited in place, the document's date picks the row, a second person activates, yearly rule packs); `configuration-inventory.md` (the work list: 476 values on the whole platform, 412 in this product); `pricing.md` I4 (append-only, effective-dated rules); `growth.md` (versioned settings pinned by referrals); `ai-gateway.md`; `logistics.md` (holidays, vehicle bands); `compliance.md` K1 (published policies); ADR-0005 (service clients), ADR-0007 (modules), ADR-0015 (Ops shell) |
| **Deployable** | `services/core-api` new module `settings` (migration `0089_settings` or the next free number; the register, the registry, the read API, packs), with `pricing`, `commerce`, `scheduling`, `support`, `crm`, `growth`, `network`, `logistics`, `catalogue`, `boards`, `templates`, `ai`, `media` reading it; `services/payments`, `services/comms`, `services/identity`, `services/search` (read through core-api); `apps/ops` (the Settings console at `/settings`); `apps/web`, `apps/seller`, `apps/cms` (public settings and brand at runtime); `packages/authz` (permissions), `packages/contracts` (clients, the event, `POLICY_FACTS` retired), `packages/brand-config` (becomes the shipped defaults), `packages/design-tokens` (the ramp at runtime); `rule-packs/IN/` (yearly packs) |

---

**In this product.** This note was written for the whole platform; the register, the registry and
the console are shared. The other product's modules (`projects`, `labour`, `design` and the rest,
editions.md §2.2) are not built here, so nothing reads their keys. The work lists below keep the
modules of this product and the shared ones; where a built note named the other product's keys,
they are dropped.

## 1. Purpose and boundary

The product is deployed to other companies. Each must change its own rates, limits, windows, timings, brand and legal details without a release. The `settings` module gives them that:

1. **A typed registry.** Every setting is declared once, in code, by the module that uses it: key, type and unit, the shipped default, validation, whether it is statutory, whether it is dated, who may change it, and help text. The Settings console is generated from the registry, so a new setting needs no UI work.
2. **A register of values.** Values are rows with a scope and a start date, never edited in place (D33).
3. **Activation.** A row that affects money, tax or a published policy becomes active only when a second person activates it.
4. **A cached read.** Modules call `settingAt(key, at, scope)` instead of their constant. Each constant becomes the shipped default, so nothing changes until someone edits.
5. **Yearly rule packs.** Statutory values arrive as a JSON pack that is imported as drafts, reviewed against the active values, and activated by a second person.

It does **not**:
- Own price and content data that already has a home: rate cards and promotions (`pricing`), holidays and parcel defaults (`logistics`), AI purposes (`ai`), templates (`templates`), working hours (`scheduling`), and pages and cities (the CMS). The console links to those pages.
- Compute anything. Engines (GST split, TDS, rounding, the HSN lookup) stay in their modules; only their parameters become settings (D33 §3.8).
- Hold secrets, providers, domains or the staff IdP. Those stay in env and Terraform.
- Serve several companies from one deployment. One deployment serves one company (Q1).
- Make the values in `configuration-inventory.md` §28 configurable (time zone, currency, security values, engine tuning, hard bounds).

| # | Invariant |
|---|---|
| C1 | Every setting has exactly one registry entry: key, type, unit, default, validation (min, max, enum, pattern, list length), kind (`statutory` · `commercial` · `brand`), timing (`dated` · `immediate`), approval (`one` · `two`), the edit permission, the scopes it allows, an optional policy link and `public` flag, group and help text. An unknown key, or a value that fails validation, is refused with 422 `SETTING_INVALID` in the API and in a pack import |
| C2 | Values are append-only rows (key, scope, `valid_from`, value). An active row is never updated or deleted. A change is a new row from its date. The value at an instant is the active row with the latest `valid_from` ≤ that instant, in the most specific scope the registry allows (for example `code:68109100` → `code:681091` → `code:6810` → `default`) |
| C3 | A dated setting is read at the document's own instant (the checkout's pricing time, the invoice date, the contract's drawing up, the release): never "now" for an older document. The document stores what it used (`settingRefs`: key, row id, value). A changed setting never alters a document already made; recalculation is an explicit, audited action outside this module |
| C4 | An immediate row starts when activated. A dated row starts at least 5 minutes after its activation (longer than any cache can be stale, C9), and never in the past |
| C5 | A row whose key needs two people becomes active only when a different staff member activates it, holding `config:activate` and the key's edit permission (and `config:tax:manage` for statutory keys). The creator cannot activate their own row. Statutory keys, dated keys and `brand.legal.*` always need two people; the registry cannot lower that |
| C6 | **Shipped defaults.** For commercial and brand keys, the registry default is the value while no active row exists, and the console shows it as "default". Statutory keys have no silent default: the migration that introduces each one seeds an active row with today's value (activated by `system`, citation "shipped default"), and a document whose date no active row covers is refused or held with `SETTING_MISSING` and the key, never priced at a default (D33 §3.5) |
| C7 | A key linked to a published policy (`refunds`, `terms`, `ranking`) cannot change without that policy: activating its row also activates the policy's next version (`YYYY-MM-vN`) from the same instant, so the policy page, the consent record and the enforcing code read the same number on any date |
| C8 | Creating, rejecting, activating and withdrawing a row, and every pack step, writes an audit row in the same transaction. Activation publishes `config.setting.activated.v1` (key, row id, `valid_from`; never the value of a `brand.legal` key) through the outbox |
| C9 | Readers in core-api see an activated row within 10 seconds, and at once in the instance that activated it. Other services see it within 30 seconds, or at once on the event. An active row's content never changes, so a row read by id may be cached forever |
| C10 | Converting a constant never changes behaviour: its registry default (or its seeded row) is exactly the constant's value on the day, and an equivalence test per slice proves it |

## 2. Data model

**`config_values`** (`cfv_…`): one row per value.
- `key` (a registry key), `scope` (text: `default`, or the dimensions the registry allows, e.g. `state:29`, `category:<id>`, `service:<code>`, `party:<org id>`, `code:<HSN or SAC>`, `tier:<tier>`, `purpose:<purpose>`; two dimensions join with `|` in the registry's order, e.g. `tier:gold|category:<id>`).
- `value` (jsonb, checked against the registry type on write and at boot), `valid_from` (timestamptz).
- `status` (`draft` · `active` · `rejected` · `withdrawn`).
- `citation` (text; required for statutory keys: notification, date, URL), `note`, `pack_id` (null unless imported).
- `created_by`, `created_at`, `activated_by`, `activated_at`, `closed_by`, `closed_at` (reject or withdraw).
- Unique (`key`, `scope`, `valid_from`) where `status = 'active'`. Index (`key`, `scope`, `valid_from` desc) where active; index (`status`) where `draft`.
- CHECK: `activated_by <> created_by` unless `created_by = 'system'`, or the key is one-person (enforced in the service; the CHECK covers the two-person case through a stored `approval` column copied from the registry at creation).
- No personal data. `brand.legal.*` values are public facts on invoices.

**`config_revision`**: one row, `revision bigint`, incremented in the transaction of every activation and withdrawal. Readers compare it to decide whether to reload (C9).

**`config_packs`** (`cfp_…`): `name` (`IN-FY2026-27 v1`), `sha256` of the file, `manifest` (jsonb: rows, citations, golden cases), `status` (`draft` · `reviewed` · `active` · `rejected`), `imported_by`, `reviewed_by`, `activated_by` and their times. A pack's rows are `config_values` drafts with its `pack_id`, plus a per-row `decision` (`accept` · `exclude`) kept in the manifest.

**Pack file** (`rule-packs/IN/IN-FY2026-27.json`, in the repository and uploadable):
```json
{
  "pack": "IN-FY2026-27", "version": 1, "country": "IN",
  "rows": [
    { "key": "tax.gst_tcs.rate_bps", "scope": "default", "value": 50, "validFrom": "2026-04-01T00:00:00+05:30",
      "citation": "CGST Act s.52; Notification 52/2018-CT, 20-09-2018", "supersedes": "cfv_…" }
  ],
  "cases": [
    { "check": "tds194o", "input": { "grossPaise": "6000000", "panAvailable": true, "at": "2026-05-01" },
      "expect": { "tdsPaise": "6000" } }
  ]
}
```

**Moved onto the register in S2**, ids kept (`prr_…` stays the row id), every row `active`, activated by `system`, citation "migrated":
- `pricing_rules` → `fees.commission.rate_bps` and `fees.platform_fee` (value `{rateBps}` or `{amountPaise}`), scopes as today.
- `tax_rates` → `tax.gst.rate` (value `{rateBps, cessBps: 0}`), scope `code:<HSN or SAC>`.
- `trade_tiers` → `pricing.trade.tier_discount_bps`, scope `tier:<t>|<default or category>`.
- `pricing_trade_volume_rules` → `pricing.trade.volume_min_spend_paise`, scope `tier:<t>`.

The old tables are kept read-only for one release, then dropped. **Folded in during S3**: `growth_settings` (referrals pin the row id instead of `settingsVersion`), `pricing_market_rate_settings`, `logistics_vehicle_bands`. Their CHECK bounds become registry bounds and their cross-field CHECKs (plan fit L5, bands in order, vendors ≤ contracts) become registry group checks.

**On documents.** Price snapshots (`commerce_checkouts`, `materials_orders`) and release breakdowns gain `setting_refs` (jsonb: `[{key, rowId, value}]`) next to `pricing_version`. Payments keeps no settings table; it caches rows by id.

**The registry** (`services/core-api/src/modules/<module>/settings.ts`, exported through the module's `index.ts`, collected in `app.ts`):
```ts
export const commerceSettings = [
  defineSetting({
    key: 'commerce.samples.max_per_order',
    type: int({ min: 1, max: 20 }), unit: 'count', default: 5,
    kind: 'commercial', timing: 'immediate', approval: 'one',
    edit: 'commerce:manage', scopes: ['default'], public: true,
    group: 'Storefront › Samples', label: 'Samples per order',
    help: 'Most samples a customer may order at once (D22).',
  }),
  defineSetting({
    key: 'commerce.release.after_delivery_days',
    type: int({ min: 1, max: 30 }), unit: 'days', default: 7,
    kind: 'commercial', timing: 'dated', approval: 'two',
    edit: 'commerce:manage', scopes: ['default'], policy: 'refunds', public: true, tags: ['sla'],
    group: 'Orders › Payment to sellers', label: 'Seller paid after delivery',
    help: 'Also the return window; published in the refunds policy.',
  }),
] as const;
```
Types: `int`, `bps`, `paise`, `duration` (minutes, hours or days), `hourOfDay`, `timeRange`, `enumOf`, `listOf`, `text`, `email`, `phone`, `colour`, `media` (a media id), `gstin`, `pan`, `sac`, `boolean`, and `object` (a zod schema, for values such as `{rateBps, cessBps}`). Each type has one validator and one console renderer. `defineGroup({ keys, check })` adds cross-field checks. Keys that services other than core-api use (Payments' invoice series, Comms' senders, Identity's invitation life) are declared in `settings/registry-services.ts`, since core-api owns the register.

## 3. State machines

**A value** (`VALUE` in `settings/activation-rules.ts`):

| From → to | Trigger | Who | Effects |
|---|---|---|---|
| — → `draft` | create | the key's edit permission | Validated (C1); dated: `valid_from` ≥ now + 5 min; statutory: citation required |
| `draft` → `active` | activate | one-person key: the creator, in the same request as create; two-person key: another holder of `config:activate` (C5) | `activated_by/at`; `config_revision` + 1; the policy's next version if linked (C7); audit; event |
| `draft` → `rejected` | reject | a holder of `config:activate` | audit |
| `draft` → `withdrawn` | withdraw | the creator | audit |
| `active` → `withdrawn` | withdraw a row not yet in force (`valid_from` > now) | two people, as activation | `config_revision` + 1; audit; event. A row already in force is never withdrawn: a new row replaces it from now |

Invalid transitions answer 409 `INVALID_TRANSITION`; a same-person activation answers 403 `SECOND_PERSON_REQUIRED`.

**A pack**: — → `draft` (import: parse, validate every row, diff against the active register) → `reviewed` (one person has accepted or excluded each row) → `active` (another person: the golden cases pass with the accepted rows overlaid, then every accepted row becomes active in one transaction) · `draft`/`reviewed` → `rejected`.

## 4. API

New permissions in `packages/authz/src/permissions.ts`, roles in `services/identity/src/roles.ts`: `config:manage` (commercial keys without a domain permission; admin), `config:brand:manage` (`brand.*`; admin), `config:tax:manage` (statutory keys and packs; finance), `config:activate` (the second person; admin and finance), `config:internal:read` (services: Payments, Comms, Identity, Search). The existing `config:read` reads everything. Edit permissions that already exist stay the editor of their keys: `pricing:manage`, `growth:manage`, `projects:plans:configure`, `logistics:manage`, `commerce:manage`, `ai:manage`, `support:manage`, `crm:admin`.

| Route | Auth | |
|---|---|---|
| `GET /admin/settings/registry` | `config:read` | Every definition (type, unit, bounds, default, kind, timing, approval, scopes, policy, group, help): what the console renders |
| `GET /admin/settings?group=&q=&at=` | `config:read` | Each key's value at `at` (default now): its source (`default` or the row, who activated it and when), the next scheduled row, drafts waiting |
| `GET /admin/settings/:key/history?scope=` | `config:read` | Every row of the key, newest first |
| `POST /admin/settings/:key/values` | the key's edit permission | `scope`, `value`, `validFrom` (dated keys), `citation`, `note`. One-person keys become active at once; others become drafts. 422 `SETTING_INVALID` (with the problems), 422 `SETTING_DATE_TOO_SOON`, 409 `SETTING_CONFLICT` |
| `POST /admin/settings/values/:id/activate` | `config:activate` (+ C5) | 403 `SECOND_PERSON_REQUIRED`; 409 if not a draft |
| `POST /admin/settings/values/:id/reject` · `/withdraw` | as §3 | |
| `GET /admin/settings/approvals` | `config:read` | Drafts waiting, oldest first, with who made them |
| `POST /admin/settings/packs` | `config:tax:manage` | Upload a pack file: a draft pack with its diff (new, changed, unchanged, conflicts with rows staff added since the last pack) |
| `GET /admin/settings/packs/:id` | `config:read` | The diff and decisions |
| `POST /admin/settings/packs/:id/rows/:rowId/decision` | `config:tax:manage` | `accept` or `exclude` |
| `POST /admin/settings/packs/:id/review` · `/activate` · `/reject` | `config:tax:manage` · `config:activate` (another person) · `config:tax:manage` | Activation runs the golden cases; a failure answers 422 `PACK_CASE_FAILED` with the case |
| `GET /internal/settings/values?keys=&at=&scope=` | `config:internal:read` | Values with row ids, for Payments, Comms, Identity, Search |
| `GET /internal/settings/rows/:id` | `config:internal:read` | One row; immutable once active (cache forever) |
| `GET /v1/settings/public?at=` | public (added to `public-operations.json`) | Only keys flagged `public`: brand, contacts, the limits and windows the apps show; and `policies`, each bound policy's version and the IST date it took effect (C7). `Cache-Control: max-age=60`, ETag |

The existing `/admin/pricing/rules`, `/tax-rates`, `/trade-tiers` and `/trade-volume-rules` routes stay as wrappers over the register (same contracts) until the Ops pricing page moves into the console, then are removed. `/admin/project-plans/settings`, `/admin/growth/settings`, `/admin/pricing/market-rates/settings` and `/admin/logistics/vehicle-bands` become wrappers in S3 on the same terms.

### 4.1 The Settings console

**Decision: a separate console inside `apps/ops`**, at `/settings`, in its own route group `apps/ops/src/app/(settings)/` with its own layout. Its navigation is the registry's groups (Tax and invoices; Fees; Orders and returns; Samples; Projects and payments; Bookings; Support; Growth; Brand and contact; Policies; Rule packs; Approvals) instead of the Ops work rail. It is gated by `config:read` and reached from one "Settings" entry in the Ops rail (`apps/ops/src/modules.ts`). A new app `apps/admin` is the alternative, kept as open question Q2.

| | Section of `apps/ops` (built) | New app `apps/admin` |
|---|---|---|
| Auth | Reuses staff SSO, the `ops_session` cookie, `requireStaff`, `can`, the CSP nonce proxy, sign-out and `/auth/expired` (ADR-0015) | A second OIDC return URL in Identity, its own cookie, middleware, CSP, sign-in and expiry pages |
| Deploy | Nothing new: same image, ECS service, ALB rule, domain | One more Next build and image, ECS service, ALB target and rule, DNS name and certificate (Terraform), a `domains.admin` entry, the gate's e2e step and a Playwright project |
| Separation | Own route group, layout, navigation and permission; the folder imports only `lib/server.ts` and `@brand/ui`, so it can be lifted out later | Full process separation |
| Cost | About one slice of UI | The same UI plus roughly a slice of platform work, and a second app to keep on the same Next and React versions |

**Generated, not hand-written.** One page renders any group from `GET /admin/settings/registry`: for each key, the value in force, where it came from, the next scheduled change, and an edit form built from the type (a number with its unit; a duration; a time of day; a select for an enum; a list editor; a colour picker with contrast check; a media upload; text). Dated keys ask for the start date and time (IST) and statutory keys for the citation. Policy-bound keys show the policy that changes with them. Scoped keys (GST per HSN, e-way bill per state, commission per category or seller) render as a table of scopes with "add a scope". Other pages:
- **Approvals:** drafts waiting for a second person, with the diff from the value in force.
- **History:** every row of a key.
- **Upcoming:** rows that start in the next 90 days.
- **Rule packs:** upload, the diff with accept or exclude per row, review, activate.
- **Brand preview:** the storefront header and an invoice rendered with the drafted brand values.

Groups whose data has its own page (rate cards, promotions, holidays, parcel defaults, AI purposes, templates, trades, CMS pages) show a link card to it.

## 5. Rules (pure)

- `settings/registry.ts`: `defineSetting`, `defineGroup`, the types with their validators, and registry checks run at boot: a unique key; a default that passes its own validation; two-person approval for statutory, dated and `brand.legal` keys; scopes known.
- `settings/resolve.ts`: the row in force for (key, instant, scope): only active rows; `valid_from` ≤ instant; the most specific allowed scope first, then the latest `valid_from`; else the default (commercial, brand) or `SETTING_MISSING` (statutory).
- `settings/activation-rules.ts`: the `VALUE` machine; who may activate (C5); dates (C4); a citation for statutory keys.
- `settings/policy-rules.ts`: the next policy version (`2026-11-v1`, `-v2` within a month) and its effective instant.
- `settings/pack-rules.ts`: parse and validate a pack; the diff against the active register (new, changed, unchanged, conflict); evaluate golden cases against the pure engines (`pricing/compute.ts`, `pricing/eway.ts`) with the accepted rows overlaid.
- Tax in `pricing` (unchanged engines, new parameters):
  - GST on a line: `tax.gst.rate` at `code:<HSN>` through the 8 → 6 → 4 digit lookup, at the snapshot's instant.
  - GST on the platform's fees: the row of the fee SAC (`invoice.fees.sac`).
  - TDS and TCS: `tax.tds.ecommerce.rate_bps`, `…no_pan_rate_bps`, `…exemption_ceiling_paise`, `tax.gst_tcs.rate_bps`.
  - The section's name on statements and reports: `tax.tds.ecommerce.section_label`, dated ("194-O" until 31 March 2026; the Income-tax Act 2025 label and payment code from 1 April 2026, checked against the gazette in the first pack). Code works on the stable key (D33 §3.7).
  - The return and the certificate the TDS is filed and certified in (plan TC-02): `tax.tds.ecommerce.return_form_label` and `tax.tds.ecommerce.certificate_form_label`, dated and public ("Form 26Q" and "Form 16A" until 31 March 2026; "Form 140" and "Form 131" from 1 April 2026, with the section `s.393(1) Table Sl. 8(v) (ex 194-O)`, migration 0159, CA to confirm).
  - Cash entered by hand (TC-02): `tax.cash_receipts.enabled`, `.limit_paise` (₹2,00,000), `.scopes` (day, transaction, event) and `.section_label` (`s.186 (ex 269ST)`), statutory and public; Pricing's `assertCashReceiptAllowed` refuses a receipt that would reach the limit (`CASH_RECEIPT_LIMIT`).
  - E-way bill: `tax.eway.threshold_paise` at `state:<code>` when the consignment starts and ends in that state (a state's own limit covers intra-state movement only), otherwise `default`.
  - The rates staff may enter: `tax.gst.allowed_rates_bps`, dated.

## 6. Calls to other modules

**Inside core-api.** Each module receives `settings` (the read API) in its `create…` dependencies, as it receives `clock`:
- `settings.at(key, at, scope?)` answers the typed value.
- `settings.ref(key, at, scope?)` answers `{key, rowId, value}` to store on a document.

Both are synchronous over an in-memory copy of every active row (a few thousand rows, GST per HSN included). The copy loads at boot (boot fails if it cannot), and it reloads when `config_revision` has moved, checked at most every 10 seconds and at once after a local activation. No module imports `settings` internals; the module's `index.ts` exports `createSettings`, `defineSetting` and the types.

**Payments.**
- Rates arrive inside each release breakdown, as today, now with their `settingRefs`. Payments checks each ref with `GET /internal/settings/rows/:id` (cached forever): the key, the value, and that the row was in force at the release's instant. It refuses a breakdown that fails with 422 `SETTING_REF_INVALID`.
- Payments' own keys come from `GET /internal/settings/values` at the document's instant, with a 30-second cache dropped on `config.setting.activated.v1`. These are the invoice issuer (`brand.legal.*`), the SACs, the series prefixes and pattern, the bank-transfer window, payment-link limits, the reconciliation times and retention.
- `INTENT_TTL_MINUTES` stops being the business value: core-api sends `expiresAt` from `checkout.payment.window_minutes` (and `payments.bank_transfer.window_hours`) when it creates an intent. Payments takes it within fixed bounds, the env values' own: 5 minutes to a day for a checkout, an hour to 14 days for a bank transfer; the env value is the window only for a caller that sends none (R2-74 chose this over the env value as the upper bound, which would cap the setting at the deployment's env).
- Payments uses the `CORE_API_URL` and service client it already has.

**Comms.**
- Brand name, senders, staff alert lists, retention and phone-channel order come from `GET /internal/settings/values`, with a 30-second cache dropped on the event.
- Comms already depends on core-api at boot for templates.
- Templates gain `{{settings.<key>}}` variables, which Comms resolves at send time (`packages/templating`), so a message's "within 30 days" follows the setting.

**Identity.** It gains a core-api client for its keys (invitation life, access-log retention, the privacy notice's version; the self-serve organisation kinds wait for an Ops create-org route, S3 review fixes). It reads them once before taking traffic (5 seconds at most); if core-api cannot be reached, it uses the last value it saw, else its built-in default. Sign-in never waits on core-api.

**Search.** `search.synonyms` and the price and dispatch facets are read at index rebuild and query build. The event triggers a rebuild for synonyms.

**Apps.**
- `web`, `seller` and `cms` read `GET /v1/settings/public` from server components, through one helper per app (`lib/settings.ts`, `fetch` revalidating every 60 seconds), and stop keeping their own copies (inventory §27).
- Brand (S4): each root layout reads `brand.*` and injects the colour tokens as an inline `<style>` with the request's nonce. The colours come from `buildTheme(seeds)`, which `packages/design-tokens` now exports for runtime use. Logos are media objects (new purpose `brand_asset`, public); `manifest.ts` and the icon routes become dynamic.
- Ops reads through the admin routes.

**Policies.**
- `POLICY_FACTS` is retired. Its numbers are the policy-bound keys (C7).
- `POLICIES` becomes the `policy.<slug>.version` rows; Identity records the privacy version from them.
- The policy bodies move to a CMS `policies` collection (S4), where `{{settings.<key>}}` tokens are rendered at the reader's date.

**Events.** `config.setting.activated.v1` (key, row id, scope, `valid_from`), declared with `defineEvent` and registered. Consumed by Payments, Comms, Identity and Search to drop caches (idempotent: dropping twice is harmless). A pack's activation emits one per row.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The register cannot load at boot | core-api does not start (as with a failed migration) |
| An active row fails today's registry validation (a release tightened a bound) | Boot logs an error and raises the alarm; the row still applies, and the console flags it. A release that tightens a bound ships a migration for existing rows |
| Two staff activate the same draft at once | Row lock; the second answers 409 |
| Two active rows for one key, scope and start | The unique index refuses the second: 409 `SETTING_CONFLICT` |
| A statutory key has no row covering a document's instant | Checkout refuses with `SETTING_MISSING` and the key (as `TAX_RATE_MISSING` today). A release is held for Finance with the reason, never posted at zero and never dead-lettered |
| A future row is wrong | Withdrawn by two people before it starts |
| A row in force is wrong | A new row from now (immediate) or from at least 5 minutes on (dated). Documents already made keep their refs (C3) |
| A dated row would start inside the cache window | Refused with `SETTING_DATE_TOO_SOON` (C4) |
| Payments cannot reach core-api | The release or invoice job retries through its outbox; nothing posts with an unchecked value |
| Comms cannot reach core-api | The last values it had; at boot it already waits for core-api |
| A pack's golden case fails | Activation refused with the case; the pack stays `reviewed` |
| A pack row conflicts with a row staff added after the last pack | Shown as a conflict; the reviewer accepts the pack's row or excludes it |
| A policy-bound change | Activates the policy's next version from the same instant (C7); the policy page shows each version on its own dates |
| Brand sender address outside the SES identity's domain | Two people approve `brand.email.from_address` (core-api does not know the mail domain). Comms refuses a value outside its `MAIL_DOMAIN` (required with SES): it keeps sending from the last good address and logs a warning once per value. The SES policy allows any sender at the mail domain |

## 8. Tests

- **Pure:**
  - each type's validator and renderer contract;
  - `resolve` (scopes, dates, statuses, defaults and `SETTING_MISSING`);
  - the `VALUE` machine and C5;
  - policy version numbering;
  - pack parsing, diff and golden cases;
  - registry checks;
  - **equivalence:** for every converted constant, the registry default (or seeded row) equals the old constant, as a generated table test per slice (C10).
- **Integration (Postgres):**
  - create, then activate by a second person, then read before and after `valid_from`;
  - same-person activation refused; dates too soon refused; statutory without a citation refused;
  - concurrent activation; two app instances see a change within 10 seconds;
  - audit rows and the event in the same transaction;
  - the S2 migration keeps `pricing_rules` ids and every existing pricing test passes unchanged;
  - Payments refuses a breakdown with a ref that does not match;
  - a statutory gap holds a release with its reason.
- **Contracts and authz:** contract tests for every new route through the generated client; `pnpm authz:coverage` with `/v1/settings/public` in the allow-list.
- **Apps:** unit tests of the generated form for each type, and of the approvals and pack diff views.
- **Playwright:**
  - (S1) an admin sets samples per order to 3, and the storefront refuses a fourth;
  - (S2) Finance drafts a GST rate change from tomorrow, an admin activates it, a checkout today keeps the old rate and one tomorrow (fixed clock) takes the new, and an earlier invoice is unchanged;
  - (S4) renaming the product, the primary colour and the logo shows on web, Seller Hub and the next email without a deploy;
  - (S5) a pack imports, one row is excluded, a second person activates it.
- Coverage as the repository's gate (80% lines).

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Tenancy | **One deployment per company.** Settings are global to the deployment, with scopes for state, category, service, seller and HSN. Several companies in one deployment is not built |
| Q2 | Where the admin panel lives | **A Settings console inside `apps/ops`** (`/settings`, its own route group, layout and permission). A separate `apps/admin` only if settings must be reachable by people who must not reach Ops, or from another network; the route group lifts out unchanged |
| Q3 | Who is the second person | **Any holder of `config:activate` other than the creator.** Statutory keys also need `config:tax:manage` (Finance), as the owner chose for D33 |
| Q4 | Which commercial settings need two people | **All dated ones** (money, tax documents, published policies) **and `brand.legal.*`.** Immediate limits, timings and lists need one person, audited |
| Q5 | Locale, time zone, currency | **India only** (IST, INR, en-IN): GST and TDS make the product Indian. One definition each in `@platform/kernel`, not settings |
| Q6 | Fonts | **Build-time** (self-hosted with `next/font`). Colours, names and logos are runtime |
| Q7 | The two-person release of disputed money (SVC-8) | **Always on, in code.** No amount threshold setting |
| Q8 | Security values (sessions, OTP, rate limits) and custom staff roles | **Code**, reviewed under ADR-0017 |
| Q9 | Holidays per state | **One national list** (`logistics_holidays`), also used for platform calendars |
| Q10 | Comms routing (which event sends which template to whom) | **Stays code** (ADR-0013's deferral); next after S5 |
| Q11 | Ledger account mapping per company | **Out of scope here**; D33's account-determination pattern (P15-09) when Payments' chart needs it |
| Q12 | A trade's s.9(5) reading | **Dated from S2**: it changes who owes GST, so it takes an effective date and two people |
| Q13 | Pack integrity | **A SHA-256 recorded at import**, with packs kept in the repository under `rule-packs/IN/`. Detached signatures later |
| Q14 | Existing single-row settings tables | **Folded into the register in S3**: growth programme, plan rules, market-rate floor, vehicle bands. AI purposes, holidays, parcel defaults, rate cards, promotions and templates stay where they are |
| Q15 | Policy text | **Moves to the CMS in S4**, versioned, with numbers from settings. A company's own terms are its lawyer's text |
| Q16 | Pack values | **Gazette-checked, with the CA's sign-off (R2-71) before the first pack activates.** The current hard-coded values ship as seeded rows until then |

## 10. Build slices

Each slice is built, tested and released on its own, with behaviour unchanged until someone edits (C10). Inventory rows carry the slice number.

**S1: the module, the registry, the read API and the console (pilot).**
- **New:**
  - `services/core-api/src/modules/settings/` (`index.ts`, `schema.ts`, `registry.ts`, `types.ts`, `resolve.ts`, `activation-rules.ts`, `policy-rules.ts`, `service.ts`, `cache.ts`, `routes-admin.ts`, `routes-internal.ts`, `routes-public.ts`), its schema re-exported from `src/db/schema.ts` and registered in `src/app.ts`; migration `config_values` and `config_revision`.
  - The permissions and roles in §4; the event; the public operation; the clients regenerated.
  - Console: `apps/ops/src/app/(settings)/settings/` (`layout.tsx`, `page.tsx`, `[group]/page.tsx`, `approvals/page.tsx`, `history/[key]/page.tsx`, `actions.ts`), `apps/ops/src/lib/settings-form.tsx` (one renderer per type), and the rail entry in `apps/ops/src/modules.ts`.
- **Converts (pilot, immediate, one person):**
  - `commerce/sample-rules.ts:10` `MAX_SAMPLES_PER_ORDER` (and `checkout-rules.ts:182`), with the copy in `apps/web/src/lib/storefront/samples.ts:12`;
  - `commerce/reorder-rules.ts:23` `MAX_LIVE_REORDERS` and `:26` `REORDER_HOUR_IST`;
  - `commerce/shared-carts.ts:14` `SHARE_DAYS`, with `apps/web/src/lib/storefront/shared-carts.ts:32` and `app/c/[token]/not-found.tsx:14`;
- **Verify:** the S1 Playwright flow; every existing suite unchanged.

**S2: tax and money (dated, two people, citations).**
- **Register:**
  - Move `pricing_rules`, `tax_rates`, `trade_tiers` and `pricing_trade_volume_rules` onto the register (ids kept); `pricing/service.ts` reads through `settings`; the `/admin/pricing/*` routes become wrappers.
  - Add `setting_refs` to snapshots, contracts and breakdowns; add `SETTING_MISSING` holds.
- **Converts:**
  - `pricing/compute.ts:8` (`GST_ON_FEES_BPS`, now the fee SAC's GST row) and `:10`, `:11`, `:13`, `:15`, with the `below_5_lakh_individual` reason renamed;
  - `pricing/routes.ts:23` and `apps/ops/src/lib/pricing.ts:14` `GST_SLABS`;
  - `pricing/eway.ts:6`, scoped by state;
  - `logistics/rules.ts:71` `FREIGHT_SAC`, and the freight text in `commerce/checkout-rules.ts:33-36`;
  - `core-api/src/config.ts:74` `FREIGHT_MARGIN_BPS` (env becomes a setting);
  - `payments/src/invoices/invoices.ts:22`, `:24`, `:26-32`, `:61`, `:71` (SACs, prefixes, pattern; a pattern change takes effect from the next 1 April);
  - `payments/src/releases/breakdown.ts:7`, which checks refs instead;
  - the dated `tax.tds.ecommerce.section_label`;
  - the dated s.9(5) trade classification (Q12).
- **Removes:**
  - GST maths in the apps (`apps/web/src/lib/storefront/buy-box.ts:85-96`, `apps/seller/src/lib/format.ts:45-48`); the server answers line tax;
  - the hard-coded ₹50,000, ₹5 lakh and TCS percentages in Ops, Seller Hub and web copy, which now read the settings;
  - the wrong "1%" in `apps/seller/src/app/(hub)/gst/page.tsx:214`.
- **Verify:** the S2 Playwright flow; same-person activation refused; a statutory gap holds a release; Payments refuses a mismatched ref.

**S3: limits, windows, timings and published policies.** Can ship module by module, one pull request each.
- **Policies:** `POLICY_FACTS` (`packages/contracts/src/policies.ts:30-47`) retired into policy-bound keys; `POLICIES` versions become rows; `services/core-api/test/policy-facts.test.ts` is replaced by a registry test that every policy-bound key is read by its enforcing code.
  - Built (R2-74): `POLICY_FACTS` is gone from `@platform/contracts` (no app read it once web's policy pages read the public keys); `POLICIES` stays as the shipped versions. `test/policy-keys.test.ts` replaces `policy-facts.test.ts` (and Payments' copy): the policy-bound keys (eleven, then thirteen with the cookie lifetimes of the review fixes) ship the published numbers, are dated and two-person, and each is read by code beyond its declaration and the registry list (a source scan through the exported definition, or the record holding it).
  - Built first (`settings/policy-rules.ts`): `policy.terms.version`, `policy.refunds.version` and `policy.ranking.version` (dated, two people, defaults from `POLICIES`); a policy-bound key must need two people and its policy's version key must exist; activating one inserts the next version (`YYYY-MM-vN`, one more than the month's highest, scheduled rows included) from the same instant, created by `system` and activated by the second person, unless a version already starts then; withdrawing it before it starts withdraws that version unless another change of the policy shares the instant. The policy pages in `web` read the version and date from the public route, falling back to `POLICIES`.
  - The privacy notice's version joins with Identity's keys (Identity records it with consents). `reviewed` stays in `POLICIES` until the policy bodies move to the CMS (S4), since it records a review of the wording.
- **Commerce:**
  - `rules.ts:78`, `:80`, `:81`, `:82`, `:83`;
  - `checkout-rules.ts:23`, `:25`, `:27`, `:29`, `:31`, `:39`, `:51-57`;
  - `offer-rules.ts:10`, `:12`, `:14`, `:16`, `:18-19`;
  - `orders.ts:75`;
  - `sample-rules.ts:12-18`, `samples.ts:68`;
  - `shared-carts.ts:15-18`, `reorder-rules.ts:20-22`, `rfq-rules.ts:28`, `:31`, `:33`;
  - `boq-rules.ts:25`, `:27`, `:40-41`, `installation-rules.ts:5`;
  - `exceptions.ts:28-32`, `alternatives.ts:9-10`, `price-list.ts:15`, `:50-51`, `materials-list.ts:18`.
  - Built (R2-74): 39 keys in `commerce/settings.ts`, read where a request or document is made; the pure rules take the value as a parameter whose default is the old constant, so their tests and C10 hold. Decisions taken in the build:
    - **A limit the database bounds keeps that bound as its hard bound** (cart consignments 10, shared cart lines 100, BOQ rows 200, reorder lines 50 and weeks 12, sample price ₹5,000, line quantity 100,000): the console lowers it; raising one past the database is a release with its migration. No CHECK is relaxed in S3.
    - `commerce.line.max_quantity` limits what buyers ask for (carts, orders, checkouts, RFQs, reorders, BOQs, lists, procurement); sellers' own terms (an offer's minimum and maximum, reservations, price lists) keep 100,000 as their ceiling, and a buyer's line never exceeds the lower of the two.
    - The two windows the refunds policy publishes, `commerce.release.after_delivery_days` and `commerce.claims.window_hours`, are read at the delivery: `release_at` as before, and the claim window stored on the order (`materials_orders.claim_window_hours`, migration 0098; an order delivered earlier reads 48). The acceptance window is read at the payment, the sample refund window at the sample's delivery (stored as `window_ends_at`).
    - BOQ wastage is two unscoped keys, `commerce.boq.tile_wastage_bps` and `…paint_wastage_bps`, as the conversion applies it by unit (area, litres), not by category.
    - Not converted: the reorder's day of the month (≤ 28, a calendar bound), the price-list picker's scan size (engine tuning), the Logistics fallback of one lead day for a seller with no offers, and the stock hold of the payment window plus five minutes (with Payments' `checkout.payment_window_minutes`).
    - A constant kept in a service file (which imports `settings.ts`) becomes the setting's default and leaves the code, since `settings.ts` imports defaults only from pure rule files.
- **Scheduling:** `rules.ts:26-61` (`TYPES`), `bookings.ts:73`, `service.ts:24-27`.
  - Built (R2-74): `scheduling/settings.ts` declares, for each booking type, its buffer, notice, horizon, cutoff and video (`scheduling.types.<type>.*`), and `scheduling.consult.max_upcoming`. The cutoffs are bound to the terms (dated, two people) and a booking keeps the cutoff in force when it was made. `TYPES` stays the shipped rules; the pure rules take the type's rules as a parameter, and the service builds them from the settings (`typeRulesOf`). Lengths and their bounds, who serves each type and the two reminders (each its own column) stay code.
- **Support, CRM, growth:**
  - `support/rules.ts:46-56`;
  - `crm/rules.ts:48-50`, `:77`, `:101-102`;
  - `growth/rules.ts:21-28`, with `growth_settings` folded in.
  - Built (R2-74): Support's deadlines per kind (`support.deadlines.<kind>.respond_hours`, `…resolve_days`; the grievance pair bound to the terms, dated, and capped at the law's 24 hours and 15 days, the IT Rules 2021 r.3(2)(a) being stricter than the E-Commerce Rules' 48 hours and a month: FG-02), `support.tickets.reopen_days`, `…auto_close_days` and `…default_team`; CRM's business hours (`crm.business_hours.open_hour_ist`, `…close_hour_ist`, the shipped hours while they do not make a day), `crm.leads.first_response_minutes` and `crm.follow_ups.max_days`; Growth's `growth.referrals.claim_window_days`, `growth.coupons.valid_days`, `growth.points.goods_multiple` (dated) and the referral review pair. Ticket kinds, channels and teams, and CRM's picklists, stay code: their codes are stored. `growth_settings` is folded with the other single-row tables.
- **Network, boards, catalogue, logistics:**
  - `network/checks.ts:26-34`, `trade.ts:54`, `routes.ts:23`, `:55`, `rules.ts:291`;
  - `boards/rules.ts:5-6`, `client-rules.ts:9`, `:16`;
  - catalogue limits, quality score and units (`catalogue/rules.ts:28`, `:36-48`, `:349-395`; `packages.ts:64`);
  - `logistics/rules.ts:81`, `:82`, `:91`, `:122`, with vehicle bands folded in.
  - Built (R2-74), Network, Boards, Catalogue: `network/settings.ts` (background checks' life, recheck window, loss and yearly limit; a vendor's trades and PIN codes, checked in the application below the routes' bounds of 30 and 300; the portfolio's size (the KYC turnaround the apps promise, `network.kyc.turnaround_working_days`, is declared but joins the registry when the apps read it, so no console edit changes nothing); the loss window never below the shipped 30 days, since the sweep applies it to checks already pending; and the tier spend window, `pricing.trade.volume_window_days`, dated, read at the sweep or the request); `boards/settings.ts` (boards a customer keeps, things on each (under the route's 60), a client link's life, kept on the link, and the highest margin under the route's 100%); in `catalogue/settings.ts` the placed collections, a proposal's photos (under the route's 8), the quality score's description length and photo count (its deductions stay code), and a package quote's price hold (dated, kept as `valid_until`). Modules built without the register (tests, tools) read `shippedSettings`. Stay code: warning reasons, the net-quantity and work units (codes stored on products and quotes) and a product's shape limits (the API's hard bounds; a lower one would strand saved products).
  - Built (R2-74), Logistics: `logistics/register.ts` (the module's `settings.ts` already holds Ops' holidays and parcel defaults) declares `logistics.promise.working_days` (a list of weekdays; `holidaysFrom` carries the week with the holiday list, so every promise counts it), `logistics.promise.pickup_after_ready_days`, and the vehicle bands `logistics.vehicles.two_wheeler_max_grams` and `…three_wheeler_max_grams`, folded in from `logistics_vehicle_bands` (migration 0099 copies a row Ops had set; `/admin/logistics/vehicle-bands` writes both on the register in one transaction; bands found crossed would read as the defaults). The registry gains **groups** (`defineGroup`, checked at boot on the defaults, and on each value when drafted (against this instance's copy) and again when activated, inside the transaction under the revision lock, on the rows it sees, against the other keys in force at its start; an immediate key's latest row): the bands stay in order, the week keeps a day. The volumetric divisor and weight slab stay code: the carrier works out the chargeable weight it bills; only the mock carrier uses them.
- **Folded (R2-74):** `pricing_market_rate_settings` → `pricing.market_rates.min_contracts`, `…min_vendors`, `…max_vendor_share_bps`, `…lookback_days` (the floor in the registry's bounds, vendors ≤ contracts as a group), with `…refresh_hour_ist` beside them. Migration 0099 copies a row Ops had set. Their pages' routes write only the changed keys in one transaction (`createAll`, checked against the groups with the batch overlaid), audited on the register. They stay immediate and one-person, as their pages always were: a refresh reads the floor in force. `growth_settings` followed (below).
- **Pricing, AI, media:**
  - `pricing/promotion-rules.ts:13`, `:15`, `:186`, and market-rate settings with `market-rates.ts:26`;
  - the AI model and budgets (`packages/ai/src/providers/claude.ts:10-11`, the purposes' `effort` and `maxTokens`);
  - `media/purposes.ts:91` (KYC retention).
- **Payments:** `config.ts:34-46` (core-api sends `expiresAt`), `holds/links.ts:16`, `reconciliation/reconciliation.ts:29-40`, `retention.ts:13`.
  - Built (R2-74): the keys are in `settings/registry-services.ts`. `checkout.payment.window_minutes` (policy `refunds`, dated) and `payments.bank_transfer.window_hours` are core-api's to apply: its Payments adapters send `expiresAt` with every intent (`intentExpiry`), which Payments accepts within its env bounds (5 minutes to a day; an hour to 14 days) and leaves out of the request's hash, so a retry replays; without it the env window applies. A checkout reads the window and holds its stock the window and 5 minutes from the same instant, and sends that end with its intent; a group check keeps the window and its grace within `commerce.stock.hold_max_minutes`. Payments reads `payments.links.default_days` and `…max_days` (under the route's 30), the reconciliation's grace, look-back, daily start (`…run_after_minutes_ist`) and payout wait, and `privacy.retention.webhook_payloads_days` through `src/limits.ts`: `@platform/kernel`'s `createRemoteSettings` answers at once from the values held, reads again in the background when they are 30 seconds old and, when core-api cannot answer, keeps the last value read, then the shipped default. A purge is the exception: it erases only with a retention core-api confirms by a fresh read (`confirmedNumber`), kept within the registry's bounds, and otherwise waits for its next run (Payments, Comms and Identity alike). Only tax fails closed otherwise. No service consumes `config.setting.activated.v1` yet: a change reaches them within the 30 seconds. Retention keys sit at or above the law's floors and need two people.
- **Comms:** `config.ts:36`, `:53`, `:64` (alert lists), `dispatch.ts:290`, `retention.ts:16`, `notify.ts:16`.
- **Identity:** `orgs/service.ts:15`, `:18`, `retention.ts:16`.
  - Built (R2-74), Comms and Identity: Comms reads `comms.lists.finance`, `…support` and `…presales` (staff emails; an empty list keeps the deployment's `*_ALERT_EMAILS`), `comms.phone.channel_order`, `privacy.retention.message_payloads_days` and `privacy.retention.inbox_days` (never below the year) through `src/settings.ts`, with its service token. Identity gains an optional `CORE_API_URL` (local env and Terraform set it) and reads `identity.invites.ttl_days`, `identity.signup.self_serve_kinds` (a kind left out answers 403 `SIGNUP_CLOSED`; held back since, see the review fixes), `privacy.retention.access_logs_days` (never below the year) and `policy.privacy.version`, the version each consent records, with a token it signs itself; it never waits (`wait: false`: the values held answer, a read runs in the background). The privacy notice is now a bound policy (`BOUND_POLICIES`), so `/v1/settings/public` answers its version too.
  - **Review fixes (R2-74, services)**, 2026-10-23:
    - **Groups look ahead** (`settings/group-rules.ts`): a value is checked with its group at its start and at every later start of a row of the group's keys (scheduled, not withdrawn), when drafted and again under the revision lock when activated. So lowering `commerce.stock.hold_max_minutes` today is refused when a `checkout.payment.window_minutes` scheduled for later would not fit it from its date, and a window scheduled after the hold was lowered is refused too. A withdrawal is not checked: no group has two dated keys yet, and only then could taking a scheduled row away cross one.
    - **The values route** (`GET /internal/settings/values`) answers the keys it knows and lists the rest (`unknown`) instead of refusing the whole read, so a service a version ahead of core-api keeps its other keys; each key carries its next scheduled change (`next`: start and value). Both additions are backward compatible. A key core-api did not answer keeps its default and is never confirmed for a purge; the services log it as an error once.
    - **No waiting on a stalled core-api:** `confirmedNumber` waits on a read already under way and skips one tried within the last 5 seconds instead of starting another; Comms' message-variable purge moved from the delivery loop to the retention loop.
    - **Identity** reads once before listening (`ready`, 5 seconds at most); a consent records the privacy notice in force at its own instant (`textAt`: the scheduled version from its start, not up to 30 seconds late). Without `CORE_API_URL` its purge erases nothing (`unconfirmedIdentitySettings`), as Payments refuses. While core-api is down at boot the shipped values stand until the first read (retried every 5 seconds): an invitation then lasts the shipped 7 days, and a consent records the shipped version.
    - **`identity.signup.self_serve_kinds` is held back** from the registry: organisations are opened only through `POST /v1/orgs`, so a kind left out had nowhere to go. Identity keeps the check (`selfServeKinds`, every kind open by default); the key returns with an Ops create-org route and the apps handling `SIGNUP_CLOSED`.
    - **Staff alert lists** (`comms.lists.*`) need two people, and a group keeps every address on the domain of the brand's sender or support address, or a subdomain of one (never a parent, so `co.in` is not opened). Moving the brand to another domain therefore needs the lists moved (or emptied) first.
    - **Skipped purges are visible:** every run that does not erase for want of a confirmed retention (Identity, Payments, Comms' inbox and variables) logs a warning and emits `RetentionPurgeSkipped` with the key (`reportPurgeSkipped` in `@platform/kernel/logger`).
    - **One copy of the retention bounds:** `RETENTION_BOUNDS` and `withinRetention` in `@platform/kernel` type the registry's keys and bound every purge.
    - `test/policy-keys.test.ts` counts a key as read only through a register read (`.at(`, `.ref(`, `.since(` with its definition, a record's member by its property); an import or a list no longer passes.
- **Search, attribution:** `search/src/offer-filters.ts:10`, `:18-24`, `synonyms.ts`; `packages/attribution/src/index.ts:9`.
- **DB CHECKs** relaxed to the registry's hard bounds: `schema-marketplace.ts:89`, `:160`, `:276`; `schema.ts:220`; `schema-rfqs.ts:70`; `schema-samples.ts:53`; `schema-boqs.ts:28`; `schema-reorders.ts:36`; `promotion-schema.ts:68`.
- **Apps:**
  - delete the copies in inventory §27, and have copy strings in each `messages.ts` interpolate settings;
  - delete `apps/ops/src/lib/slas.ts`; `/admin/slas` lists the registry keys tagged `sla`.
  - Built (R2-74, apps): each app reads the public keys it states from `GET /v1/settings/public` (revalidated every 60 seconds, the shipped default per value when core-api cannot answer, C6): web's `lib/public-settings.ts` gains the S3 keys and `policyFactsOf`, so the terms, refunds and ranking policies, materials orders, support requests, referrals and trade points state the values in force and no app reads `POLICY_FACTS`; Seller Hub (`hubSettings`: time to accept, release after delivery, sample price cap, KYC turnaround) does the same on its pages. The cancel-by, reopen-by, points and sample rules take the value as a parameter whose default is the shipped one. Flash messages no longer repeat a number a page states, and Ops' growth and release hints name where the value is set. The referral cookies keep a code for `privacy.cookies.referral_days` (review fixes below); core-api decides whether it counts. `/admin/slas` lists the keys tagged `sla` with their values in force and a link to their console group (review fixes below: support and Ops read them through `GET /admin/settings/slas`). Decisions:
    - **Not yet** (keys that do not exist): Ops' dispatch flags (`ops.dispatch.*`) and the reconciliation SLA (`finance.reconciliation.sla_hours`), so they left the SLA page; the date field's 60-day promise bound in Ops (`commerce.orders.max_promise_days` is public; the forms are client components and keep the shipped bound, core-api enforces the setting); CRM's lead promise on web (`crm.*` keys are not public); the guest cart, alternatives, search windows and calculator defaults (`storefront.*`); Ops' quote-review band, low-rating and promotion bounds; the budget bands (CRM picklists stay code, §28).
- **Templates:** `{{settings.<key>}}` in `packages/templating`; `templates/seeds-documents.ts:79` and the OTP, grievance and invitation texts in `templates/seeds.ts` use it.
  - Built (R2-74, templates): `settingKeysIn` lists the keys a template names and `settingsVariable` nests their values; strict rendering fails on a key it was not given, never a blank. core-api's templates refuse a key that is not public on save (`VALIDATION_FAILED`, a test checks every platform seed against the registry) and fill the named values at the render's date (contracts, previews). Comms keeps core-api's public values for a minute (`template-settings.ts`) and fills them when a message goes; a delivery naming one not read yet is retried and a direct send is refused (`SETTINGS_UNAVAILABLE`). The grievance acknowledgement and the reopen window use it. **Not yet:** the OTP expiry and the invitation's lifetime wait for Identity's keys; the non-grievance acknowledgement keeps "within a day" (a ticket kind's own deadline needs the event to carry it).
- **Review fixes (R2-74, 2026-10-23):**
  - **Cookie lifetimes are settings bound to the privacy notice.** `privacy.cookies.referral_days` (7, `web_ref`, back from 90) and `privacy.cookies.attribution_days` (90, `brand_attr`, was `ATTRIBUTION_DAYS`), public, dated, two people, declared in `settings/registry-cookies.ts`; the privacy notice lists all three cookies with the lifetimes in force. web's proxy never waits on core-api: it holds the values and reads them again in the background once a minute (`lib/cookie-days.ts`). `test/policy-keys.test.ts` checks these two in the apps that read them.
  - **Seeded templates move onto the new text.** `seed:templates` also runs `upgradePlatformTemplates`: a platform template still exactly as an older seed left it (the literals each `{{settings.<key>}}` replaced, `SEED_UPGRADES`) gets the new seed as its next published version; one Ops edited, or with a draft waiting, is left alone. The invitation names `identity.invites.ttl_days`.
  - **The SLA page is back for support and Ops:** `GET /admin/settings/slas` answers the keys tagged `sla` and their values in force only; config:read holders read the register as before. `commerce.claims.window_hours` is tagged `sla` again.
  - **Comms states the value its sender enforces (§6).** A sender pins the setting it applies in the message's variables (`settings`): the grievance window a ticket is stamped with (`support.ticket.opened.v1` gains `grievanceResolveDays`), the reopen window at the resolution (`support.ticket.resolved.v1` gains `reopenDays`), and the life Identity gave an invitation. Comms states a pinned value without reading core-api, so these messages go while it is down; an unpinned key keeps the cached public value, then the retry. No shipped-default fallback: a default could state a window no longer enforced. A direct send's replay check comes before the settings are filled.
  - **Templates fail early and closed.** A text that does not parse, or names `settings` without a key, is refused when saved (400 `TEMPLATE_INVALID`), not when a contract is accepted; a render naming a key that is not public fails (422 `TEMPLATE_SETTING_NOT_PUBLIC`).
  - **Also taken from the list below:** `network.kyc.turnaround_working_days` is registered (web and Seller Hub read it); `crm.leads.first_response_minutes` and `crm.business_hours.*` are public and web's lead form states them; Ops' proposal photo picker states `catalogue.proposals.max_photos`.
- **Built (R2-74, remaining services):**
  - **Growth's programme folded in:** `growth_settings` → nine immediate one-person keys (`growth.referrals.customer_reward_paise`, `…customer_min_order_paise`, `…vendor_reward_paise`, `…vendor_min_order_paise`, `…trade_points`; `growth.points.earned_per_hundred`, `…value_paise`, `…expiry_months`, `…min_redeem`), group "Growth › Referral programme", bounds the table's CHECKs (or the route's where it had none; it had no cross-field CHECK, so no group). Migration 0101 copies every saved version as nine active rows from the moment it was saved (row ids `cfv_0000000000000000GS<version><key>`), so the register holds the whole history. A referral keeps the nine values in force when its code was used (`growth_referrals.setting_refs`, read from the register itself in the claim's transaction) and is rewarded at them; `settings_version` keeps the programme's version then. Older referrals were filled from the version they pinned (version 0: the shipped defaults, no row). `/admin/growth/settings` keeps its contract: the version is how many times the nine keys changed (the distinct starts of their rows; a console edit of one counts too), and a save from an older one answers 409 `STALE`, checked on the register under its revision lock.
  - **The S3 wrappers' writes (review findings):** `createAll` writes a batch from one start, compares each value with the register's row in force read in its transaction (not the instance's copy, which may be 10 seconds behind), skips one it already holds and writes a key still at its shipped default, so a first save is recorded (`isDefault` turns false as it did). It takes an optional lock first and an `unchanged` version check. The plan rules are saved under the plan lock taken exclusively, and a contract's `commit` reads them from the register in its transaction (`refsIn`) under the shared lock, so a change on another instance is seen at once. The market-rate floor, vehicle bands and plan rules pages pass every value. The folded tables stay writable for this release (below).
  - **Compatible both ways with the previous release (ADR-0019, review findings):** migrations run before the update and an image rollback runs the previous release again, so for this release 0101's temporary triggers keep the folded tables (`growth_settings`, and 0099's `project_plan_settings`, `pricing_market_rate_settings`, `logistics_vehicle_bands`) and the register in step. *This release to the previous:* a folded key the register activates (a page or the console) is written through when the transaction commits (a deferred trigger, so a batch is written whole): `growth_settings` gains a version holding the nine values in force when they differ from its latest, a single-row table is upserted; a table whose CHECK would refuse the values, or a version taken at the same moment, is left as it was with a warning. Every claim gets `settings_version` = the `growth_settings` version holding its terms (the latest such, else 0 for the shipped defaults), so the previous release's reward pays the pinned terms; this release reads only `setting_refs`. *The previous release to this:* a claim it inserts gets `setting_refs` from the register (the column stays nullable this release); a save it makes in a folded table is copied onto the register, only the values that save changed (against OLD, or the previous `growth_settings` version, or the register for a first row), from one start under the revision lock taken first, made and activated by `system`; nothing is copied back from a write-through (`pg_trigger_depth()`). A previous-release page opened before a newer save and re-sending an older value overwrites it, as two of its own pages always could. Amounts past this release's ceilings (₹1,00,000 a reward, ₹10,00,000 an order) are refused there (its save fails) rather than copied. `test/settings-folds-compat.test.ts` checks the backfill and both directions against Postgres.
  - **Next release (after R2-74 is out everywhere):** a migration sets `growth_referrals.setting_refs` NOT NULL (none is null by then), drops the temporary triggers and functions of 0101 (`growth_referrals_compat`, `settings_fold_write_through`, the four `*_fold_copy` triggers, `settings_fold_*`), makes the four folded tables read-only (a trigger refusing writes) and may `VALIDATE` 0102's `ai_calls_ck`; the release after drops the tables and `settings_version`. The compatibility test goes with the triggers. A local database migrated at an earlier 0101 (its journal `when` moved while it was unpushed) needs `pnpm db:reset`.
  - **Pricing:** `pricing.promotions.min_pay_paise` (dated, two people, never below ₹1: what a seller order still pays, P6, read at the cart's pricing time) and `pricing.promotions.max_benefit_bps` (checked when Ops save a promotion; the route's and the CHECK's 90% stay the hard bound, so Ops' form keeps 90% too). `RESERVATION_TTL_MS` stays code, now derived from the payment window's hard bound (a day) plus an hour: a value read at the sweep would release reservations made under a longer window. The stacking order stays code (one value).
  - Built (R3-04), **Media:** `privacy.retention.room_photos_days` (two people, 1 to 90 days, default the purpose's 30) is read when a customer's room photo is uploaded and kept as its expiry, as for KYC documents; saving the room to a board clears it (own-photo-visualiser.md R2).
  - **Media:** `privacy.retention.kyc_documents_days` (two people, 7 to 180 days, default the purpose's 30) is read when a KYC document is uploaded and kept on it as its expiry (C3); the sweep deletes by that expiry, so no purge reads the setting and a change applies to documents uploaded after it. No statute sets a floor here (purpose limitation sets a ceiling); the week's floor keeps a verification under way its documents.
  - **AI:** `ai.claude.model` (scopes `default` and `purpose`; two people, a deploy-level risk) chooses from `CLAUDE_MODELS` in `@platform/ai` (`claude-opus-5-5`, the default, `claude-opus-5`, `claude-sonnet-5-5`: each takes the request as sent, structured output, `low` to `high` effort, adaptive thinking and the server-side refusal fallback), and the providers refuse any other before a call. Each registered prompt's `ai.purposes.<purpose>.effort` and `…max_tokens` (one person, `ai:manage`; the ceiling 1,000 to 16,000, as the request waits for the whole answer) default to the prompt's own. The gateway reads them at each call (`tuning`); Ops' AI page shows the effort in force. `privacy.retention.ai_calls_days` (two people, 30 to 3,650, default 180) is read by the sweep from the register itself before it deletes anything, so a register that cannot answer stops the sweep. Stay code: the quota counters' 35 days and the page's seven-day window (its DTO's `lastSevenDays`). Open for the owner: whether DPDP Rules r.8(3)'s year applies to the call log, as it does to access logs (the default stays 180, C10).
  - **Search:** `search.offers.dispatch_windows_days`, `search.offers.price_band_edges_paise` (the bands run from zero through each edge, the last open; each list rises, a group check) and `search.synonyms.rules` (Solr lines, lowercase ASCII), declared in `settings/registry-services.ts` and edited with `catalogue:manage`. Search reads them through core-api's internal route as Payments does (`src/settings.ts`, `createRemoteSettings`): a query uses the values held and never waits, the shipped ones until a read succeeds, and a list that does not rise is set aside for the shipped one. The synonyms are read afresh when an index is made (first start, `pnpm --filter @svc/search rebuild`), falling back to those held or shipped, so a change takes effect with the next rebuild; no consumer of `config.setting.activated.v1` triggers one yet. `search.offers.dispatch_windows_days` is public: web's filter offers the windows in force (`dispatchWindowsOf` in `lib/public-settings.ts`, the shipped 1, 3 and 7 when core-api cannot answer); a link naming any whole day count up to 60 goes to Search, which answers one not in force as `ignored`, so no chip shows and the form reads "Any time".
  - **Reviews:** `reviews.limits.max_photos` (checked in the service under the route's six; public, so web's review form states the limit in force, checks it before sending and offers no picker at 0). Decided to stay code: review reject reasons are codes stored on reviews (the reasons are also the published criteria, R6).
  - **Feature switches, decided:** the `*_PROVIDER` values in core-api's `config.ts` stay env. Each feature's off path is "no provider configured", wired once at boot; a runtime `feature.*` switch would need each module to decide what its work in flight does when switched off (a booked video call, a pending e-sign, a shipment), which is a feature per module, not a value. The AI purposes already have Ops' own switch. The owner names a switch a buyer needs, and it is built with that module.
  - **Tidy:** `payments/src/holds/intents.ts` `MAX_SHARES` (20) says what it bounds: an intent's split, a provider bound, with a checkout's ten consignments and their installations within it (inventory §26 #6).
  - **Review findings (remaining services):** a Search rebuild (the command or the route) reads the synonyms afresh before it changes anything and stops with 503 `SETTINGS_UNAVAILABLE` (the command exits 1) when core-api cannot answer, since the index keeps its synonyms for life; only the first index a starting service makes falls back to those held or shipped. A claim takes its terms from one read of the register (`refsIn`); its `settings_version` is 0101's to set (above). A draft promotion is checked against `pricing.promotions.max_benefit_bps` again when activated (a paused one resumes on the terms it ran on, P7). The referral amounts stay one-person, as the programme page always saved them, under realistic ceilings: ₹1,00,000 a reward and ₹10,00,000 a qualifying or minimum order (the old route took any 15 digits of paise; a larger programme is a release). The AI call log records a draft cut short by its output ceiling as `max_tokens` (migration 0102 widens the CHECK); the caller still gets `invalid_output`, and Ops' counts keep their six outcomes, counting it as invalid output.
- **Left after R2-74 (2026-10-23), for a later step** (line numbers of that day):
  - Attribution: done in the review fixes below (`privacy.cookies.attribution_days`).
  - Network: done in the review fixes below (`network.kyc.turnaround_working_days` is registered).
  - Public keys for templates and web copy: done in the review fixes below (the invitation names `identity.invites.ttl_days`; CRM's lead promise is public and web states it). OTP expiry stays code (a security value, §28).
  - Apps: done in the review fixes below (Ops' photo picker states `catalogue.proposals.max_photos`).
  - Next release: `growth_referrals.setting_refs` NOT NULL, the temporary triggers of 0101 dropped, the folded tables read-only (above).
  - DB CHECKs: none relaxed (the decision above); a raise past one is a release with its migration.
- **Verify:** a refunds-policy change bumps the policy version, the page shows the new number from its date, and enforcement follows (fixed clock); the C10 equivalence tests; every suite unchanged.

**S4: branding, cities and document text.**
- **Brand keys:**
  - `brand.*` (names, tagline, description, `legal` with new `pan` and `cin`, email, WhatsApp, support, grievance officer, theme colours, assets);
  - `packages/brand-config/src/brand.config.ts` becomes the shipped defaults, and its zod schema feeds the registry types;
  - domains stay deployment config.
- **Apps:**
  - root layouts, `site-chrome.tsx`, `pwa.ts`, the manifests and icon routes in web, Seller Hub and Ops read brand at runtime;
  - the literal colours in `seller.css`, web `globals.css` and Ops `globals.css` move to tokens;
  - `apps/ops/src/app/(shell)/admin/config/page.tsx` is replaced by the console's Brand group.
- **Services:**
  - Comms `server.ts:44`, `:116`;
  - Payments `invoices/invoices.ts:42`, `:184`, `:340` (issuer at the invoice date, two people);
  - Core-api `scheduling/meetings.ts:31-38`.
- **Cities:** `catalogue.home_city` (`commerce/offer-rules.ts:104`, `apps/web/src/lib/site.ts:6`) and `commerce.samples.next_day_cities` (`sample-rules.ts:16`).
- **Document text:**
  - invoice lines, credit-note reasons, statement and report frames (`payments/invoices/invoices.ts:33-39`, `goods.ts:68`, `commerce/statements.ts:78-91`);
  - the DLT entity id and SMS header;
  - policy bodies to the CMS `policies` collection (`apps/web/src/lib/policies/*.tsx`).
- **Verify:** the S4 Playwright flow; an invoice issued before a legal-name change keeps the old issuer.
- Built (R2-75):
  - **Keys:** 24 `brand.*` settings in `settings/registry-brand.ts`, from the table in `@brand/config` (`BRAND_SETTINGS`, whose shipped values are the defaults, C10): names, `brand.copy.tagline` and `…description`, `brand.legal.*` (entity name, GSTIN, address, new PAN and CIN; dated, two people), the email sender and support address, the support phone, the grievance officer and the theme's seeds (`primary`, `neutral`, `success`, `warning`, `danger`, the new `clay` and `paper`). Keys have three segments, so `brand.tagline` became `brand.copy.tagline`. A new `colour` type (`#rrggbb`) renders as a picker. The sender address needs two people: core-api does not know the mail domain, and an address outside the verified identity stops every email. The registry's text patterns are the brand schema's own (`BRAND_PATTERNS`), so nothing the console accepts is dropped by a reader. `brand.whatsapp.sender_name` is not a setting: nothing sends under it yet.
  - **Payments:** the issuer is read at the invoice's instant with the SACs and kept on the invoice (`platform_issuer`, migration 0022); the PDF prints it with the PAN and CIN, and the home state for CGST/SGST is the GSTIN's on that date. Invoices from before R2-75 print the shipped entity. The line texts are dated settings (`invoice.text.<kind>` and `…goods`).
  - **Documents and messages:** meetings name the product's name now (`brandAt`). Comms reads the name and sender through the internal route (3-second timeout, 30-second cache, refreshed behind the send, one read at a time; until a first read succeeds a send tries again after 1.5 s, and boot retries for at most 10 s; the last values kept when core-api cannot answer). A sender address outside Comms' `MAIL_DOMAIN` is refused and the last good one kept (§7). A non-ASCII sender name or subject becomes RFC 2047 encoded words of at most 75 characters, split between UTF-8 characters and folded within 76-character lines (`comms/src/encoded-words.ts`).
  - **Apps:** each app reads the public settings once per request (`fetchBrand` in `@brand/config`, 1.5 s, the shipped brand when core-api cannot answer) for titles, manifests (per request), chrome, sign-in and the pages and components that name the product, contacts, the legal entity or the grievance officer, the policy texts included. Changed colours reach each root layout as a style element (`themeCssFor` in `@brand/tokens`: `:root:root` outranks the build), with the request's nonce, only when they differ from the shipped ones. `accent` stays the semantic role for the primary action; the clay seed is `--color-clay`. App-specific papers (Seller Hub's and the site's tints) stay app design.
  - **Cities:** `commerce.cities.home` (listing facts, the installation estimate before a site, the site's starting city and the home page's hero) and `commerce.samples.next_day_cities` (a list; next day only within one city), read by Commerce, web and Seller Hub. `@platform/contracts/cities` holds the spelling rule (words joined by one space, a hyphen or a dot), the apps' reading of both keys and the one comparison (trimmed, single spaces, lower case) that core-api, the site and Seller Hub use. A group check needs at least one next-day city, each once; an empty or unusable answer is the shipped city in both apps. The site reads the cities with its other public settings (`public-settings.ts`, one answer). Left: the served cities are CMS content (`cities`, `served`), which core-api does not read, so the home city is not checked against them at save; the site starts in the first served city when the home city is not one. Search's listing facts read the home city at index rebuild only: Search does not consume `config.setting.activated.v1` yet (no route, and the rebuild would race core-api's 10-second cache), so a changed home city reaches the index with the next rebuild (`pnpm --filter @svc/search rebuild`) or the product's next offer change.
  - **Later (R3-01, `cities.md`):** the served cities are core-api's city registry, no longer the CMS's `served` flag (the CMS page adds an intro and localities only); `brand.legal.gstin` and `brand.legal.address` take a `state:<code>` scope, the platform's registration in that state, which Payments issues from for supplies there.
  - **Ops:** the Configuration page shows the brand read only, the deployment's domains, and links to the Brand groups.
  - **Not built, and why:** logos as media (`brand_asset`) and dynamic icon routes (the apps keep their static icons and the tile mark); the policy bodies' move to the CMS and `apps/cms` branding (the owner deferred CMS work, 2026-10-14; the bodies stay in `web` and take the brand in force); the DLT entity id and SMS header (nothing reads them until the SMS provider joins); credit-note reasons (a credit note's request is retried with the same body under its idempotency key, so its words must not change between tries; they describe the supply under Rule 53); statement, contract-annexure and report frames (structure, not company wording: the contract's clauses are already Templates); the Organisation name in the service, priced-service and professional JSON-LD builders still defaults to the shipped brand where pages do not pass one.
- Changed (TF-UI-02 (a), ADR-0025 D3, 2026-10-31): 27 keys. The theme gains `brand.theme.colors.secondary`, `…tertiary` and `…surface` (the warm surface under content). The apps' colour roles are derived from the seeds by `colourRoles` in `@brand/config`, which shades a colour 1% at a time only where text on or in it would miss WCAG AA (Q2). A setting group over the ten theme keys runs `brandColourProblems`: a fill or a text grey the apps would have to change by more than 10% is refused, naming the key and the reason, and `themeCssFor` ignores such colours if one was set before the rule. The runtime theme now writes `--ds-*` palette and role values under `:root:root:not([data-surface='console'])`: Ops is the console surface, whose colours (`theme.console` in `brand.config.ts`) are not settings (Q5).

**S5: yearly rule packs.**
- **Code:** `settings/pack-rules.ts`, the pack routes and console pages, golden cases against `pricing` engines.
- **Reminder:** from 1 March, a sweep reminds Finance through Comms when a statutory key marked `yearly` has no row for the coming 1 April.
- **First pack:** `rule-packs/IN/IN-FY2026-27.json`. It holds:
  - allowed GST rates (0, 0.25, 3, 5, 18, 40%);
  - GST rows for the seeded HSNs and SACs (the fee SAC, freight);
  - TDS (0.1%, 5% without PAN, the 2025 Act label and payment code from 1 April 2026) and TCS 0.5%;
  - the ₹5 lakh ceiling;
  - the e-way bill threshold with known state overrides;
  - every row cited, with golden cases.

  Checked against the gazette with the CA's sign-off (Q16).
- **Verify:** the S5 Playwright flow; a failing golden case blocks activation.
- Built (R2-76): `settings/pack-rules.ts` (pure), `pack-schema.ts`, `packs.ts`, `routes-packs.ts`; migration 0100 (`config_packs` with an append-only guard along the PACK machine that also freezes a reviewed pack's rows and reviewer until it is reopened, `config_reminders`); Pricing's checks in `pricing/pack-cases.ts`; the console's `/settings/packs` pages; `apps/ops/e2e/rule-packs.spec.ts`. Decisions taken in the build:
  - **Rows stay in the manifest until activation**, with their `cfv_` ids assigned at import, instead of drafts in `config_values`: no pack row can be activated, rejected or withdrawn alone through the value routes, nor counted in the approvals queue. Activation inserts the accepted rows as active rows (created by the importer, activated by the second person, `pack_id` set), audited and announced one by one (C8).
  - **A pack carries statutory keys only**, never a policy-bound one (C7 changes those through the console). Every row is cited; an invoice series starts on 1 April 00:00 IST.
  - **The diff** names each row `new`, `changed`, `unchanged`, `present` (that very row is on the register: excluded at import, cannot be accepted) or `conflict` (a row of the key and scope starts at or after it; one starting at the same instant cannot be accepted). `unchanged` rows may be accepted: a year's confirmation, which also stops March's reminder.
  - **C4 for packs:** an accepted row starts on its own date when that is at least five minutes after activation. A date already passed never rewrites history: of a key and scope's passed rows the latest starts five minutes after activation, earlier ones are superseded, and a passed row is skipped when its value is already in force or when the register's row in force then started after the pack's date (staff corrected the value since; the older pack row must not undo it). A passed invoice series row stops the activation (`PACK_STALE`). Before activation the pack page shows each accepted row's plan (on its date, late, skipped or refused) and, for a late row, the gap in which documents keep the old value; activating with a late row needs the activator's explicit confirmation (`acceptLateStart`, else 409 `PACK_LATE_START`). After activation the page shows each row's outcome.
  - **Who:** Finance (`config:tax:manage`) imports, decides, reviews, reopens and rejects; activation needs `config:activate` and `config:tax:manage` (C5, Q3) and someone who neither imported, decided a row of, nor reviewed the pack (`SECOND_PERSON_REQUIRED`). The route table's `config:activate` alone is not enough for statutory values.
  - **At activation**, in one transaction after taking the revision row's lock: the accepted rows are checked against today's registry again (a release may have tightened a bound: 422 `PACK_INVALID`); the register is read again, and an accepted row that now repeats a register row, clashes with one at its instant, or meets a later row nobody reviewed answers 409 `PACK_CONFLICT` (reopen and decide again); the plan is made; then the golden cases run on exactly the rows the plan adds, at the starts it gives them, laid over the register (so a clamped row is checked where it will apply), and the first failure answers 422 `PACK_CASE_FAILED` with the pack left `reviewed`. Every key the plan adds must be read by at least one case (422 `PACK_UNCHECKED`). The pack page and `GET` show the same preview; once active, its cases run on the register alone.
  - **Golden cases:** a pack brings at least one, and each expects at least one result. `value` (a key at an instant), and Pricing's `gstLine` (the split, and whether the rate is in `tax.gst.allowed_rates_bps` then; a line under the platform's fee SAC takes its rate from the register's `tax.gst.fees_rate_bps`, others state theirs, since per-HSN rates live in Pricing's rate table), `feeGst`, `settlement` (TDS, the exemption and TCS through `releaseBreakdown`) and `eway` (the threshold by origin and destination). Each result lists the keys the case read. A date is read as noon IST. Amounts are paise strings. Settings does not import Pricing: `createRulePacks` takes the checks (`taxCases`) from `app.ts`.
  - **Reopen** (`reviewed → draft`, `POST …/packs/:id/reopen`) is added so a decision can change without importing again; `GET /admin/settings/packs` lists the latest 50.
  - **The reminder** runs with core-api's jobs: in March, once per week of the month (days 1-7, 8-14, …), while a statutory key tagged `yearly` (the e-commerce TDS rate, the no-PAN rate, the exemption ceiling, the section label, and GST TCS) has no default row starting on the coming 1 April 00:00 IST. It writes `config_reminders` and `config.rules.due.v1` together; Comms sends `settings.rules_due` to the finance list. **Owner:** apply Terraform's `config.rules.` route to `comms-events`.
  - **The first pack**, `rule-packs/IN/IN-FY2026-27.json`, carries the 22-09-2025 GST rates (0, 0.25, 3, 5, 18, 40%, with 28% kept since tobacco and pan masala stayed at 28% + cess; for the CA), the year's confirmations of the fee GST, the three SACs, TDS 0.1% and 5% without PAN, the ₹5 lakh ceiling, GST TCS 0.5% and the ₹50,000 e-way bill threshold, the Income-tax Act 2025 label from 1 April 2026, and intra-state thresholds of ₹1 lakh for Delhi, Maharashtra and Tamil Nadu, with sixteen golden cases dated 15 March 2027 (so they hold whenever in the year it is activated), each key it carries read by at least one. Its note says it awaits the CA (Q16): several citations name the notification to be confirmed, and the 2025 Act's exact table entry and payment code are open. GST rates per HSN stay in `tax_rates` (S2 did not move them onto the register), so the pack has no per-HSN rows; the TDS payment code has no key yet.
