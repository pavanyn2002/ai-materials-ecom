# Ops operations — design

| | |
|---|---|
| **Status** | v0.2, 2026-10-16: built against the defaults in §9, with the screens (§10) |
| **Plan task** | R1-41 |
| **Inputs** | PRD §7 (Ops: projects board with exceptions first, dispatch, vendor and seller queues, search, bulk actions, admin configuration; every action permission-checked and audited); ADR-0015 (the console shell: queues, preview, keys, search stub); `network.md` (decisions, background checks, I6); `materials-orders.md` (what is late); and the Projects notes `quick-jobs.md` Q5 (the dispatch board's flags) and `milestones.md`, not in this tree; `templates.md` (platform templates) |
| **Deployable** | `apps/ops` screens; small additions to core-api's `commerce` and `network` modules and an audit read route |

---

## 1. Purpose and boundary

Ops' daily screens over the modules R1 built. The modules keep their rules and their routes; this task adds the screens, the few reads the screens need, and seller and vendor warnings. R1-41
also built the projects board, quick-job dispatch and project pages; they belong to the
platform's other product, Projects, and this note leaves them out.

It does **not**:
- add a search service: search fans out over each module's own list routes, each behind its own permission (§4.4). OpenSearch is R1-06;
- add bulk endpoints: a bulk action runs the single-item route once per item, so each item is permission-checked, validated and audited on its own (§4.5);
- make SLAs editable: they are constants in the modules today and Ops sees them read-only (§9 Q2);
- cover Finance (R1-42), Support (R1-43), the CRM inbox screens (§9 Q4) or marketplace operations (R1-48).

| # | Invariant |
|---|---|
| O1 | Every Ops action calls a route that declares a staff permission; `pnpm authz:coverage` fails on an `/admin` operation without one |
| O2 | Every Ops action that changes something writes an audit row in the same transaction as the change; Ops can read core-api's audit as well as Identity's |
| O3 | A bulk action is the single-item action repeated; one item failing does not undo the others, and the result names each failure |
| O4 | Background-check findings stay with `network:manage` and are never audited (network I6) |

## 2. Data model

**`network_warnings`** (`nwn_…`): `org_id`, `reason` (`quality`, `conduct`, `delay`, `documents`, `other`), `note` (3–500 characters, Ops' words; may name the job), `created_by`, `created_at`. Append-only. Indexed on (`org_id`, `created_at`).

Nothing else is stored: the boards and flags are computed on read.

## 3. What is an exception

The projects board (projects' exceptions, late materials deliveries for a project, and the
dispatch flags of quick jobs) belongs to the platform's other product, Projects, and is not part
of this product. Late marketplace deliveries are on Ops' order exceptions
([marketplace-operations.md](marketplace-operations.md)).

## 4. API additions

| Route | Permission | Does |
|---|---|---|
| `GET /admin/network/parties?q=` | `network:read` | Legal name containing `q`, or the exact GSTIN or PAN |
| `POST /admin/network/parties/:orgId/warnings` | `network:manage` | Record a warning; audited `network.warning.issued` |
| `GET /admin/network/parties/:orgId` | `network:read` | Gains `warnings`, newest first |
| `GET /admin/audit` (core-api) | `audit:read` | core-api's audit log, as Identity's route: filters and a cursor |

### 4.4 Search

Ops' `/search` reads the query and asks only what it may: an id goes to its page (`usr_`, `org_`, `mto_`); a phone number or email finds the person in Identity, then lists their orders; anything else searches organisations in Identity and parties in Network by name, GSTIN or PAN. A section the staff member has no permission for is left out. People cannot be found by name yet (Identity has no name search; §9 Q3).

### 4.5 Bulk actions

The queue gains row selection. Bulk actions in Wave 1:
- **Reviews:** publish the selected pending reviews, each on the version shown;
- **Every queue:** export the selected rows, or all rows of the view, as CSV (in the browser; nothing new is read).

Each runs one item at a time and reports "12 done, 1 failed: …" (O3).

## 5. Screens (`apps/ops`)

- **Vendors and sellers** `/queues/network`: views by status and kind, with search; the party page shows the application, checks (findings only with `network:manage`), warnings, and the decisions the state machine allows (approve, return, reject, suspend, reinstate), check review and issuing a warning.
- **Search** `/search`: §4.4.
- **Audit** `/audit`: Identity's or core-api's log.
- **Admin**: fees and commissions (`/admin/pricing`: rules, tax rates and trade tiers, with the preview), platform templates (`/admin/templates`: list, edit the draft as JSON with a rendered preview, publish), and SLAs (read-only).

## 6. Calls

Ops calls core-api and Identity as before, with the staff session. Nothing new between services.

## 7. Failure modes

- A bulk action half done: each item is its own request and transaction; the result lists what failed, and running it again skips what is already done (assigning an already confirmed job is refused, so it shows as failed with its reason).
- A board read while a module is slow: each section loads on its own; one failing shows its error without hiding the others.

## 8. Tests

core-api integration tests for each new route: party search, warnings (permission, audit row, newest first) and the audit route (filters, cursor, permission). `pnpm authz:coverage` gains O1. Ops unit tests for search routing and the bulk result; Playwright with axe for the new pages where the stack runs.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Does a vendor or seller see its warnings (in Pro, by message)? | Not yet: Ops' record only |
| Q2 | Editable SLAs | Read-only: the constants each module uses |
| Q3 | Finding people by name | Not yet: phone, email or id |
| Q4 | The CRM inbox and pipeline screens (crm.md §10) | Not in this task |

## 10. Built

**2026-10-16.** core-api: the routes in §4 (their integration test, `ops-operations.test.ts`, also covered the projects board and is not part of this product), `network_warnings`, and `pnpm authz:coverage` failing on an `/admin` operation that names no permission (only `identity GET /admin/me`, about the caller, is exempt). Ops:
- **Vendors and sellers** `/queues/network` with search, and the party page (facts with PAN masked, eligibility, checks with findings only for `network:manage`, warnings, the decisions the state machine allows, check review, issuing a warning). A vendor's operational scorecard (TP-16) is Projects' and is not shown in this product.
- **Search** `/search` (§4.4), **Audit** `/audit` with Identity or core-api as the source.
- **Admin:** `/admin/pricing` (rules, GST rates, trade tiers as new effective versions; the preview), `/admin/templates` (draft JSON, rendered preview, publish), `/admin/slas` (read-only, each value citing its source).
- **Bulk:** queue selection, CSV export on every queue (text cells starting `=`, `+`, `-`, `@` are prefixed against formula injection; numbers and the tax files' rupee amounts are not, so a negative amount stays a number, R1-52), publishing pending reviews.
- Playwright with axe: `network-search.spec.ts`, `admin.spec.ts` (not yet run on the stack).

**Gaps found:** no paging on the parties list (200 or 500 at most); Identity has no organisation read by id and no person page in Ops; the template read returns only the latest version's content; the pricing preview's response is untyped in the contract.
