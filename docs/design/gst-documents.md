# GST documents: Rule 46 fields, debit notes and the platform's GSTR-1 — design (FG-05)

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built on `feat/FG-05-gst-documents` against the defaults in §7 and §10 (and §5.9) (migrations core-api `0230_order_debit_notes`, payments `0041_debit_notes`); light checks only, waits for the lane's batch gate. An engineering reading of the CGST Act and Rules, not legal advice: every value a statute sets is a setting marked "CA to confirm" |
| **Plan task** | FG-05 (`PRODUCT_PLAN.md` Phase FG) |
| **Inputs** | CGST Act s.2(38), s.31, s.34, s.37, s.52, s.9(5); CGST Rules r.46, r.53, r.59; `invoices-and-tax.md` (series, I1–I6, goods invoices and credit notes C7); `adaptability.md` §4.4 (e-invoicing) and §6.4 (document templates, the locked blocks and the owner item on `reverse_charge` and `signature`); `price-watch.md` (TP-07's price variation); `partial-payments.md` (top-ups of an order's hold); `compliance-checklist.md` |
| **Deployable** | `packages/templating` (two new locked blocks, the `debit_note` document kind); `services/payments` (the `debit_note` kind, its series, issue route, e-invoicing applicability, the platform's GSTR-1 input); `services/core-api` (settings; Commerce's price increase on an invoiced order, its top-up and its debit note); `apps/seller`, `apps/web`, `apps/ops` |

---

## 1. Purpose and boundary

Three gaps the 2026-11-27 compliance review found in the documents the platform issues:

1. **Rule 46 fields.** Every tax invoice printed the supplier, number, date, recipient, lines and
   totals, but not "whether tax is payable on reverse charge" (r.46(p)) nor a signature (r.46(q)).
2. **Debit notes** (s.34(3), r.53(1A)). When the price of a supply already invoiced goes up, the
   supplier issues a debit note against the invoice; s.2(38) counts a supplementary invoice as a
   debit note, so one document kind covers both. The platform issued credit notes only.
3. **The platform's own GSTR-1** (s.37, r.59). The platform files GSTR-8 (TCS) from Payments
   already, but had no input for its own outward supplies (commission, fees, subscriptions) nor
   for the e-commerce operator's Tables 14 and 15.

It does **not**: file anything with the GST portal (Finance uploads the export); add a real GSP
(the mock stays, §4.4); change how credit notes are issued; let a debit note move money by
itself (a debit note records money already paid into the order's hold, §3.2).

## 2. Rule 46: reverse charge and the signature block

Two new **locked blocks** in the invoice kinds' variable set (`packages/templating`, the owner item
of `adaptability.md` §6.4 that listed them as not built):

| Block | Prints | Rule |
|---|---|---|
| `statutory.reverse_charge` | "Whether tax is payable on reverse charge: Yes/No", on every invoice, credit note and debit note | r.46(p) |
| `statutory.signature` | "For *supplier* / Authorised signatory", on a document **without an IRN**; nothing on one with an IRN, which the IRP's digital signature authenticates | r.46(q) and its proviso |

- **The answer** (`services/payments/src/invoices/rule46.ts`, pure): `reverseChargeOf(invoice)` is
  true only for a kind in `REVERSE_CHARGE_KINDS`, empty today. None of Payments' kinds is reverse
  charge: {Brand}'s fees and services are taxed forward; a supplier's invoice issued on its behalf
  charges its own GST; a s.9(5) supply is taxed on {Brand} as the deemed supplier, which is not the
  recipient paying under s.9(3) or 9(4). The IRP payload's `RegRev` reads the same function, so the
  print and the e-invoice never disagree. CA to confirm.
- **The signatory**: the supplier's legal name where {Brand} issues on its behalf (it signs under
  the written authority, TC-08), else {Brand}'s entity as it was on the invoice's date. The PDF
  carries no digital signature certificate yet (§9).
- **Templates**: a block is locked, so a template must place it at its top level. A custom template
  activated before FG-05 lacks the two blocks: at render it fails the statutory check and the
  shipped template prints the document instead (the existing fallback, logged), so no document goes
  out without them; Ops re-activate their template with the blocks added. The shipped frame prints
  both after the totals.
