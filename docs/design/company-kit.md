# Company setup kit (FE-10)

The product is sold as IP to a construction company or run as SaaS (`PLATFORM_MODE`). Either way, a
new company has to make the same changes before its first customer: brand, logos, legal identity,
cities, service lines, feature switches and providers. Before FE-10 these lived in five places
(a TypeScript file, an asset folder, the Settings console, the city registry and the environment)
with no single checklist and no check that they were done. The kit puts them in one folder, checks
them, and applies them through the platform's existing mechanisms. It adds no new runtime behaviour.

Guide for the people doing it: [Set up for a new company](../guide/technical/new-company.md).

## 1. Decisions

| # | Decision | Why |
|---|---|---|
| K1 | The kit is a folder in the repository (`company-kit/`), edited in place. | A company that buys the IP owns its copy; a SaaS operator is one company. Reviewable in a pull request like any change. |
| K2 | `brand.json` becomes the **build-time** brand (`packages/brand-config/src/brand.config.ts`). | The `brand.*` settings take their defaults from it, so a fresh deployment starts with the company's names, legal identity and colours with nothing to activate. Runtime changes stay in the Settings console. |
| K3 | The legal identity is never sent in a configuration package. | Packages refuse it (`NOT_CARRIED`: statutory, A8). Building it in keeps it reviewed in code and printed from one source. |
| K4 | `configuration.json` is a plain `{ settings }` map that the kit turns into a `brand:config-package/1` package, imported and its entries **accepted** by the person applying it; a **second person activates** the import in Ops. | The import's own maker-checker rule (adaptability.md §10.1) is the safeguard; the kit never activates. |
| K5 | Cities are created **planned**; service lines are created as the console creates them. | Launching a city needs the legal identity in force for its state (cities.md); service lines only reach customers in a live city. |
| K6 | `providers.env` names providers and the deployment's shape only. | Credentials belong in the secret store by name (integrations.md). The kit refuses nothing else but warns. |
| K7 | `--production` turns placeholders, empty logo slots and stand-in providers into errors. | The template passes `kit:check` as shipped, so CI keeps it valid; a production deployment cannot ship the placeholder. |
| K8 | Runtime logos and company-defined roles are out of scope (owner, 2026-12-01). | Apps carry icons in `public/`; roles are code. |

## 2. The folder

| File | Holds |
|---|---|
| `brand.json` | `@brand/config`'s `BrandConfig`, as JSON. As shipped, equal to the placeholder brand (a test holds them equal). |
| `logos/` | Six slots (§2.2). |
| `configuration.json` | `{ "settings": { "<key>[@scope]": value } }`. |
| `company.json` | `{ "cities": [...], "serviceLines": [...] }`, in the bodies of `POST /admin/cities` and `POST /admin/catalogue/services`. |
| `providers.env` | `PLATFORM_MODE`, `PLATFORM_EDITION` and every `*_PROVIDER` variable. |

### 2.2 Logo slots

`logo.png` (wide, ≥ 480 px), `logo-mark.png` (square, ≥ 512 px), `icon-512.png`, `icon-192.png`,
`apple-touch-icon.png` (exact sizes) and `favicon.ico`. Checked by their headers only (no image
library). Copied to `packages/brand-config/assets/` and each app's `public/`; an app the product
lacks (Pro in Materials, Seller Hub in Projects) is skipped. An empty slot keeps the image in the
tree.

## 3. Code

| Where | What |
|---|---|
| `packages/company-kit` (`@platform/company-kit`, tooling: imports only `@brand/config` and platform-shared packages) | Reading and checking the kit (`checkKit`), the build plan, the package, the CLI (`runKitCli`, all I/O injected) and the adapter contract (`./adapter-contract`). |
| `services/core-api/scripts/company-setup.ts` | `applyCompanySetup`: the online step, through Ops' routes with one staff session. Tested against the core-api harness. |
| `scripts/kit.ts` | `pnpm kit:check` / `pnpm kit:apply`: wires the two to the tree, child processes and the network. |
| `packages/company-kit/adapter-starter/` | An interface, a stand-in and a real-adapter skeleton for one kind (SMS), with `describeAdapterContract`. |

## 4. Checks (`pnpm kit:check [--production]`)

An error stops `kit:apply`; a warning does not. "For production" below means an error with
`--production` and a warning without.

### 4.1 Brand

- `BrandConfig`'s schema (formats of GSTIN, PAN, CIN, phones, e-mails, colours, shadows).
- The contrast rule (ADR-0025 D3) for the site's and the console's colours: `colourProblems`.
- `assets` names the files the kit writes.
- For production: staging and production addresses over https; no placeholder identifier and no
  address on a reserved host (`example.com`, `.test`, …).

### 4.2 Legal identity

The GSTIN's state code is in use, its check character is right (GSTN's mod-36 scheme), and the PAN
is the one it carries (characters 3 to 12).

### 4.3 Providers

Every `*_PROVIDER` variable is named with a value its service accepts (a test holds the kit's table
equal to each service's `config.ts`); optional ones may be empty. Stand-ins (`log`, `mock`) are for
production. Where the release ships no real adapter (SMS, WhatsApp, identity checks, GSTIN lookups
in this release) the finding points to the adapter starter: `--production` cannot pass until the
company adds one.

### 4.4 Configuration

Keys are setting keys; never `brand.*` (that is `brand.json`) or what packages never carry. The
server's import is the full check (registered key, value in bounds), reported per key by
`kit:apply`. A core-api test imports the shipped template's settings.

### 4.5 Company

Cities: slug, name, a GST state code in use, PIN-code prefixes not nested, no reserved or repeated
slug; a warning when a city's state differs from the GSTIN's (launching it needs a registration
there). Service lines: codes, trade, SAC; refused in an edition without service lines (Materials).

## 5. Applying (`pnpm kit:apply [--dry-run] [--api URL]`)

### 5.1 The build

Writes `brand.config.ts` (formatted with Prettier) and the logos, then runs `pnpm tokens:build`.
The change is an ordinary commit; the next release carries it.

### 5.2 A running deployment

With `--api` and a staff session in `KIT_TOKEN` (`customise:manage`, `config:manage`,
`cities:manage`, `catalogue:manage` and each setting's own permission):

1. **Configuration.** If an earlier kit import is still open, nothing new is sent. Otherwise the
   package is imported; each new or changed entry without problems is accepted as a draft; a
   conflict (changed here since) and an entry with problems are listed for a person. A second
   person activates the import in Ops (`/settings/packages/<id>`).
2. **Cities** missing from the registry are created planned.
3. **Service lines** missing from the catalogue are created.

Run again, it skips what is in force or already there. It stops at the first refusal and names the
API's error code.

## 6. Products

`company-kit/` is in every product. The cut rewrites `providers.env`'s `PLATFORM_EDITION` to the
product (`scripts/product-manifest.json`, `defaults`). The template's settings and city are in the
shared base; its service lines are empty, so every product's template passes.
