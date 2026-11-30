# Screens still missing: discounting across businesses, test certificates and configuration packages

**Status:** built (FG-11, 2026-11-27); waits for the batch gate. Source: `PRODUCT_PLAN.md`
Phase FG row FG-11, and the parts each earlier row left: TX-05 and TP-09 (an Ops list across
businesses, "needs a staff route"), TP-06 ("no Ops screen") and R3-36 (configuration packages,
"Ops screens: none in this task"; [adaptability.md](adaptability.md) §10.1.1). The back ends are
built, gated and merged: [lender-financing.md](lender-financing.md),
[material-proof.md](material-proof.md), [adaptability.md](adaptability.md) §6.1 and §10.

FG-11 also built three screens of the platform's other product, Projects: an Ops read of design
engagements (S2), archiving rate cards in Pro (S5) and the custom fields of enquiries (S6). They
are not part of this product, and this note leaves them out.

## 1. Purpose and boundary

Three screens a person needed and could not reach:

| # | Screen | App | What was missing |
|---|---|---|---|
| S1 | Invoice and milestone discounting across businesses: a list and a request's page | Ops | Finance read one business at a time, by typing its ID |
| S3 | Test certificates: a queue by standing, and an order's certificates | Ops | A mismatch is "shown to Ops" (material-proof.md Q5) but Ops had no screen |
| S4 | Configuration packages: export, compare, import, decide, preview, activate, discard | Ops (Settings console) | Command line only (`pnpm config:diff`, `config:promote`) |

Every screen is read-only except S4, whose writes are the routes that already exist; every rule
stays in core-api. S1's milestone requests are Projects' (milestone discounting): in this product
they are refused, so the list holds invoices only ([editions.md](editions.md) §5, L12). Out of
scope: a business's name beside its ID in S1 (Financing has no port to Network, and a new one for
a label is not worth the coupling: the ID links to the business's own view and supplier page); a
platform-wide recall view by batch (material-proof.md §11).

## 2. Invariants

| # | Invariant |
|---|---|
| G1 | **Staff reads are read-only and behind the module's own staff permission.** S1 `finance:reconciliation:read` (as the per-business read), S3 `commerce:read` (as the per-order read). A user principal is refused (403) |
| G3 | **Nothing here acts for an owner, a lender or a customer.** S1 has no accept, withdraw or revoke; S3 no check |
| G4 | **The platform verifies nothing** (material-proof.md P8): no S3 word says "verified" or "genuine"; a check names who by kind ("the customer", "the buying business"), never by name |
| G5 | **Two people for a two-person import** (adaptability.md §10.1.1, A2): the import page offers Activate to its importer only when no accepted item is two-person, and to nobody without `config:activate` when one is; core-api checks again (`SECOND_PERSON_REQUIRED`) |
| G6 | **A conflict is replaced only when the person says so:** accepting a conflicting item needs the box "Replace the change made here" ticked (`confirmConflict`) |
| G7 | **Comparing stores nothing**; an export is core-api's file byte for byte (its SHA-256 is the one core-api audited) |
| G8 | **Lists page by id** (ids are time-ordered): fifty a page, `before` the last id, newest first; a malformed `before` is no page |

## 3. Data

None new. No migration (core-api 0233 was reserved and is released). The cross-business reads use
the indexes there are; at today's volumes a page of fifty by primary key is cheap.

## 4. Routes (new ones marked), with authz