- **Variables** (still v1, additive): `debit` (a debit note), `reverseCharge`, `signature.name`; a
  fourth sample document, a seller's debit note, joins the activation check.

## 3. Debit notes and supplementary invoices

### 3.1 The document (Payments)

- **Kind `debit_note`**: s.2(38) counts a supplementary invoice as a debit note, so one kind and one
  series serve both; it prints "Debit note" and names its invoice and date (r.53(1A)(f)).
- **Series**: its own per financial year, `invoice.series.debit_note.prefix` (`DN`), and like a
  supplier's other documents per supplier GSTIN (`DN:<gstin>` in `invoice_series`), so
  `DN/2627/000001` is the first of a supplier's year (I1, at most 16 characters).
- **Issue**: `POST /v1/invoices/:invoiceId/debit-notes` (`payments:invoice:issue`, services only,
  `Idempotency-Key`): `{ reason, lines: [{ lineNo, quantity, taxablePaise, gstPaise }] }`, each a
  line of the goods invoice, its GST checked at that line's rate (as credit notes are), the
  quantity "0" when only the price rose. Replayed by key; another body under the key is 409.
- **Against**: a seller's goods invoice (`supply` without a release entry) only.

| # | Invariant |
|---|---|
| D1 | A debit note is issued only while the order's hold is `held`, and only for money already in it: the goods invoice less its credit notes plus every debit note never exceeds what the hold holds (`DEBIT_EXCEEDS_HOLD`, 422). It never moves money |
| D2 | The release of a goods-invoiced hold is exactly the invoice less its credit notes **plus its debit notes** (C7 extended); Commerce's release adds each issued note's lines to the order's lines, so commission, TCS and TDS are worked out on the increased value |
| D3 | Nothing is released, nor its auto-release scheduled, while an increase is being paid or is paid without its document (`DEBIT_NOTE_PENDING`, 409): the sweep issues it, then the release goes on |
| D4 | A line bearing a levy besides GST is not debited (its levy's base would change): refused at both ends |
| D5 | A credit note may credit a line up to what was invoiced **plus what debit notes added**; what credit notes may total stays within what the hold refunded (debit notes make no room for refunds) |
| D6 | One open increase per order (proposed, being paid or paid): a unique index |

### 3.2 The price increase on an order (core-api Commerce)

The money comes first, the document after: a debit note records money already in the order's hold.

1. **Propose** (seller, `org:orders:manage`): `POST /v1/orgs/:orgId/seller-orders/:id/debit-notes`
   `{ reason, lines: [{ lineNo, quantity?, taxablePaise }] }` on a marketplace order that is
   `dispatched` (invoiced, not delivered) with no balance owed; the GST of each line is worked out
   at the order line's rate, half-up to the paisa, as Payments checks it. 409 `ORDER_INVALID_STATE`,
   `BALANCE_DUE`, `DEBIT_NOTE_OPEN`; 422 `DEBIT_NOTE_INVALID` (unknown, repeated or levied line, no
   value, more than ₹1 crore in one note).
2. **Pay or decline** (the checkout's own customer): `POST /v1/checkouts/:id/orders/:orderId/
   debit-notes/:noteId/pay` opens a **top-up** of the order's hold for exactly the amount
   (`partial-payments.md` D4: Payments' `POST /v1/holds/:holdId/top-ups`, the attempt's own key),
   replayed while open, a new attempt once one closes unpaid; `…/decline` ends a proposed one.
   409 `DEBIT_NOTE_NOT_PAYABLE` for an order not paid online (Payments' `TOP_UP_PURPOSE`),
   `DEBIT_NOTE_PROCESSING` while another payment into the hold is open.
3. **Paid**: `payments.hold.topped_up.v1` for the note's intent marks it `paid`, once.
4. **Issued**: Commerce's sweep asks Payments for the debit note (key per note) and records its id
   and number; the order's trade statement, documents and release then include it.
5. **Withdraw** (seller): a proposed one only. **Lapse**: an increase not yet issued ends with its
   order (cancelled, refunded, released, or no longer `dispatched` while unpaid); a paid one's money
   goes back with the hold, and the audit says it lapsed paid.

Data: `commerce_order_debit_notes` (`odn_`, migration 0230): order, seller, the goods invoice,
lines (`lineNo`, `quantity`, `taxablePaise`, `gstPaise`), reason, amount, status (`proposed` ·
`accepted` · `paid` · `issued` · `declined` · `withdrawn` · `lapsed`), the top-up intent and its
attempt, Payments' debit note id and number, who and when. Audit: `commerce.debit_note.proposed`,
`.withdrawn`, `.declined`, `.payment_opened`, `.paid` / `.recovered`, `.issued`, `.lapsed`;
Payments: `invoice.debit_note_issued`. Events: Commerce consumes `payments.hold.topped_up.v1` (the note's intent only); nothing new is published.

Reads: the seller `GET /v1/orgs/:orgId/seller-orders/:id/debit-notes` (`org:orders:read`), the
buyer `GET /v1/checkouts/:id/orders/:orderId/debit-notes`, Ops `GET /admin/seller-orders/:id/
debit-notes` (`commerce:read`, city-scoped staff see their cities only). The issued debit note also
lists with the order's documents wherever its credit notes do (the buyer's order and documents, the
seller's order, Ops' order and hold, the business's trade statement, the seller's GST month).

A debit note is what a price rise needs once goods have been **invoiced**: the seller's goods
invoice is issued at dispatch, before its money is released, which is where this flow sits.

## 4. E-invoicing

`debit_note` joins `tax.einvoice.document_kinds`' values and default, and Payments' kinds an IRN may
be required on; the payload's document type is `DBN` with the original invoice as its preceding
document (`RefDtls.PrecDocDtls`), and the IRP's lookup asks for `DBN` too. Applicability itself is
unchanged: {Brand}'s own documents to a recipient with a GSTIN once its registration's date has come
(the ₹5 crore threshold, `tax.einvoice.applicable_from`); a supplier's documents issued on its
behalf, debit notes among them, get their IRN by the supplier's own declared turnover (FG-06,
`seller-invoicing.md` §3). The
mock GSP registers a `DBN` as it registers a `CRN` (payload tests).


## 5. The platform's GSTR-1 input

The platform files GSTR-1 for its own outward supplies under each of its registrations (s.37,
r.59) and, as an e-commerce operator, reports supplies made through it. Payments builds the input
from the invoices as issued; Finance checks it and uploads it through the GST portal or its offline
tool. Nothing is filed from here.

### 5.1 Route

`GET /v1/tax/gstr1?month=YYYY-MM&gstin=` (`payments:tax:read`, **staff only**, as GSTR-8 and the
TDS return: the tables name recipients' and suppliers' GSTINs). `gstin` narrows to one of the
platform's registrations (its own tables and Table 15 rows issued under it, and Table 14's suppliers
registered in its state); without it, every registration. Money is `{ amountPaise, currency }`; a
rate is basis points; every status-like field is an enum. A bad month or GSTIN is 400; a threshold
that cannot be read is 503 `SETTINGS_UNAVAILABLE` (fail closed, as every tax report).

### 5.2 Which documents, which table

| Documents | Table | Source and mapping | CA to confirm |
|---|---|---|---|
| The platform's own invoices (`issuer_ref` null) of kind `commission`, `platform_fee`, `platform_service`, `subscription`, to a recipient with a GSTIN | 4A (B2B) | One row per invoice: recipient GSTIN, number, IST date, value (`total_paise`), place of supply, reverse charge `N`, rate, taxable, IGST, CGST, SGST, cess (`levy_paise`) | yes |
| The same without a GSTIN, inter-state, value above the threshold | 5 (B2CL) | One row per invoice: number, date, value, place of supply, rate, taxable, IGST, cess | yes |
| The same otherwise | 7 (B2CS) | Summed by intra/inter-state, place of supply and rate; credit and debit notes against them netted in | yes |
| The platform's own credit and debit notes (`credit_note`, `debit_note` with `issuer_ref` null; none is issued today, the table is ready) | 9B (`cdnr` to a GSTIN; `cdnur` against a B2CL invoice) | One row per note: type C or D, number, date, its invoice's number and date, place, rate, amounts as printed (unsigned) | yes |
| Every own document above | 12 (HSN/SAC) | By SAC and rate, B2B and B2C apart (the split GSTN asks for from 2025), notes netted, with the count of documents (services carry no quantity) | yes |
| Every own document above, cancelled ones too | 13 (documents) | Per nature (invoices, credit notes, debit notes) and series (the number less its last sequence: `CM/2627`): first and last number, total, cancelled (an IRN cancelled), net | yes |
| Documents issued **on a supplier's behalf** (`issuer_ref` set: `supply`, `credit_note`, `debit_note`) | 14 | By supplier GSTIN: documents, taxable, IGST, CGST, SGST, cess, value, credit notes negative, debit notes positive | yes |
| The platform's **s.9(5)** invoices (`service_9_5`) | 15 | To a recipient with a GSTIN one row per invoice; otherwise summed by place of supply and rate. `supplierGstin` is null: every s.9(5) supplier is an unregistered vendor of the other product, so none is issued here | yes |

- **Our reading of Table 14.** In GSTN's GSTR-1 format, Table 14 is filed by the **supplier**,
  naming the operator's GSTIN, for its supplies through the operator (14(a) those the operator
  collects TCS on, 14(b) those the operator pays tax on under s.9(5)); the operator itself reports
  them in GSTR-8 and in its own Table 15. The plan asks for "Table 14 as the operator reports it
  with each supplier's GSTIN": the export gives each supplier's figure by GSTIN, so both views
  (what each supplier puts in its own Table 14, and the operator's list to check them against) come
  from one table. The CA decides which the operator files. It is by document date (the month the
  invoice or note was issued), not by release as GSTR-8 is; the two can fall in different months.
- **s.9(5) only in Table 15.** A s.9(5) supply is the platform's own liability, reported in Table 15
  (from the 2024 format change), so it is not repeated in 4A, 5 or 7. CA to confirm.
- **Exclusions.** A platform document still waiting for its IRN (`pending`) or refused (`failed`)
  was never issued to anyone: it is in no table, and the report counts it (`awaitingIrn`) so Finance
  clears the queue first. One whose IRN was cancelled counts only in Table 13, as cancelled.
- **Reverse charge** is `N` on every row: none of the platform's supplies is under s.9(3) or 9(4)
  (§2's `reverseChargeOf`, empty today).

### 5.3 Rate

A release's invoice keeps no rate, so each document's rate is derived (`gstr1-rules.ts`,
`rateBpsOf`): its GST over its taxable value, half-up to a basis point, snapped to the nearest
standard rate (0, 0.25, 3, 5, 12, 18, 28, 40%) within 0.5 point (each tax is rounded to the paisa,
so ₹1.01 at 18% reads 17.82%); further from every standard rate, the derived rate itself, which
Finance sees and queries. A property test reads every standard rate back from its rounded tax.

### 5.4 Setting

| Key | Default | |
|---|---|---|
| `tax.gstr1.b2cl_threshold_paise` | 1,00,00,000 paise (₹1,00,000) | Statutory, dated, two-person (`Tax and invoices › GST`): an inter-state B2C invoice above it is B2CL. ₹1,00,000 from 1 August 2024 (Notification 12/2024-CT; ₹2,50,000 before). Seeded by core-api 0230 as two cited rows (₹2,50,000 from 1 July 2017, ₹1,00,000 from 1 August 2024). Read at the month's last day (now, for a month still running). **CA to confirm** |

### 5.5 Ops screen

Finance › Tax returns gains a **GSTR-1 (the platform's own)** card after GSTR-8: the month and,
optionally, one registration's GSTIN; a "CA to confirm" line with the threshold and how many
invoices wait for an IRN; per registration its totals and the 4A, 5, 7, 9B, 12 and 13 tables; then
Tables 14 and 15; and a CSV download for each table (`/api/finance/tax?report=gstr1&table=…`, read
as the staff member on Ops' server, amounts as plain rupees, formulas defused, as GSTR-8's).

### 5.6 Tests

- `payments/test/gstr1-rules.test.ts` (pure, fast-check): every standard rate read back; each
  document in exactly one of 4A, 5, 7; a note goes where its invoice went; B2CS, HSN and Table 14
  sums equal the documents' signed sums; a credit note against, a debit note for; notes with their
  type and invoice; Table 15's two sections; Table 13's ranges and cancelled counts.
- `payments/test/gstr1.test.ts` (Postgres): a registered vendor's release (commission in 4A, its
  supply in 14), an unregistered vendor's with a fee (7 and 15), a seller's goods invoice and credit
  note netted in 14, a B2CL fee, a pending IRN left out, one registration and another state's,
  a cancelled IRN only in 13, debit notes in 14 and 9B, staff-only (403 for services and support),
  a bad month, and the threshold unreadable (503).
- `ops/test/tax.test.ts`: each table's CSV (columns, percent rates, negative amounts kept as
  numbers, formulas defused, file names); `finance-irn-levies.test.tsx`: the card renders.

### 5.9 Decisions taken unattended (GSTR-1)

| # | Question | Default built, and why |
|---|---|---|
| G1 | Which of the platform's kinds are its outward supplies | **Commission, platform fee, platform service, subscription**; s.9(5) supplies in Table 15 only; suppliers' documents in Table 14 only (they are the suppliers' supplies, not the platform's) |
| G2 | Table 14's meaning | **Per supplier GSTIN, by document date**, net of notes: gives both the suppliers' own Table 14 figures and the operator's cross-check; the CA picks which is filed |
| G3 | Documents waiting for an IRN | **Left out and counted**: a document not yet registered was not issued to its recipient; the count makes Finance clear the queue before filing |
| G4 | The rate on release invoices (none stored) | **Derived and snapped** to the standard rates within 0.5 point; no migration to store a rate the release never chose |
| G5 | Format | **JSON from Payments, one CSV per table from Ops**, as GSTR-8; GSTN's offline-tool JSON waits for the CA's field check (a later adapter) |
| G6 | B2CL threshold | **A statutory dated setting**, ₹2,50,000 seeded from 1 July 2017 and ₹1,00,000 from 1 August 2024, so a change of law is a register row, not a release |
| G7 | Where the setting is declared | **Pricing's settings** beside the other GST rates (`Tax and invoices › GST`), read by Payments through the internal settings route like every tax value |

## 6. Screens

- **Seller Hub** (`/seller-orders/{id}`): a **Price increase** panel on a dispatched order: each
  increase with its reason, lines, amount and where it stands ("Waiting for the buyer to pay it",
  "Debit note issued: DN/…"); for an owner, the form (a further value before GST per unlevied line,
  and why) and **Withdraw** until the buyer starts paying. The order's papers and the GST month
  (and its CSV) name debit notes beside invoices and credit notes; a debit note adds.
- **Web** (the buyer's marketplace order): the increase with its lines, **Pay ₹…** (the same
  top-up checkout as an order's balance) and **Decline**; the debit note among the order's
  documents and on the business's trade statement, adding.
- **Ops** (the marketplace order): the order's increases, read only; debit notes named in the
  hold's invoices and the e-invoice queue. Finance › Tax returns gains the
  GSTR-1 card (§5).

## 7. Settings

| Key | Default | |
|---|---|---|
| `invoice.series.debit_note.prefix` | `DN` | Two-person, dated, from the next 1 April (as every series) |
| `tax.einvoice.document_kinds` | gains `debit_note` | Statutory, two-person; existing registered rows keep their list until Finance edits it |
| `tax.gstr1.b2cl_threshold_paise` | ₹1,00,000 (seeded) | §5; CA to confirm |
| `commerce.checkout.deposit.balance_pay_minutes` | 30 (reused) | How long a debit note's payment stays open, as an order balance's |

## 8. Tests

- `packages/templating/test/documents.test.ts`: the reverse-charge line on every sample, both ways;
  the signature block only without an IRN; a debit note printed against its invoice; a template
  without either block refused; snapshots of the shipped debit note and a platform invoice.
- Payments `invoice-templates.test.ts`: the shipped frame prints exactly the expected HTML for
  every kind, a debit note among them; `einvoice-payload.test.ts`: `DBN` with its preceding
  document, `RegRev` from the same rule, the mock IRP's IRN; `debit-notes.test.ts` (Postgres): the
  series and the link, replay and a mismatched replay, D1 (not covered), a wrong GST, an unknown or
  repeated line, a caller without the permission, a non-goods invoice; D2 (a stale release refused,
  the right one paid; a released hold takes none); the seller's GST month and HSN summary; D5.
- core-api `debit-note-rules.test.ts` (pure, a property): problems, GST at the line's rate, the
  amount equals the lines, the release's additions, what holds the release back;
  `commerce-debit-notes.test.ts` (Postgres): proposed, one open at a time, the buyer's view and
  another person's 404, paid by top-up and replayed, the release held while paying (D3), the event
  applied once, issued once by the sweep, the release with the increase, Ops' and the seller's
  views; a lost event recovered and a lapsed payment back to the buyer; declined, withdrawn,
  invalid lines; refused before the order is invoiced.
- Apps: Seller Hub `debit-notes.test.tsx` (the form's reader, when to offer and withdraw, the
  panel, the actions); web and Ops tests beside their screens.

## 9. Left, and for the owner

- **A digital signature certificate on the PDF** (r.46(q)): the block names who signs; signing the
  file itself needs the owner's DSC and a signing step in the PDF job (CA and lawyer to say whether
  the IT Act proviso covers a platform-generated PDF without one).
- **A supplier's IRN on its debit note**: built by FG-06 (`seller-invoicing.md` §3.3): a note
  follows its invoice.
- **Tally export** of debit notes from Seller Hub (`sellerapi/tally-*`) and the invoice match
  (`invoice-matching.md`): a debit note is not yet read by either; both list invoices and credit
  notes only.
- **A debit note on a levied line** (cess) is refused; a change to a levy's base needs its own rule.
- **A return or damage claim after an increase** refunds the line at the order's price: the
  increase's share stays with the seller (and on its debit note). A cancelled order credits and
  refunds all of it (its credit note credits each debit note's lines too); a return's share of the
  increase needs the returns pricing to carry it (`returns.md`), next step. Found by the review.
- **A note stuck `paid`** (Payments refusing its debit note for good) holds the order's release
  back (D3) with no Ops action yet to lapse it; it lapses by itself only when the order ends.
- **A paid increase on an order that ends** goes back with the hold and lapses without a document;
  Finance sees it in the audit (`commerce.debit_note.lapsed`, `paid: true`).

## 10. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| D-1 | Debit note or supplementary invoice | **One kind, `debit_note`**: s.2(38) counts a supplementary invoice as a debit note since 2017, and one series keeps numbering simple |
| D-2 | Which documents take a debit note | **A seller's goods invoice**, the one document issued before its money is released |
| D-3 | Money first or document first | **Money first**: the buyer pays the increase into the order's hold, then the note is issued, so a debit note never records money the platform does not hold and the release always matches (D1, D2) |
| D-4 | How the buyer pays | **A top-up of the order's hold** (the balance payment's machinery), so no new payment path and no wallet |
| D-5 | When an increase may be raised | **While the order is dispatched**: invoiced, not delivered, so no auto-release is scheduled with an old breakdown |
| D-6 | Levied lines | **Refused**: a levy on value would change with it; none ships today |
| D-7 | Reverse charge | **"No" on every kind**, from one rule both the print and the IRP payload read; a kind that is reverse charge is added there |
| D-8 | Signature | **A block naming the signatory**, the supplier where the platform issues on its behalf; none with an IRN (r.46(q) proviso) |
| D-9 | Templates activated before FG-05 | **Fall back to the shipped template** at render (the existing statutory check), so no document goes out without the new blocks; Ops re-activate theirs |
| D-10 | E-invoicing of debit notes | **`DBN` in the kinds and the payload**; applicability unchanged until FG-06 brings suppliers' thresholds |

### 10.1 Security review (money and documents)

A read-only review of the diff found no authorization gap (every route org-, customer- or
city-scoped; the GSTR-1 export is Finance's, GSTINs only, CSV cells defused) and these money
races, fixed before the gate: an expired payment is reopened only once Payments says it cannot fund
(one being paid waits); a cancelled order's refund first closes an increase's open payment (as a
balance's, 409 while one is being paid); a cancelled order's credit note credits the debit notes'
lines too; a Payments refusal because the hold moved on lapses the note; an event names the note's
hold and exact amount or changes nothing (audited `commerce.debit_note.amount_mismatch`); one note
per payment intent (a unique index). Left, and said in §9: a return's share of an increase, and an
Ops action for a note stuck `paid`.
