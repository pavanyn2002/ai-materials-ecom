# GSTR-2B reconciliation: a buyer's purchase invoices against its imported GSTR-2B

**Status:** built (FG-29, 2026-11-27); waits for the batch gate. Builds on
[off-platform-purchases.md](off-platform-purchases.md) (FG-23: outside suppliers' invoices),
[invoice-matching.md](invoice-matching.md) (TD-15: the supplier's documents a business records),
[invoices-and-tax.md](invoices-and-tax.md) (the goods invoices and credit notes Payments issues in
a supplier's name), [trade-extras.md](trade-extras.md) E2 (which of those are the business's) and
[market-pain-points.md](market-pain-points.md) C3 and D2, which name GSTR-2B reconciliation as left
out. Field mappings and the reading of input tax credit here are an engineering reading of the GST
portal's files, **not tax advice**; each is marked "CA to confirm".

## 1. Purpose and boundary

A contractor claims input tax credit (ITC) only on invoices its suppliers reported: GSTR-2B, the
monthly statement the GST portal makes for each registration, lists them. Until now the business
had its purchase invoices on the platform (platform orders' invoices issued in its suppliers'
names, its outside suppliers' invoices, the supplier documents it recorded) and nothing told it
which of them the portal knows, which it does not, and which the portal lists that its books lack.

FG-29 lets the business **import** a GSTR-2B for a tax period as the file the portal gives (its JSON
download, or its Excel download, read in the browser sheet by sheet, or any sheet saved as CSV),
**matches** each document in it against the business's purchase documents, and shows the result
per period: **matched**, **mismatch** (amount or date), **in 2B, not in books**, and **in books, not
in 2B** (ITC at risk: the buyer chases the supplier to report it). Totals of eligible ITC per
outcome, filters, an export to CSV, and a note per item ("followed up" or "accepted") complete it.
An owner is told when a period has documents in books but not in 2B.

It does **not**: call the GST portal or a GSP (the business uploads the file; GSTN access waits for
TF-21's GSP contract); file or change any return (GSTR-3B is the business's CA's); decide what ITC
the business may claim (it shows what 2B says is available, and what is at risk); change the 2B
data or any invoice (a follow-up is a note beside an item); reconcile import of goods, ISD or
e-commerce-operator sections (named as skipped, §2 G-P4); match a business's several GSTINs (one
registration per business, as Network keeps it).

| # | Invariant |
|---|---|
| G1 | Everything is the business's own: imports, results and follow-ups are reached only under `/v1/orgs/:orgId` with the session's active organisation (`orgScoped`); another business's period answers 404. No Ops route: it is the business's tax data. |
| G2 | An import is kept as read: its entries and figures never change (trigger); importing a period again adds an import, and the newest one is the period's. |
| G3 | Each document is matched at most once: one 2B entry pairs with at most one book document and one book document with at most one 2B entry, in every reconciliation (property test). |
| G4 | The result is worked out from the newest import and the books as they stand, on each read: nothing derived is stored, so a document recorded or withdrawn later shows at once. |
| G5 | A follow-up never changes the 2B data, an invoice or an outcome; it is appended (kept by trigger), the newest per item counts. |
| G6 | Money is integer paise throughout; the file's rupees are read as decimals, never as floating point sums. |

## 2. Decisions

| # | Decision |
|---|---|
| G-I1 | **The import.** `POST …/gstr2b/imports` with the period (`YYYY-MM`) and 1 to 6 files, each `{name, format: 'json' \| 'csv', content}` (the web reads an `.xlsx` workbook in the browser into one CSV per sheet, as the BOQ upload does). An `Idempotency-Key` makes a retry the same import (409 `IDEMPOTENCY_MISMATCH` for another body). At most `max_entries` documents. |
| G-I2 | **The GSTIN** is the business's registration as Network keeps it (`network_parties.gstin`, verified at onboarding). A JSON file names its GSTIN (`data.gstin`): another one is refused (422 `GSTR2B_INVALID`, reason `GSTIN_MISMATCH`). A business without a GSTIN cannot import (422 `GSTIN_UNKNOWN`). A CSV sheet carries no GSTIN; the business's is taken. |
| G-I3 | **The period.** A JSON file names its return period (`data.rtnprd`, `MMYYYY`): it must be the period asked (reason `PERIOD_MISMATCH`). A period in the future is refused (`PERIOD_INVALID`). |
| G-I4 | **The totals.** Each entry's value is compared with its taxable value plus taxes (`VALUE_MISMATCH` beyond the amount tolerance: kept, warned); where the JSON carries its ITC summary (`itcsumm.itcavl.nonrevsup.b2b`), the B2B entries' taxes available are compared with it (`SUMMARY_MISMATCH`, warned). The import's totals per section (count, taxable, IGST, CGST, SGST, cess, value) are kept and shown, so the buyer compares them with the portal's own summary page. A warning never refuses the file: it is the portal's. |
| G-I5 | **Tolerant, versioned parsers** (`gstr2b-parse.ts`). `gstr2b-json/1` reads `data.docdata` (or `docdata`, or the root) sections `b2b`, `b2ba`, `cdnr`, `cdnra`, each supplier's `inv` or `nt` list; a missing top-level `txval` and taxes are summed from the document's `items`; dates as `dd-mm-yyyy`, ISO or `dd/mm/yyyy`; amounts as numbers or strings with grouping. A file whose `version` is not one it knows is still read, warned `UNKNOWN_VERSION`. `gstr2b-csv/1` finds the header row by its "GSTIN of supplier" cell (a two-row header takes the lower row's names), names columns by their words, takes the section from the sheet's name (`B2B`, `B2BA`, `B2B-CDNR`, `B2B-CDNRA`) or else from its columns, and skips the totals and blank rows. An entry it cannot read (a GSTIN failing its check character, no number, no date, an amount that is not one) is skipped and warned with its row; nothing is guessed. Each import keeps the parser's version. |
| G-P4 | **Sections reconciled:** B2B and B2BA (invoices and their amendments), B2B-CDNR and B2B-CDNRA (credit and debit notes and their amendments). Others in the file (ISD, IMPG, IMPGSEZ, ECO and the like) are named in a `SECTION_SKIPPED` warning: none of the business's books hold those documents. An amendment entry stands for the document as amended: matched by its revised number, and an original entry of the same document in the same import gives way to it. |
| G-B1 | **The books** for a period are the business's confirmed purchase documents with a supplier GSTIN dated from `lookback_months` before the period to its end: (1) **platform orders' tax invoices and credit notes** Payments issued in suppliers' names for the business's paid checkouts (the trade statement's candidates, E2), whose checkout froze this GSTIN as the buyer's (one bought without it is not the business's ITC); (2) **outside suppliers' invoices and credit notes** (FG-23, confirmed); (3) **supplier documents recorded on platform orders** (TD-15, confirmed). A recorded copy of a platform invoice under the same number is the same document (TD-15 M7): the platform's is kept. FG-05's debit notes are not on this base; when it lands, Payments' `debit_note` kind joins (1). A document without a supplier GSTIN is counted apart ("not expected in 2B"). |
| G-M1 | **Matching** (`gstr2b-rules.ts`, pure): a 2B entry and a book document are candidates when the supplier GSTIN, the document type (invoice, credit note, debit note) and the **number key** are equal. The number key is upper-cased, split into runs of letters and of digits (spaces and any separator end a run), each run of digits without its leading zeros, the runs joined by `-`: `inv/0042`, `INV-42` and `INV 042` meet; `12/3` and `1/23` do not. Candidates pair greedily, nearest date then nearest amount first, each document used once (G3). |
| G-M2 | **Outcomes.** A pair is `matched` when its taxable values and its taxes (IGST + CGST + SGST + cess) each differ by at most the tolerance (the larger of `amount_tolerance_paise` and `amount_tolerance_bps` of the 2B figure) and its dates by at most `date_tolerance_days`; otherwise `mismatch`, naming each difference (`taxable`, `tax`, `date`). An entry left over is `in_2b_only`; a book document dated within the period left over is `in_books_only`. A book document dated before the period is only there to meet a late entry; left over, it is not this period's. |
| G-M3 | **ITC figures** per item and per outcome (CA to confirm): *eligible ITC* is the 2B entry's taxes where its ITC availability is `Y`, a credit note's negative; *ITC at risk* is a book document's taxes where 2B lacks it. Totals per outcome: count, taxable value, tax, eligible ITC, ITC at risk. Reverse-charge entries are shown as 2B lists them (their ITC follows the tax the business pays itself). |
| G-F1 | **Follow-ups.** `POST …/gstr2b/:period/follow-ups` with an item's key, the outcome seen, `followed_up` or `accepted`, and a note (up to 500 characters). Keys are stable across imports and reads: `2b:<GSTIN>:<type>:<number key>` for an item from the 2B side, `books:<source>:<id>` for one from the books only. The newest follow-up per item is shown; one whose outcome has since changed is marked `stale` (the item moved: look again). |
| G-N1 | **The owners are told** (`commerce.itc_reconciliation.at_risk.v1` → Comms `commerce.gstr2b_at_risk`, push and email) once per import when the period has documents in books but not in 2B: the count, never figures or names. When Payments is down at import time, the import stands and no message goes (the page shows the result once Payments answers). Off with `notify_at_risk`. |
| G-E1 | **Export.** `GET …/gstr2b/:period/export` answers the result (filters applied) as CSV text: one row per item with both sides' figures in rupees and the follow-up. A text cell that starts with `=`, `+`, `-` or `@` is prefixed with `'` so a spreadsheet does not run it. |

## 3. Data (`core_api`, migration `0244_gstr2b_reconciliation`)

- `commerce_gstr2b_imports` (`gbi_`, kept as written by trigger): `buyer_org_id`, `period`
  (`YYYY-MM`), `gstin`, `format` (`json`, `csv`), `parser_version`, `file_names` (text[]),
  `generated_on` (the portal's date, when the JSON gives it), `entries_count`, `totals` (jsonb, per
  section), `warnings` (jsonb, at most 200, each `{code, section, row, detail}`), `warnings_count`,
  `imported_by`, `imported_at`, `request_key`/`request_hash` (unique per business). Index
  (`buyer_org_id`, `period`, `imported_at`).
- `commerce_gstr2b_entries` (kept by trigger): (`import_id`, `entry_no`) primary key, `section`
  (`b2b`, `b2ba`, `cdnr`, `cdnra`), `doc_type` (`invoice`, `credit_note`, `debit_note`),
  `supplier_gstin`, `supplier_name`, `number`, `number_key`, `doc_date`, `original_number`,
  `original_date`, `invoice_type`, `place_of_supply`, `reverse_charge`, `itc_availability` (`Y`,
  `N`, `T` or null), `itc_reason`, `value_paise`, `taxable_paise`, `igst_paise`, `cgst_paise`,
  `sgst_paise`, `cess_paise`, `supplier_period`, `supplier_filed_on`, `value_mismatch`.
- `commerce_gstr2b_follow_ups` (`gbf_`, kept by trigger): `buyer_org_id`, `period`, `item_key`,
  `outcome`, `status` (`followed_up`, `accepted`), `note`, `decided_by`, `decided_at`,
  `request_key` (unique per business). Index (`buyer_org_id`, `period`, `item_key`, `decided_at`).

No personal data: GSTINs and trade names are businesses' (a proprietor's GSTIN holds a PAN, as
TD-15's documents do); kept when a person is erased, as the business's tax records.

### Field mappings (CA to confirm)

| Our field | JSON (`gstr2b-json/1`) | Excel/CSV column |
|---|---|---|
| supplier GSTIN | `ctin` (of the supplier block) | GSTIN of supplier |
| supplier name | `trdnm` | Trade/Legal name |
| number | `inum` (B2B, B2BA), `ntnum` (CDNR, CDNRA) | Invoice number; Note number |
| original number, date | `oinum`, `oidt`; `ontnum`, `ontdt` | the first "Invoice/Note number", "… date" of an amendment sheet |
| document type | invoice for B2B; `typ` `C` credit note, `D` debit note | Note type |
| invoice type | `typ` (B2B: `R`, `SEZWP`, `SEZWOP`, `DE`, `CBW`); `suptyp` (notes) | Invoice type; Note supply type |
| date | `dt` (`dd-mm-yyyy`) | Invoice date; Note date |
| value | `val` | Invoice value; Note value |
| place of supply | `pos` | Place of supply |
| reverse charge | `rev` (`Y`/`N`) | Supply attract reverse charge |
| taxable, IGST, CGST, SGST, cess | `txval`, `igst`, `cgst`, `sgst`, `cess` (or the sum of `items`) | Taxable value; Integrated, Central, State/UT tax; Cess |
| ITC availability, reason | `itcavl` (`Y`, `N`, `T`), `rsn` | ITC availability (Yes/No/Temporary); Reason |
| supplier's period, filing date | `supprd`, `supfildt` | GSTR-1/IFF/GSTR-5 period; … filing date |
| recipient GSTIN, period, generated | `data.gstin`, `data.rtnprd`, `data.gendt` | (none: the business's and the period asked) |

## 4. Routes (all `orgScoped` to the session's active organisation)

| Route | Permission | |
|---|---|---|
| `GET /v1/orgs/:orgId/gstr2b` | `org:money:read` | The imports, newest first per period |
| `POST /v1/orgs/:orgId/gstr2b/imports` | `org:money:manage` | G-I1 to G-I5. Idempotency-Key. 422 `GSTR2B_INVALID` (reason), `GSTIN_UNKNOWN`; 409 `GSTR2B_OFF`, `IDEMPOTENCY_MISMATCH` |
| `GET /v1/orgs/:orgId/gstr2b/:period` | `org:money:read` | G-B1 to G-M3: the import, totals per outcome, items (`?outcome`, `?supplierGstin`, `?followUp`), what the reader may do. 404 with no import; 503 while Payments is down |
| `GET /v1/orgs/:orgId/gstr2b/:period/export` | `org:money:read` | G-E1 |
| `POST /v1/orgs/:orgId/gstr2b/:period/follow-ups` | `org:money:manage` | G-F1. Idempotency-Key. 422 `FOLLOW_UP_INVALID`; 404 for an item not in the result |

Writes are limited per person (`commerce.gstr2b.writes_per_hour`). Audited:
`commerce.gstr2b.imported` (period, entries, warnings, parser) and `commerce.gstr2b.followed_up`
(period, outcome, status), never notes, names or figures.

## 5. Events

- `commerce.itc_reconciliation.at_risk.v1` `{orgId, period, importId, count}`: published after an import whose
  period has `in_books_only` items (G-N1). Comms routes it to the business's owners
  (`commerce.gstr2b_at_risk`, link `gstr2b_period`).

## 6. Screens

- **Web** (en; hi and kn machine drafts), from a business's purchases page, **GSTR-2B**
  (`/account/purchases/gstr2b?for=`): the periods imported with their date, documents and warnings,
  and for owners the upload form (period, a `.json`, `.xlsx` or `.csv` file; an `.xlsx` read in the
  browser sheet by sheet). **A period** (`/account/purchases/gstr2b/[period]?for=`): the import and
  its warnings, the totals per outcome, filters (outcome, supplier, follow-up), the items with both
  sides' figures and their differences, each with the follow-up form for owners, and **Export CSV**.
  Pages are read by owners and accountants (`org:money:read`), as the trade statement is.
- **Ops**, **Pro**, **Seller Hub**: none. It is the buying business's own tax work.

## 7. Settings (Commerce's; in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.gstr2b.enabled` | on | default, `party:<buyer org>` | The feature, per business |
| `commerce.gstr2b.amount_tolerance_paise` | 100 (₹1) | default, `party:<buyer org>` | G-M2 and G-I4. Owner and CA to confirm |
| `commerce.gstr2b.amount_tolerance_bps` | 0 | default, `party:<buyer org>` | G-M2 |
| `commerce.gstr2b.date_tolerance_days` | 0 | default, `party:<buyer org>` | G-M2 |
| `commerce.gstr2b.lookback_months` | 12 | default | G-B1: how far before the period books meet a late entry |
| `commerce.gstr2b.max_entries` | 10,000 | default | G-I1 (at most 50,000) |
| `commerce.gstr2b.notify_at_risk` | on | default, `party:<buyer org>` | G-N1 |
| `commerce.gstr2b.writes_per_hour` | 60 | default | Per person |

No value here is set by statute. The reading of ITC availability (G-M3), of amendments (G-P4) and
the ₹1 tolerance are for the CA.

## 8. Tests

- `services/core-api/test/gstr2b-rules.test.ts` (pure, property tests): the number key (case,
  spaces, separators and leading zeros never change it; it is idempotent; runs stay apart);
  rupees to paise; dates; tolerance at and past its edge (property); each document matched at most
  once and every entry and every in-period book document reported exactly once (property); greedy
  pairing by nearest date; outcomes and differences; totals per outcome with credit notes
  negative; follow-ups' staleness; the export's quoting and formula guard.
- `services/core-api/test/gstr2b-parse.test.ts` (pure): the JSON fixture's sections, amendments,
  items summed, unknown version and skipped sections warned, bad entries skipped with their row,
  value and summary checks; the CSV fixtures with a two-row header, Indian grouping, the section
  from the sheet's name or its columns.
- `services/core-api/test/gstr2b.test.ts` (Postgres, fixtures in `test/fixtures/gstr2b/`): an
  outside invoice, a recorded supplier document and a platform order's invoice in books; a 2B
  imported as JSON (wrong GSTIN, wrong period refused; a replay by key the same import), each
  outcome in the result with its totals; a CSV import of the same period superseding it; the export;
  follow-ups (stale after a change); the owners' message once; a member without `org:money:read`,
  another business and a stranger refused; Payments down answering 503.
- `apps/web/test/gstr2b.test.tsx`: links, periods, the follow-up form's reading, a workbook's sheets
  to CSV, the words for every outcome, difference, warning and refusal in each language.

## 9. Decisions taken unattended

| Decision | Chosen | Why |
|---|---|---|
| Where it lives | Commerce, beside the trade statement and supplier documents | Its books are Commerce's tables and the statement's candidates; a module of its own would need ports into each |
| Permissions | `org:money:read` to read, `org:money:manage` to import and follow up; no new one | 2B is the business's tax data, wider than its purchases (rent, services); owners and accountants read money, owners act, as the trade statement |
| GSTIN check | Equal to the business's registered GSTIN, not only well formed | Stronger than a check character: a 2B of another registration never enters the books' match |
| Store the result? | No: worked out on each read from the newest import | A document recorded after the import shows at once; nothing to sweep or go stale |
| Re-import | A new import; the newest counts; old ones kept | Imports are evidence of what the portal said on a day |
| Number key | Letter and digit runs, digit runs without leading zeros, joined by `-` | Meets the usual ways one number is typed without joining `1/23` and `12/3` |
| Fuzzy number matching | Not built | A guess would claim ITC on the wrong document; the buyer sees both sides as `in_2b_only` and `in_books_only` and follows up |
| Tolerance | ₹1 or 0 bps, dates exact | Suppliers round to the rupee; a date difference is worth seeing |
| Books window | The period plus 12 months back for late entries | A supplier may report an invoice months late; older ones are rare and still found by a wider setting |
| Excel | Read in the browser into CSV per sheet | The web already reads workbooks for BOQs; core-api keeps one text parser |
| Upload path | A web route handler forwards the file to core-api | Server actions are held at 1 MB (R1-52 APP-16); a 2B is often larger |
| Platform invoices bought without the GSTIN | Left out of the books | The checkout froze no GSTIN, so that invoice gives this registration no ITC |
| Notification | Built: one message per import to the owners | Outbox and Comms were a short reach; the count only |

## 10. Left, and for the owner and the CA

- **Left:** reading GSTR-2B through a GSP (TF-21); GSTR-2A and the IMS (invoice management system)
  actions (accept, reject, pending) on the portal; several GSTINs per business; fuzzy matching by
  amount when numbers differ; a matched book document in two periods' 2B is shown in both (the
  supplier reported it twice: a finding the buyer sees); FG-05's debit notes (not on this base);
  a PDF of the result (the page prints; the CSV exports); Ops visibility; the web pages for a
  vendor's accountant (the API lets `org:money:read` read; the web's purchases pages are reached
  through the buying roles, which do not include accountants, so the link shows for owners).
- **Left (review, low):** each read of a period asks Payments for the business's platform
  invoices in the 13-month window (in calls of 200 ids, as the trade statement does); a business
  with years of platform orders may want the result cached per import. The event's name is
  `commerce.itc_reconciliation.at_risk.v1` because event names take letters only.
- **For the owner:** every default in §7; whether accountants (read only today) should also import
  and follow up (a new role grant in Identity).
- **For the CA:** the field mappings in §3; G-M3's eligible ITC (2B's `Y` only; `T` temporary and
  reverse charge shown, not counted); amendments standing for their originals (G-P4); the ₹1
  tolerance and exact dates; credit notes reducing ITC in the totals.
