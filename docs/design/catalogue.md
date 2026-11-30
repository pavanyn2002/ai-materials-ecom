# Catalogue — design

| | |
|---|---|
| **Status** | v0.3, 2026-10-14: built. Slice A: categories, products, variants, import, public reads. Slice B: services, work items, collections |
| **Plan task** | R1-05 |
| **Inputs** | PRD §5.1 (category list, canonical products and variants), §8 (catalogue upload), §9 (catalogue and merchandising in Ops), §14.2; R1 plan D6, D16, T1, T2, T3, §5.4, §5.9; compliance note §2.8 (marketplace model), §5.3 (labour-only work); `docs/design/pricing.md` (GST by HSN/SAC); `docs/design/media.md` (catalogue images); `docs/design/network.md` (trades) |
| **Deployable** | `services/core-api` module `catalogue` |

---

## 1. Purpose and boundary

Catalogue holds **what {Brand} lists**: the category tree with each category's attribute schema and compliance rules, canonical products and their variants with the declarations the law needs on a product page, the services and work items that quotes and rate cards are built from, and curated collections. It is the source of truth for product facts; search (R1-06) is rebuilt from it.

It does **not**:
- hold prices, stock or sellers' offers (Commerce, R1-12, `offers.md`; Wave 1 prices come from the anchor seller's price list in R1-11, whose rows are now city-wide offers). MRP is a declared product fact, not a price; an offer may declare its own stock's MRP (`offers.md` Q12). Offers are keyed by variant, and the offers file sync finds variants by SKU (I2);
- compute tax (Pricing). Catalogue only refuses to publish a product whose HSN has no GST rate;
- search (R1-06), or moderate seller-submitted listings (R1-48, Wave 2). In Wave 1 Ops writes the catalogue (D16);
- store files (Documents & Media). Products refer to `catalogue_image` media objects.

