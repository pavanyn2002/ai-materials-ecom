# Templates: renderers — design

| | |
|---|---|
| **Status** | v0.3, 2026-10-14: built (slices A and B) |
| **Plan task** | R1-20 |
| **Inputs** | PRD §10 (templates and productivity); R1 plan R1-20, R1-21, R1-26, R1-43; `docs/design/communications.md` §3 (the R0 template model and `message`); `docs/design/catalogue.md` (category attributes) |
| **Deployable** | `services/core-api` module `templates` (content schemas, renderers) |

---

## 1. Purpose and boundary

R0 stores and versions every template type, but only `message` has a content shape and a renderer. R1-20 gives the R1 types theirs. This product uses **`macro`, `catalogue_upload` and `view`**. A renderer turns a published (or draft, for preview) version plus variables into a finished, typed document.

The templates module is shared, so it also holds the other product's types (`quote`, `plan`, `contract`, `checklist`) and Pricing's rate library (rate cards per work item and city, which quote templates read). The starter plans and inspection checklists are still seeded in every edition, though nothing here uses them; the contract is seeded only with the other product (`part` in `seeds-documents.ts`). The rate library's tables (`pricing_rate_cards`, `pricing_rates`) stay empty ([materials-tables.md](../product/materials-tables.md)). This note does not describe them.

It does **not**:
- send or store documents: Documents & Media renders PDFs;
- run the actions a support macro names (Support desk, R1-43), or the queries a saved view describes (each module's list route does);
- render `boq` and `board` (R2): their content is typed (`BoqContent`, boq.md; `BoardContent`, client-boards.md Q4: a room and up to 60 products by slug, each with an optional SKU, quantity and spec) and read by Commerce's BOQ imports and Boards, which make their own rows and items from it.

| # | Invariant |
|---|---|
| T1 | A template version's content must match its type's schema to be saved, and a published version never changes (R0, kept) |
| T2 | Rendering is pure and deterministic: the same version, variables and inputs give the same document. Every type renders its own `example` |
| T7 | A variables schema written by an organisation or a person is untrusted (SVC-10): no `pattern` outside `VETTED_PATTERNS` (the platform's own), no `patternProperties`, no `format` outside `VETTED_FORMATS` (not `regex` or `url`), no `uniqueItems`, no `$id`, `$schema` or other `$` keyword but local `$ref` (`#…`), `$defs` and `$comment`; at most 16 KB and 16 levels. It reports the first variables error only. Platform schemas keep everything. Every schema compiles on its own Ajv instance, and validators are cached by schema content, at most 256 (`@platform/templating`) |

## 2. Content schemas (`modules/templates/content/*.ts`, zod, one per type)

| Type | Content | Variables at render |
|---|---|---|
| `macro` | `title`; `reply` (`{{expressions}}`); `actions[]` from a fixed list (`refund`, `reschedule`, `escalate`, `close`), each with fixed parameters | the ticket's variables (`customerName`, `orderRef`, …) |
| `catalogue_upload` | `categoryId`; optional extra `columns` and per-column `help` | none; the renderer reads the category's attributes from Catalogue |
| `view` | `resource` (a registered list: `crm.leads`, `scheduling.bookings`, …); `filters` (only that resource's query parameters); `sort`; `columns` | none; renders the validated query |

Each seeded template has an `example` beside it (`seeds-documents.ts`). Upload templates are not seeded: they name catalogue categories, whose ids exist only once the catalogue is set up. Ops create them.

## 3. Renderers (`modules/templates/render/*.ts`, pure)

| Type | Output |
|---|---|
| `macro` | The reply text and the actions with their parameters |
| `catalogue_upload` | Columns (`slug`, `name`, then each required and optional attribute with its type, unit and allowed values), a CSV header row and an example row, ready for Catalogue's import (R1-05) |
| `view` | The query object, checked against the resource's parameter schema |

`POST …/templates/:id/render` keeps its route and returns `{ version, type, document }` for every type (`message` keeps `channels`).

## 5. Events

None new. Template events stay as in R0 (`templates.version.published.v1`, `templates.template.unpublished.v1`).

## 6. Calls to other modules

Catalogue: category attributes, through ports passed in by `app.ts`.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| An organisation saves a schema with its own regular expression, an id or a remote reference | `VARIABLES_SCHEMA_INVALID` (400) naming each keyword (T7) |
| A schema saved before T7 is no longer allowed | Rendering answers `VARIABLES_SCHEMA_INVALID` (422) without running it; saving it again with an allowed schema fixes it |

## 8. Tests

Units per renderer with its example (T2). Integration: each seeded platform template renders its example through the API; a published version cannot be edited; permissions per owner.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Where the editors live | **The API and schemas now; editor screens with their apps** (Ops R1-41 for platform templates, macros and views) |

## 10. Slices

| Slice | Scope | State |
|---|---|---|
| A | Content schemas and pure renderers for `macro` and `view` (and the other product's types); the render route returns `{ version, type, document }` (messages keep `channels`); platform seeds: three support macros and two CRM views (and the starter plans, inspection checklists and contract, which are the other product's); every seed renders its example | Built 2026-10-14 |
| B | `catalogue_upload` from a leaf category's full attribute list, with a CSV header and example row (and the other product's rate library and `quote` renderer) | Built 2026-10-14 |

A saved view lists the filters that do not change. A list that needs a date range, such as `scheduling.calendar`, takes the range from the screen at run time.
