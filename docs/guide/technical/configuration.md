# Configuration

How to shape a deployment without changing code: business settings, definition items,
configuration packages, rule packs, cities, languages, the brand and feature switches.
Provider credentials and infrastructure are deployment settings, covered in
[integrations.md](integrations.md) and [deployment.md](deployment.md).

The rule the platform follows: a business choice is configuration wherever it can be; code holds
only what configuration cannot express (security values, time zone, currency, engines).

## The layers

```mermaid
flowchart TB
  env["Environment variables<br/>PLATFORM_MODE, PLATFORM_EDITION,<br/>*_PROVIDER, URLs, secrets"]
  build["Build-time brand<br/>packages/brand-config: domains, fonts, assets"]
  settings["Settings register<br/>899 typed keys, dated, two-person activation"]
  items["Definition items<br/>custom fields, approval policies,<br/>automations, document templates, providers ..."]
  packs["Rule packs<br/>statutory rates by financial year"]
  pkgs["Configuration packages<br/>move settings and items between deployments"]
  env --> runtime((Running deployment))
  build --> runtime
  settings --> runtime
  items --> runtime
  packs --> settings
  pkgs --> settings & items
```

Design notes: [configuration.md](../../design/configuration.md) (the settings register),
[adaptability.md](../../design/adaptability.md) (definition items, packages, previews, versions),
[configuration-inventory.md](../../design/configuration-inventory.md) (every business value and
where it lives), [config-console-screens.md](../../design/config-console-screens.md) (the Ops
screens).

## Settings

- **Defined in code, valued in data.** Each core-api module declares its settings with
  `defineSetting` in `services/core-api/src/modules/<module>/settings.ts`; shared ones (brand,
  services, compliance, cookies) are in `modules/settings/registry-*.ts`. All are collected in
  `services/core-api/src/registries.ts`. There are 899 keys today (listed in
  `services/core-api/test/route-snapshot.json`), the other product's included; commerce is the
  largest group.
- **Typed and bounded.** Each key has a type (integer, basis points, paise, duration, enum, list,
  text, colour, boolean, object), bounds, a kind (statutory, commercial or brand), the scopes it may
  vary by (state, category, service, party, tier and others) and the permission needed to edit it.
  A bad value is refused (`SETTING_INVALID`). The registry is checked at boot.
- **Dated and append-only.** Values are rows in `config_values` with a `valid_from`. A document
  reads the value in force on its own date and keeps a reference to the row it used, so changing a
  rate never changes an issued invoice.
- **Two people.** Statutory keys, dated keys and the legal identity always need a second person to
  activate; nobody activates their own change. Money, tax and policy changes also need a fresh
  preview of their effect.
- **Versioned and audited.** Each activation records a configuration version an admin can roll
  back to, writes an audit row and publishes `config.setting.activated.v1`.
- **Edited in Ops** at `/settings` (`apps/ops/src/app/(settings)/settings/`). Opening it needs
  `config:read`; each form checks its key's permission (`config:manage`, `config:brand:manage`,
  `config:tax:manage`, or a module's own). Admins and finance hold `config:activate`.

## Definition items

Structure that differs between businesses is held as items in `config_items`, edited in Ops under
Settings, with the same draft, preview, activate and version cycle as settings. The item kinds:
custom fields, translation packs, approval policies, automations, webhook endpoints, document
templates and provider instances. Stage templates, enquiry lines, quote terms and permit templates
are registered too; they belong to the other product and are not used here. Approval policies can sit in front of the processes listed in `APPROVAL_PROCESSES`
(`services/core-api/src/registries.ts`). See [adaptability.md](../../design/adaptability.md).

## Configuration packages

A package is a JSON file of settings and items that moves one deployment's choices to another.

- Shipped packages are in `config-packages/`:
  - `default-choices.json`: a handful of commercial defaults (review replies, inbox retention, a
    care contact on disclosures, required licences per service line).
- **Never in a package:** statutory values, the legal identity, the grievance officer, secrets and
  personal data.
- **Applying one:** import it in Ops at `/settings/packages`. The import becomes drafts with a
  diff; accept or exclude each item; a second person activates the whole import in one transaction.
- **Between environments:**
  - `pnpm config:diff` compares two package files, or a file with a live deployment;
  - `pnpm config:promote` copies staging's configuration to production as drafts only;
  - `pnpm config:refresh` copies production's configuration to staging.
  The script is `services/core-api/scripts/config-packages.ts`; staff tokens come from
  `CONFIG_SOURCE_TOKEN`, `CONFIG_TARGET_TOKEN` and `CONFIG_ACTIVATOR_TOKEN`.

## Rule packs

Statutory values by country and financial year, in `rule-packs/IN/`:

| File | Holds |
|---|---|
| `IN-FY2026-27.json` | GST rates allowed, GST on fees, SAC codes, e-way bill thresholds by state, GST TCS, e-commerce TDS, the no-PAN rate; each row cited, with golden test cases |
| `IN-FY2026-27.v2.json` | The same values in the newer statutory-pack format: GST states, levies, withholding heads, e-invoicing, per-HSN rates; a manifest with sources and a sign-off block |
| `IN-DEFAULTS-FY2026-27.json` | Income-tax labels and form names, TDS values |

A pack is uploaded in Ops at `/settings/packs` (`config:tax:manage`), stored with its SHA-256,
diffed row by row, and activated by a second person; activation fails if any golden case fails.
Code: `services/core-api/src/modules/settings/pack-*.ts`. A new financial year is a new pack, not
a code change. The v2 file's sign-off block awaits a chartered accountant's review.

## Cities

A city is a row in the city registry: slug, name, state, status (`planned`, `live`, `paused`) and
PIN-code prefixes. Admins add, launch, pause and resume cities in Ops at `/admin/cities`
(`cities:manage`). Launching is refused until the legal identity has a GSTIN and address in force
for that state. Staff can be limited to cities. Design: [cities.md](../../design/cities.md).

## Languages

- English, Hindi and Kannada ship in the web app; Seller Hub and Ops are English.
- **Adding a language without code:** add it from the known list at Ops `/settings/languages`
  (the `i18n.languages.list` setting, two people), then import a translation pack (CSV or JSON).
  The pack is checked against the build's i18n manifest: unknown keys, broken placeholders and text
  in the wrong script are refused. A language goes live only with a reviewed pack in force.
- The shipped Hindi and Kannada are machine drafts until a translator signs them off: their
  message templates are seeded unpublished and their pages are kept out of search indexes
  ([i18n.md](../../design/i18n.md)).
- How the catalogues work in code: [implementation.md](implementation.md#languages-en-hi-kn).

## Brand and theme

The shipped brand is a placeholder ("Acme Build") so that every name, address and identifier is
obviously a stand-in.

| What | Where it is set | When it takes effect |
|---|---|---|
| Product and app names, tagline, legal entity (name, GSTIN, PAN, CIN, address), email senders, support phone, grievance officer, ten site colours | Ops Settings, `brand.*` keys (`config:brand:manage`; legal keys dated and two-person) | Apps re-read `GET /v1/settings/public` every 60 seconds |
| Domains, fonts, shape, text greys, the Ops console's colours | `packages/brand-config/src/brand.config.ts` | Build |
| Logo, mark, favicon, app icon | `packages/brand-config/assets/` | Build |
| Design tokens | `pnpm tokens:build` from the brand's seeds into `packages/design-tokens/src/generated/` | Build |

A colour that fails WCAG AA contrast is refused (`packages/brand-config/src/colour.ts`).

**Branding a new deployment:**

1. Set the domains, fonts and assets in `packages/brand-config` and run `pnpm tokens:build`.
2. Build and deploy.
3. In Ops Settings, set the `brand.*` names, senders and support line; propose the legal identity
   and have a second person activate it.
4. Add and launch the cities.
5. Import the configuration packages that fit, and the current rule pack.

The guard test `packages/brand-config/test/no-old-brand.test.ts` fails if a name the product must
not carry appears anywhere in the repository. Design: [re-skin.md](../../design/re-skin.md).

## Feature switches

- **Edition.** `PLATFORM_EDITION` says which product the deployment is: `materials` (the default
  in this code, `DEFAULT_EDITION` in `packages/kernel/src/edition.ts`), `projects` or `combined`.
  Every service reads it once at start; a value that is not an edition stops the service. An
  edition hides and refuses; it never deletes, and every table stays
  ([editions.md](../../design/editions.md)). The tables this product uses and leaves empty are in
  [materials-tables.md](../../product/materials-tables.md).
- **Platform mode.** `PLATFORM_MODE=saas` (a marketplace with many sellers) or `company` (one
  company is the operator). Company mode turns off partner self-onboarding and the public
  directory (`packages/kernel/src/platform-mode.ts`, [platform-mode.md](../../design/platform-mode.md)).
- **The feature catalogue.** Boolean `*.enabled` settings listed in
  `services/core-api/src/feature-catalogue.ts`, switched at Ops `/settings/features`. The other
  product's switches are left out of this build (`builtCatalogue`). Examples: purchase orders,
  invoice matching, rate agreements, site stock, bank transfers, supplier credit, invoice
  discounting, price watch, rentals. A switch missing from the catalogue fails boot.
- **Statutory guards** (not features): cash receipts and MSME payment terms are settings that must
  match the operator's legal position.
- **Providers.** A capability whose provider is unset is off (for example logistics and
  lending). See [integrations.md](integrations.md).

## What is not configurable

- Staff and organisation roles and their permissions are code
  (`services/identity/src/roles.ts`, `packages/authz/src/permissions.ts`). Assigning roles and
  limiting staff to cities is configuration.
- Several companies in one deployment: one deployment serves one operator.
- Logos at runtime: assets are build-time.