| # | Invariant |
|---|---|
| I1 | An `active` product satisfies its category's effective schema: every required attribute is present on the product and on every active variant, every value has its declared type and allowed option, and no unknown key is present. Drafts may be incomplete; publishing, and saving an active product, are refused with every problem listed |
| I2 | Within a product, no two active variants have the same variant-attribute values. Variant SKUs are unique across the catalogue and never reused; a variant is discontinued, never deleted. A variant stays with its product, except when Ops merge a duplicate product into another (buyer-extras.md DL13, D12) |
| I3 | A product in a category under Legal Metrology (packaged goods) is active only with its declarations: generic name, manufacturer or packer name and address, country of origin (and the importer's name and address when not India), consumer-care contact, and on every active variant the MRP and net quantity |
| I4 | A product in a category under a BIS Quality Control Order is active only with a licence or registration number of the category's scheme, valid on the day it is published or saved |
| I5 | An active product has a 4-, 6- or 8-digit HSN for which Pricing has a GST rate today |
| I6 | Products live only in leaf categories; the tree is at most three levels deep; a child category never redefines an attribute key its ancestors define |
| I7 | The quality score is 100 minus the sum of its listed deductions, never below 0; every deduction names its reason |
| I8 | Every write and transition is audited. Product and category writes also publish a `catalogue.*` event in the same transaction, with ids only |
| I9 | A service names one of Network's trades and a SAC code that Pricing has a GST rate for. A service is archived only once its work items are, and an archived service takes no active work item |
| I10 | A work item keeps its service, unit and materials flag for ever (rate cards and sent quotes price by them); services and work items are archived, never deleted. Database guards enforce both |
| I11 | A published collection holds only active products when it is saved or published. A product unpublished later is skipped on the storefront rather than unpublishing the collection |

## 2. Data model (`core_api` schema)

No table holds personal data. A manufacturer's address is a business address.

**`catalogue_categories`** (`cat_…`)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | Pricing scopes use `category:<id>` |
| `parent_id` | text null FK | Null for top level; fixed at creation |
| `slug` | text unique | URL segment, `^[a-z0-9]+(-[a-z0-9]+)*$` |
| `name` | text | |
| `position` | int | Order among siblings |
| `status` | `active` · `archived` | |
| `attributes` | jsonb | This level's attribute definitions (§2.1) |
| `legal_metrology` | boolean | Packaged goods: declarations required (I3). Inherited: true if any ancestor is true |
| `bis_scheme` | `licence` · `registration` null | Under a Quality Control Order: an ISI licence (`CM/L-…`) or a CRS registration (`R-…`). The nearest ancestor with a scheme decides |
| `bis_standard` | text null | The Indian Standard, e.g. `IS 303`, shown on the product page |
| `created_by`, `created_at`, `updated_at` | | |

**2.1 Attribute definition** (each element of `attributes`):

| Field | Notes |
|---|---|
| `key` | `^[a-z][a-z0-9_]{0,39}$`, unique along the category's ancestry (I6) |
| `label` | Shown to people |
| `type` | `text` · `number` · `boolean` · `enum` · `multi_enum` |
| `unit` | Numbers only, e.g. `mm` |
| `options` | Enums only, 1 to 100 values |
| `level` | `product` (one value per product) or `variant` (the variant axes: size, finish, thickness, colour) |
| `required` | Blocks publishing when missing (I1) |
| `facet` | Search filters on it (R1-06) |

**`catalogue_products`** (`prd_…`)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `category_id` | text FK | A leaf (I6) |
| `slug` | text unique | |
| `title`, `brand`, `description` | text | `brand` and `description` may be empty in drafts |
| `hsn` | text | 4, 6 or 8 digits (I5) |
| `attributes` | jsonb | Product-level values |
| `image_ids` | text[] | `med_…` of purpose `catalogue_image`, in display order, at most 12 |
| `generic_name`, `manufacturer_name`, `manufacturer_address`, `country_of_origin`, `importer_name`, `importer_address`, `consumer_care` | text null | Legal Metrology (I3). Country is ISO 3166 alpha-2 |
| `bis_number`, `bis_valid_until` | text null, date null | I4 |
| `status` | §3 | |
| `version` | int | +1 on every change; the search indexer ignores older versions |
| `published_at` | timestamptz null | First publication |
| `created_by`, `created_at`, `updated_at` | | |

Indexes: (`category_id`, `status`), (`status`, `updated_at`).

**`catalogue_variants`** (`var_…`)

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `product_id` | text FK | |
| `sku` | text unique | `^[A-Z0-9][A-Z0-9-]{2,39}$`, platform SKU, the variant's identity in writes and imports |
| `attributes` | jsonb | Variant-level values |
| `gtin` | text null | EAN-8/12/13/14 with a valid check digit |
| `mrp_paise` | bigint null | I3 |
| `net_quantity`, `net_quantity_unit` | numeric(12,3) null, text null | I3; units `g`, `kg`, `ml`, `l`, `mm`, `cm`, `m`, `m2`, `pcs` |
| `status` | `active` · `discontinued` | |
| `position` | int | |

**`catalogue_services`** (slice B): `code` PK (snake_case, e.g. `tiling`), `name`, `trade` (Network's `TRADES`), `sac_code` (`99xxxx`), `description`, `status` (`active` · `archived`), `position`.

**`catalogue_work_items`** (`wki_…`, slice B): `service_code` FK, `name` (unique within the service), `unit` (`sqft`, `sqm`, `rft`, `rmt`, `nos`, `point`, `set`, `lot`, `kg`, `litre`, `bag`, `day`, `visit`, `hour`), `description`, `includes_materials` (supply and install; Projects never gives such a line to an unregistered vendor, compliance §5.3), `status`, `position`.

**`catalogue_collections`** (`col_…`, slice B): `slug` unique, `title`, `description`, `status` (§3), `product_ids` in display order (at most 60), `published_at`.

## 3. State machines

**Product**

| From → to | Trigger | Who | Side effects |
|---|---|---|---|
| `draft` → `active` | publish | `catalogue:manage` | I1–I5 checked; `published_at` set the first time |
| `active` → `draft` | unpublish | `catalogue:manage` | Leaves the storefront and search |
| `draft`/`active` → `archived` | archive | `catalogue:manage` | Leaves the storefront; orders that refer to it keep their snapshot |
| `archived` → `draft` | restore | `catalogue:manage` | |

Every transition bumps `version`, writes an audit row and publishes `catalogue.product.changed.v1`. An undeclared move returns 409 `INVALID_TRANSITION`.

**Category**: `active` → `archived` only when it has no active child and no active product; `archived` → `active` only under an active parent.

**Variant**: `active` ↔ `discontinued`, by listing or leaving out its SKU in a product save.

**Service and work item**: `active` ↔ `archived` (I9).

**Collection**: `draft` → `published` (I11; not empty) · `published` → `draft` · `draft`/`published` → `archived` · `archived` → `draft`.

## 4. API

**Ops** (staff):

| Route | Auth | Purpose |
|---|---|---|
| `GET /admin/catalogue/categories` | `catalogue:read` | The whole tree with configuration |
| `POST /admin/catalogue/categories` | `catalogue:manage` | Create (I6) |
| `PUT /admin/catalogue/categories/:id` | `catalogue:manage` | Name, slug, position, attributes, compliance |
| `POST /admin/catalogue/categories/:id/status` | `catalogue:manage` | Archive or restore |
| `GET /admin/catalogue/products?categoryId=&status=&cursor=` | `catalogue:read` | Page of 50, newest change first, with problem counts and quality scores |
| `GET /admin/catalogue/products/:id` | `catalogue:read` | Product, variants, problems, quality |
| `POST /admin/catalogue/products` | `catalogue:manage` | Create a draft |
| `PUT /admin/catalogue/products/:id` | `catalogue:manage` | Replace the product and its variant list; `version` must match (409 otherwise) |
| `POST /admin/catalogue/products/:id/status` | `catalogue:manage` | `active`, `draft` or `archived` |
| `POST /admin/catalogue/import` | `catalogue:manage` | Up to 200 products upserted by slug, as drafts; `dryRun` validates only; one result per row. How Ops loads an anchor seller's range (D16) |

**Public** (no sign-in, rate-limited): `GET /v1/catalogue/categories` (active tree with facet attributes), `GET /v1/catalogue/categories/:slug/products?cursor=` (active products, page of 24), `GET /v1/catalogue/products/:slug` (an active product with its active variants, declarations and image URLs). Archived and draft products are 404.

Slice B, with the same permissions: `GET`/`POST /admin/catalogue/services`, `PUT /admin/catalogue/services/:code`, `POST /admin/catalogue/services/:code/status`, `POST /admin/catalogue/services/:code/work-items`, `PUT /admin/catalogue/work-items/:id` (name, description, position, status), and `GET`/`POST /admin/catalogue/collections`, `PUT /admin/catalogue/collections/:id`, `POST /admin/catalogue/collections/:id/status`. Public: `GET /v1/catalogue/services` (active services with active work items, without SAC codes) and `GET /v1/catalogue/collections/:slug` (a published collection as product cards).

**Search's export** (R1-06, `search.md` §4): `GET /internal/catalogue/search-documents`, for service clients with `catalogue:export` (Search's own client only). Findable products (active, under live categories) as search documents with their `version`: by `ids` (comma-separated, at most 200), or a page by id (`after`, `limit` ≤ 200, optionally `categoryId` for everything at or below a category). Ids asked for that are not findable come back in `gone` with their current version, so search deletes them at that version. Built in `search-export.ts` and `routes-search-export.ts`.

New permissions: `catalogue:read` (admin, ops, support, finance), `catalogue:manage` (admin, ops) and `catalogue:export` (Search's service client).

## 5. Events

Published (outbox, same transaction as the write):
- `catalogue.product.changed.v1` `{ productId, categoryId, status, version }` on every product write and transition;
- `catalogue.category.changed.v1` `{ categoryId, status }` on every category write.

The search indexer (R1-06) re-reads the product from the search export (§4), and drops a message whose `version` is older than the one it holds; a category event re-reads the category's products. Locally core-api routes `catalogue.` to the `search-events` queue. Nothing is consumed here.

## 6. Calls to other modules and providers

- **Pricing** (`index.ts`, in process): `hsnRate(hsn, at)`, the GST rate for the HSN, trying the full code, then its first 6 and first 4 digits. Pricing gains this resolver so the price later uses the same rule as the publish check (I5).
- **Documents & Media** (`index.ts`, in process): `publicImages(ids)`, the status and public URLs of `catalogue_image` objects. Saving refers only to platform-owned `catalogue_image` objects; images not yet `ready` are kept and counted against quality, and the public page shows only ready ones.
- **Network** (`index.ts`): `TRADE_CODES`, the codes a service's trade comes from. Pricing's `hsnRate` also checks a service's SAC code (I9).

No third-party provider.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Two Ops users save the same product | Row lock plus `version` check: the second gets 409 `VERSION_CONFLICT` and reloads |
| A category's schema changes under active products | Allowed. Affected products keep selling; their problems show in Ops' list and detail, and their next save or publish must fix them |
| Pricing has no rate for the HSN | Publish refused with an `hsn` problem (I5) |
| An image id is unknown, private or not a catalogue image | 422 `CATALOGUE_IMAGE_INVALID` on save |
| Import row fails | That row reports its problems; the others still apply. Re-running the same file is idempotent (upsert by slug and SKU) |
| A SKU already belongs to another product | 409 `SKU_TAKEN` |

## 8. Tests

- Pure unit tests (`rules.ts`): schema merging along the ancestry, value checks per type, required attributes on product and variant, duplicate variant axes, Legal Metrology and BIS rules, GTIN check digits, and the quality score (property test: score = 100 − Σ deductions, clamped at 0; every deduction has a code and a message).
- Integration tests: permissions (401/403), tree rules (depth, leaf-only, inherited keys), the plan's verify (a variant without its required attributes is refused; a product in a QCO category without a BIS licence is refused; the quality score explains each deduction), version conflicts, SKU uniqueness, transitions with audit rows and outbox events, public reads hiding drafts and archived products, import with dry run and idempotent re-run.
- Coverage: core-api's 80% gate; `rules.ts` ≥ 90% branches.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Which categories fall under Quality Control Orders? | Seeded: plywood and boards (ISI licence, IS 303) and lighting (CRS registration, IS 16102). Since FG-04 the Orders are a setting naming categories by slug (`catalogue.bis.qco_categories`: cement, steel bars, structural steel, wires and cables, switches, plywood and boards, LED lighting; `bis-rera-listings.md`); a scheme Ops set on a category wins. CA/lawyer confirm the list |
| Q2 | Do products need an image to publish? | **No**: Wave 1 materials lists come from quotes, not the storefront. A missing image costs 30 quality points; Wave 2 can make it a rule |
| Q3 | Who writes the catalogue in Wave 1? | **Ops only** (D16). Seller-submitted listings and their moderation queue come with R1-30 and R1-48. Built in R1-48: sellers propose products, Ops accept them into drafts (marketplace-operations.md M4) |