| Route | Auth | Used by |
|---|---|---|
| **`GET /admin/invoice-discounting/requests?status=&kind=&before=`** | `finance:reconciliation:read` (staff) | S1 list: every business's requests (invoices and milestones), newest first, each with its consent's state |
| **`GET /admin/invoice-discounting/requests/:requestId`** | `finance:reconciliation:read` (staff) | S1 page: the request, its consent (subject, fields, ends, revoked, lender told), the lender's KFS once it approved (never a declined one, L4), the payment state last sent. Never the owner's `continueUrl` |
| `GET /admin/orgs/:orgId/invoice-discounting` | `finance:reconciliation:read` | S1's per-business view, as built |
| **`GET /admin/commerce/certificates?standing=&before=`** | `commerce:read` (staff) | S3 queue: each certificate with its order, seller, standing and latest check (`DISTINCT ON` the certificate's checks, as `latestCheck`) |
| `GET /admin/commerce/orders/:id/certificates` | `commerce:read` | S3's card on both Ops order pages, as built |
| `GET /admin/customise/packages/export`, `GET /admin/customise/packages`, `POST /admin/customise/packages`, `GET …/:id`, `POST …/:id/entries/:entryId/{accept,exclude}`, `POST …/:id/{activate,discard}`, `POST /admin/customise/packages/compare`, `POST /admin/customise/previews` | `customise:read` / `customise:manage` (settings also `config:read`; two-person items `config:activate`) | S4, as built (R3-36, R3-37, R3-39) |

Every new route's response status is an enum (the R3-42 check); contracts regenerated.

## 5. Events

None.

## 6. Screens

- **S1** Ops `/finance/invoice-discounting`: with no business named, "Every business's requests":
  state tabs (all and the eight states), kind tabs (invoices and milestones, invoices, milestones),
  each row the invoice number or milestone label (to its page), the business (to its own view),
  the state in words with a consent no longer standing, the date and the amount; Older and Newest.
  The lookup by business ID stays above it. `/finance/invoice-discounting/requests/<fir id>`: the
  request's facts, the lender's key fact statement as the lender's, and its consent.
- **S3** Ops `/marketplace/certificates` (the Work navigation's "Test certificates"): tabs
  Mismatch reported (the default), Not checked yet, Checked: matches, Withdrawn; each row the
  certificate, its order (to Ops' order page) and seller, its standing and latest check in words.
  On `/marketplace/orders/<id>`, a "Test certificates" card
  (only when the order has one): each certificate, its file (an https link only), every check.
- **S4** Ops Settings console `/settings/packages` ("Configuration packages" under Customise):
  the imports; **Export** (a dialog: the kinds that travel, statutory ones never offered,
  settings for `config:read` only, and "this environment's own items"; the download comes from
  `/api/customise/packages/export`); **Compare or import** (a dialog: one file, "Compare first"
  shows the drift report and stores nothing, "Import" opens the import). `/settings/packages/<cpi
  id>`: the file's facts; whether a second person activates it; each item against what is here with
  its field differences, problems, unmet names and decision; Accept (a conflict only with the box
  ticked), Exclude; **Preview the accepted drafts** (one preview of up to twenty, then the preview's
  page, which returns here); **Activate…** and **Discard the import…**, each asked again.

## 7. Settings

None new.

## 8. Tests

- core-api (Postgres): `invoice-discounting.test.ts` (Finance lists both businesses' requests,
  filters by state, pages by `before`, reads one with its consent and never `continueUrl`, 404 for
  none; support staff and an owner 403); `material-proof.test.ts` (three certificates: one checked twice,
  matches then mismatch, the latest deciding; one unchecked; one withdrawn; each standing finds its
  own; a seller and a customer 403).
- Ops (vitest): `invoice-discounting.test.tsx` (filters, links, tabs, subject, payment state, the
  list and request pages, not found without the permission), `certificates.test.tsx` (P8 words,
  the https-only file link), `config-packages.test.tsx` (moves and the second person, preview
  drafts, export query and file name, refusal codes, every action, both pages and the download).
- Ops Playwright (written, not run here): `config-packages.spec.ts` (export, compare, import,
  discard).

## 9. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| U1 | Which staff permission reads discounting across businesses | **`finance:reconciliation:read`**, the per-business read's: the same people, the same data, more of it; a new permission would need every role reviewed |
| U4 | What Ops gets for TP-06 | **A queue by standing, mismatches first, and a card on the order pages**: Q5 shows a mismatch to Ops and nothing automatic follows, so finding mismatches is the staff task; the order card shows the file and every check for a dispute |
| U5 | Previewing an import | **One preview of all its accepted drafts, up to twenty** (core-api's limit); more than twenty are previewed one by one on Approvals, as R3-37 left the console |
| U7 | Where the export is downloaded from | **An Ops route handler** (`/api/customise/packages/export`), as a language pack's: the token never reaches the browser and the file is core-api's text unchanged |
| U8 | The business's name in S1 | **Its ID, linked** (out of scope, §1) |
| U9 | Migration 0233 | **Not used**: no table or index was needed |

## 10. Left

- Business names in S1.
- Running the e2e spec at the gate (the export's file is new each run).
