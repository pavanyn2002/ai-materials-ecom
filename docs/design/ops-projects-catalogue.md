# Ops catalogue: the screens for warranties, parties and categories

**Status:** built (FS-05, 2026-11-26); waits for the batch gate. Source: the screens gap audit
([screens-gap-audit.md](screens-gap-audit.md)) and the rule of 2026-11-25 that a task with a
user-facing part is done only when a person can complete its main flow in an app. The back ends
are built, gated and merged: [warranties.md](warranties.md) W5, [network.md](network.md) §3 and
[catalogue.md](catalogue.md) §3–§4 (D16). This note covers only their screens. The same task also
built screens for packages and the project record; they belong to the Projects product and are
not part of this one.

## 1. Purpose and boundary

Ops could not open or void a warranty, could not submit a party for review on its behalf, and
could not activate or archive a category or load an anchor seller's range except by script. FS-05
adds those screens. It changes no rule: every check stays in core-api.

## 2. Invariants

| # | Invariant |
|---|---|
| P1 | **core-api decides.** A step is offered only when its rule (a pure function in `apps/ops/src/lib`) says core-api would take it; core-api checks the permission, the city, the state and the values again. A refusal is shown in words from its code. |
| P2 | **Permissions as the routes have them.** Categories: `catalogue:read` to read, `catalogue:manage` to change; warranties: `aftersales:read`, the void `aftersales:manage`; parties: `network:manage`. Without it the step is not offered and its action refuses before calling core-api. |
| P5 | **Destructive steps confirm.** Archiving a category and voiding a warranty each open a dialog that says what happens, with a way out. |

## 3. Data

None new. No migration, no new route, no response changed.

## 4. Routes used, with their permissions

| Screen | Routes | Permission |
|---|---|---|
| Warranty | `GET /admin/warranties/:id`, `POST …/:id/void` | `aftersales:read` / `aftersales:manage` |
| Party | `POST /admin/network/parties/:orgId/submit` | `network:manage` |
| Category | `POST /admin/catalogue/categories/:id/status` | `catalogue:manage` |
| Load a range | `POST /admin/catalogue/import` (`dryRun` first) | `catalogue:manage` |

## 5. Events

None new; core-api publishes and audits as before.

## 6. Screens

- **`/aftersales/warranties/:id`** (each warranty on a ticket's card links to it): the warranty,
  its source, documents and invoices; "Void the warranty" after a confirmation.
- **The party page** (`/queues/network/:orgId`): "Submit for review" while it is a draft.
- **The category page** (`/catalogue/categories/:id`): Activate, or Archive after a confirmation.
- **`/catalogue/import`** (a Catalogue tab, `catalogue:manage`): a JSON range file, "Check only"
  then "Import as drafts", with each row's outcome and problems.

## 7. Settings

None new.

## 8. Tests

- `apps/ops/test/catalogue-network.test.tsx`: submitting a party, a category's move, the range
  file read and checked, then imported.
- `apps/ops/test/warranties.test.tsx`: a customer's warranties beside their ticket. The warranty
  page's own tests shared a file with the Projects snag form and left with it.
- `apps/ops/e2e/marketplace.spec.ts`: a range file checked without change.

## 9. Decisions taken unattended

| Decision | Why |
|---|---|
| The warranty page lives at `/aftersales/warranties/:id` and is reached from the ticket's warranty card | Warranties are read where Support meets them; there is no warranty list page to add here. |
| A range is a JSON file in the import route's own shape | It is what the script already sends; a spreadsheet mapping is a later convenience. "Check only" comes first so nothing changes until the rows are right. |
