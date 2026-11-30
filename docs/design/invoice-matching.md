# Invoice, purchase order and receipt matching, and reviewed quotation and invoice extraction

PRODUCT_PLAN.md, task TD-15 (2026-11-17). Builds on [purchasing.md](purchasing.md) §9 (TD-06: the
purchase order, never amended in quantity or price, P19), [goods-receiving.md](goods-receiving.md)
(TD-10: receipts per part and line, corrections as versions, §6's line totals, R10's hold on the
supplier's money), [returns.md](returns.md) (TD-11: returns and shortfall credits in parts, each with
the seller's credit note), [payment-visibility.md](payment-visibility.md) (TD-12: payout states,
Ops' exceptions after a grace), [invoices-and-tax.md](invoices-and-tax.md) (the seller's goods
invoice issued once, by Payments, on its behalf) and [listing-extraction.md](listing-extraction.md),
[ai-gateway.md](ai-gateway.md) (AI drafts a person reviews). Acceptance criteria:
[procurement-roadmap.md](procurement-roadmap.md), TD-15.

## 1. Purpose and boundary

A contractor's purchase order says 90 bags at ₹350; the site accepted 85; the supplier's own
invoice, typed in its accounts software, says 100 bags at ₹360. Nothing compared them: the platform
issues the supplier's goods invoice on its behalf from the order itself (so it always agrees with
the purchase order), the receipt lived beside it, and a supplier's own invoice had nowhere to go.

TD-15 compares, for each seller order a business bought under a purchase order, **what was
ordered** (the purchase order), **what was received** (TD-10's accepted quantities, less what TD-11
took back) and **what was invoiced** (Payments' issued goods invoice less its credit notes, and,
separately, the supplier's own invoices and credit notes captured on the platform). Each
difference is a **finding** of its own kind (quantity against the order, quantity against the
receipt, price, tax, freight, a duplicate number, a second tax invoice for a supply already
invoiced, a missing receipt), measured against explicit tolerances. A blocking finding holds the
supplier's payout through TD-10's hold while the money is still held, or, once it was paid out,
becomes a refund investigation for Ops. Ops (and, where a business allows it, its approvers)
override a finding once, with a reason, for exactly the amounts they saw. A supplier's or a
buyer's invoice and a dealer's quotation can be read by AI into a draft that keeps its evidence
(the file, and for each value the page and the words it was read from) and counts for nothing
until a person confirms it.

**Already there (TD-01 audit: partial), reused and not rebuilt:** the seller's goods invoice issued
once per order by Payments (`P/invoices/goods.ts`; its lines with HSN, quantity, taxable value,
rate and tax; never issued twice for a hold), its credit notes for cancellations, claims and each
refunded return or credit, never beyond the invoice (`returns.md` R5); the purchase order with its
lines, rates and freight (TD-06); receipts with accepted, held and rejected quantities and their
line totals (TD-10 §6); returned and credited units per line (`return-units.ts`, TD-11 R8);
receiving's hold on the supplier's money (`receiving:<order id>` at Payments, R10, its lock, its
intents and its sweep); TD-09's exception workspace; TD-12's grace before an exception; the AI
gateway with its prompts, quotas, switches, call log and mock, its PDF document part, and the
listing extraction's rule that a draft is used only by a person's own save naming the call (E4);
Media's purposes, upload checks (the file's type and first bytes, `complete`) and ownership. What
was missing: any comparison of the three, a supplier's own invoice as a record, tolerances,
overrides, extraction of an invoice or a quotation.

It does **not**: issue, cancel or credit a tax invoice (Payments' goods invoice stays the only
one the platform issues, and TD-15 never asks for one); refund or recover money (a refund is
TD-11's return or shortfall credit, a recovery TD-12's); amend a purchase order (P19); count
invoiced amounts in budgets (purchasing.md §10.6, left); keep an accounts-payable ledger (a
payable on credit is TD-17's: §8); match a personal (household) order, which has no purchase
order.

| # | Invariant |
|---|---|
| I1 | A finding is worked out from the documents, receipts and returns as they stand: reading the match twice changes nothing; checking it twice opens one exception. |
| I2 | Nothing is counted twice: a receipt's correction replaces it (TD-10 R4), a return or claim counts once by its state, a credit note subtracts its own lines from its own set, an imported copy of the issued invoice is reconciled to it, never added to it. |
| I3 | Only a confirmed document counts. A draft (typed or drafted by AI) is evidence until a person confirms it; a confirmed document is never changed (a database trigger), only withdrawn with a reason. |
| I4 | The platform never issues a second tax invoice for a supply: TD-15 asks Payments for nothing; a captured invoice with another number than the issued one is a finding. |
| I5 | An override covers one finding for the figures it was decided on; a change of figures is a new finding needing a new decision. Each is decided once (a unique index), by someone the business's setting allows, with a reason, audited. |
| I6 | A blocking finding never frees money by itself: while it stands (not overridden) the supplier's payout is held through receiving's own dispute; Ops cannot close its exception by hand. |
| I7 | A buyer sees only its own orders' documents, a supplier only its own orders'; a file is reached only through the order it belongs to; another business's order is never named. |

## 2. Decisions

| # | Decision |
|---|---|
| M1 | **What is matched.** Each seller order of a business's checkout that has an issued purchase order (one per seller order, TD-06 P15), while its business's switch is on (`commerce.matching.enabled`, per buying business with `party:<org>`). One match per seller order; a supplier may invoice it in several invoices and the site receive it in several receipts. A personal order, an order with no purchase order, and one cancelled before it was dispatched are `not_applicable`. |
| M2 | **The three legs, per purchase order line.** *Ordered*: the line of the purchase order's revision in force: quantity, rate, taxable value, GST rate and tax, and the order's freight with its GST (P19: never amended, so the same as the order's). *Received*: TD-10's `accepted` (current receipt versions plus inspection releases), plus what is still `held` for inspection (not yet decided, so not yet a difference), less units TD-11 took back (refunded returns and the claim's lines: `returnedUnitsOf`). *Invoiced*, in two sets kept apart: the **issued** set (Payments' goods invoice of the order's hold less its credit notes, line by line, read through `GET /v1/invoices?holdId=` with its lines) and the **supplier's** set (its confirmed invoices less its confirmed credit notes, captured on the platform, M6). Several receipts, invoices and credit notes add up within their leg; nothing is counted twice (I2). |
| M3 | **Separate checks, each a finding with its own code.** `qty_over_ordered` (a set bills more of a line than the purchase order); `qty_over_received` (a set bills more of a line than was received, M5); `price` (a document line's taxable value against the purchase order's rate times its quantity, pro rata to the paisa); `tax` (a line's GST rate other than the order's, or its GST against its taxable value at the order's rate); `freight` (the supplier set's stated freight and its GST against the order's); `duplicate_invoice` (the supplier's invoice number already on another of its orders' confirmed invoices in the same financial year); `issued_conflict` (a captured invoice of an order the platform invoiced, under another number than the issued invoice's: M7); `receipt_missing` (delivered `receipt_wait_days` ago, nothing recorded as received). The example of the roadmap, invoice 100 / purchase order 90 / accepted 85, gives `qty_over_ordered` (100 against 90) and `qty_over_received` (100 against 85) on the supplier's set, and `qty_over_received` (90 against 85) on the issued set until a shortfall credit's note brings it to 85. Price and tax are checked on invoices only (a credit note is priced by TD-11's R4, in parts); freight only on the supplier's set (the platform's freight invoice is issued from the order itself). Billing less than ordered or received is no finding: nobody pays for what was not billed. |
| M4 | **Explicit tolerances.** Quantity: `quantity_tolerance_bps` of the quantity it is compared with, rounded down to whole units (default 0: exact). Price: the larger of `price_tolerance_paise` per line and `price_tolerance_bps` of the expected value (defaults ₹1 and 0, for a supplier's own software rounding a rate). Tax: `tax_tolerance_paise` per line (₹1). Freight: `freight_tolerance_paise` (₹1). Each finding keeps the expected and the actual figure, the difference and the tolerance it was measured against, so a person sees why it is one. All per buying business. |
| M5 | **When the receipt leg is compared.** A set is compared with what was received only once the order is delivered (every part, TD-10 R2) and the business recorded at least one receipt for it: parts still on the road are not missing, and a business that does not record receipts is not flooded. Held goods count as received until an inspector decides them (TD-10 already holds the money meanwhile); goods rejected at inspection then fall out of `accepted`. `receipt_missing` says that a delivered order has had no receipt for `receipt_wait_days` (default 3). |
| M6 | **The supplier's own documents.** Recorded by the supplier's members (`org:orders:manage`) or by the business's receivers (`org:purchases:receive`) for an invoice they were handed: an invoice or a credit note (naming the captured invoice it credits), its number, date, the supplier's GSTIN, its lines mapped to purchase order lines (whole quantities, taxable value, GST rate and tax), its freight (stated or not) and round-off, and the **file** (Media's new `supplier_invoice` purpose: a PDF or photo, private, checked at upload as every file is, owned by the uploader's organisation). The lines, freight and round-off must add up to the stated total exactly (422 `DOCUMENT_TOTAL`); one number per order and kind (409 `DOCUMENT_EXISTS`); a credit note never more of a line than its invoice, counting the invoice's other live credit notes (drafts too). A recorded document is a **draft** until someone of the same side confirms it (on the version seen, 409 `DOCUMENT_CHANGED`); with `confirm_by_other` (per buying business) not the person who recorded it (403 `SELF_CONFIRM`). Confirmed, it is fixed (I3); either side's member may withdraw its own side's document with a reason, and record it again. |
| M7 | **Imported invoices are reconciled, never issued again.** When the platform issued the order's goods invoice, a captured invoice bearing that invoice's number is **reconciled** to it (shown as the same document; its figures are still checked as the supplier's set); one bearing another number is `issued_conflict`: a second tax invoice for a supply already invoiced, for the supplier to withdraw (or Ops to override with a reason, for example a supplier's own delivery challan typed as an invoice). TD-15 never asks Payments to issue, cancel or credit a document. |
| M8 | **Duplicates.** Within an order a number is refused (M6). Across a supplier's orders the same number in the same financial year (by the document's date, April to March) is `duplicate_invoice` on each; the other order is named to Ops and the supplier, never to the buyer (I7). |
| M9 | **Extraction with evidence, confirmed by a person.** `POST …/extract` sends the uploader's own `supplier_invoice` file (a PDF as a document part; a photo as an image, through its EXIF-free variant and never the original, 409 `PHOTO_NOT_READY` until Media has made it) through the gateway's new prompt `supplier_document_extract`, which answers each value **as printed** with its page and the words it read it from, and how sure it is. core-api reads the printed values by fixed rules (an amount in rupees with Indian or Western grouping to paise; a date in day-month-year, ISO or with a month name; a GST rate in per cent; a whole quantity), drops what it cannot read with the reason, and suggests a purchase order line for each invoice line by its order. The route keeps the reading (`commerce_document_extractions`: the draft with its evidence, the gateway's call, model and prompt version) and saves nothing else. Recording a document may name the reading (`extractionId`): it must be one made by the same person of the same organisation and side, of the same file, kind and order, in the last day, used once (unique); the document keeps the reading's evidence, model and prompt version and the fields the person kept as drafted, worked out by the server (never taken from the browser). A draft from AI is a draft like any other: it counts only once confirmed (I3). A business may also capture a dealer's **quotation** the same way (kind `quotation`, no order, `org:purchases:prepare`): kept as confirmed evidence of the quoted lines, rates and validity; filling a rate agreement or a bid from it is left (§8). AI switched off, out of quota or refusing answers no draft; typing the document stays open (G6). |
| M10 | **What blocks, and what becomes a refund investigation.** Which codes block is a setting (`blocking_checks`, per buying business; default every code but `receipt_missing`). A blocking finding, not overridden, seen for `grace_minutes` (M12): **while the order's money is still held** (not released) and `holds_payout` is on, it holds the supplier's payout through receiving's own dispute (goods-receiving.md R10: the same reference, lock, intents and sweep; Payments releases nothing while a dispute is open; a claim or a return holds the money itself meanwhile, M3 of TD-10); the remedy is `hold_payout`. **Once the money was released** (the supplier paid, as the marketplace is prepaid), nothing is left to hold: the remedy is `refund_investigation`, Ops' exception says so, and Ops settle it through TD-11 (a shortfall credit or a return refunds the buyer) or TD-12 (a supplier recovery), or override it. A non-blocking finding (or `holds_payout` off) only informs: it opens the exception, holds nothing. On a credit or payable model (TD-17, not built) the same blocking findings are meant to block the payable; recorded here so TD-17 reads `holdsPayout` the same way. |
| M11 | **Controlled overrides.** Ops (`commerce:claims:resolve`) always; the business's approvers (`org:purchases:approve`) too when its `override_by` is `ops_or_buyer`. An override names the finding's key and the fingerprint it saw (its figures), with a reason (3 to 500 characters); it is refused when the finding is no longer current or its figures changed (409 `FINDING_CHANGED`) and decided once (409 `OVERRIDE_DECIDED`, a unique index under the match's lock). Who and when are kept; the reason is shown to Ops and the business, not the supplier. Audited `commerce.invoice_match.overridden` with the code and side, never the reason. |
| M12 | **The check.** Run after a document is confirmed or withdrawn and after an override (in the request, after its own transaction), by Commerce's sweep (orders with a purchase order, least recently checked first; settled ones within `check_days`), and by Ops (`POST …/matching/check`). Under the match's lock it works out the findings, carries each one's `firstSeen` (as TD-12's Y5) while the finding stands under its key, whatever its figures (other figures are the same trouble and need a new decision, I5, but never start the grace again, or a credit note for one unit would free a held payout for its length, I6; only the new figures of a finding that was overridden are seen anew), and keeps them on the order's match row with `holdsPayout` and the remedy. A finding not overridden and seen for `grace_minutes` (default 30: a return's credit note on its way never raises one) opens Ops' exception `invoice_mismatch` (first step `match_invoice`, `reported`, dated by its newest finding so that one that came after Ops closed it by hand opens it again, its note naming the codes, never figures or words); none left closes it as `cleared`. Ops cannot close it by hand while a blocking finding stands (409 `MATCH_FINDINGS_OPEN`): they override or the documents are corrected. Then receiving's dispute is brought in line (taken or cleared under its lock). The sweep also looks at any match that holds a payout whatever became of its order: a cancelled order's match stops applying and lets go, as Payments refunds a disputed hold only by Finance's hand. It runs beside the payment check's sweep, each whatever the other did (both raise one order's failure after their rest). Payments down: the check keeps the previous row and the sweep tries again; the views answer 503. |
| M13 | **Who sees what.** The business (`org:purchases:read`): its order's lines, both sets, every document and file (the supplier's too), findings with their figures and overrides with reasons; never another business's order named by a duplicate. The supplier (`org:orders:read`): the same for its own order, the other order of its own duplicates, overrides without their reasons. Ops (`commerce:read`, city-scoped as the order routes are): everything, with the check's time and the exception. Files: the uploader's organisation reads its own through Media; the other party only through Commerce's link on the order it may see. |

## 3. Data (`core_api`, migration `0189_invoice_matching`)

- `commerce_supplier_documents` (`sdc_`): `kind` (`invoice`, `credit_note`, `quotation`),
  `order_id` (FK `materials_orders`; null only for a quotation), `buyer_org_id`, `seller_org_id`
  (null for a quotation from a supplier not on the platform), `recorded_side` (`buyer`, `supplier`),
  `against_id` (a credit note's invoice, FK to the table), `number`, `number_key` (upper-cased,
  letters and digits only), `issued_on` (date), `valid_until` (a quotation's), `supplier_gstin`,
  `supplier_name`, `lines` (jsonb: `lineNo` (a purchase order line; null on a quotation),
  `description`, `hsn`, `quantity` (digits, whole on an invoice), `unit`, `unitPricePaise`,
  `taxablePaise`, `gstRateBps`, `gstPaise`), `freight_paise` and `freight_gst_paise` (null: not
  stated), `round_off_paise` (−100 to 100), `total_paise`, `file_id` (Media), `extraction_id` (the
  reading it was drafted from; unique when set), `ai_model`, `ai_prompt_version`, `ai_fields`
  (text[]), `evidence` (jsonb: per field its drafted value, page, the words read, confidence),
  `status` (`draft`, `confirmed`, `withdrawn`),
  `recorded_by`, `recorded_at`, `confirmed_by`, `confirmed_at`, `withdrawn_by`, `withdrawn_at`,
  `withdraw_reason`, `version`, `updated_at`. One live number per order and kind (a partial unique
  index); indexes by order, by supplier and number key (duplicates), by buyer and kind. A trigger
  refuses any change to a confirmed document but its withdrawal, and any delete. A business record
  of the two organisations: who recorded, confirmed and withdrew it by member id; the supplier's
  name and GSTIN, the withdrawal's reason and the words the AI read are the organisations' (a sole
  proprietor's GSTIN holds a PAN). Kept as receipts are when a person is erased
  (`commerce/personal-data.ts`); the file is the organisation's upload, not a person's.
- `commerce_document_extractions` (`dex_`): `org_id`, `side`, `kind`, `order_id` (null for a
  quotation), `file_id`, `ai_call_id` (unique), `ai_model`, `ai_prompt_version`, `draft` (jsonb: the
  values read with their evidence), `created_by`, `created_at`.
- `commerce_invoice_matches`: `order_id` (PK, FK), `status` (`not_applicable`,
  `awaiting_documents`, `awaiting_receipt`, `matched`, `exceptions`), `findings` (jsonb: each
  `{key, code, set, lineNo, documentId, expected, actual, difference, tolerance, blocks,
  fingerprint, firstSeen, overridden}`), `holds_payout`, `remedy` (`none`, `hold_payout`,
  `refund_investigation`), `checked_at`, `version`, `updated_at`. Indexed by `checked_at` and by
  `holds_payout`.
- `commerce_match_overrides` (`mov_`): `order_id` (FK), `finding_key`, `fingerprint`, `code`,
  `side` (`ops`, `buyer`), `reason`, `decided_by`, `decided_at`. Unique (`order_id`, `finding_key`,
  `fingerprint`). Written once (trigger).
- `commerce_order_exceptions`: kind `invoice_mismatch`.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/matching/:orderId` | `org:purchases:read` | M2, M3, M13: lines, documents, findings, overrides, `mayOverride` |
| `POST /v1/orgs/:orgId/matching/:orderId/documents/extract` | `org:purchases:receive` | M9: `{fileId, kind}`; an AI answer or a reason; saves nothing |
| `POST /v1/orgs/:orgId/matching/:orderId/documents` | `org:purchases:receive` | M6: a draft. Idempotency-Key. 409 `DOCUMENT_EXISTS`; 422 `DOCUMENT_INVALID`, `DOCUMENT_TOTAL`, `FILE_INVALID`, `EXTRACTION_UNKNOWN` |
| `POST …/documents/:documentId/confirm` · `/withdraw` | `org:purchases:receive` | M6: `{version}` · `{version, reason}`. 403 `SELF_CONFIRM`; 409 `DOCUMENT_CHANGED`, `DOCUMENT_NOT_DRAFT`, `DOCUMENT_WITHDRAWN`, `DOCUMENT_CREDITED` (an invoice with a live credit note) |
| `POST /v1/orgs/:orgId/matching/:orderId/overrides` | `org:purchases:approve` | M11: `{findingKey, fingerprint, reason}`. 403 `OVERRIDE_NOT_ALLOWED`; 409 `FINDING_CHANGED`, `OVERRIDE_DECIDED` |
| `GET /v1/orgs/:orgId/seller-orders/:id/matching` | `org:orders:read` | M13 |
| `POST /v1/orgs/:orgId/seller-orders/:id/invoices/extract` · `/invoices` · `/invoices/:documentId/confirm` · `/withdraw` | `org:orders:manage` | M6, M9 for the supplier |
| `GET` · `POST /v1/orgs/:orgId/quotations`, `POST …/quotations/extract`, `…/quotations/:documentId/confirm` · `/withdraw` | read · `org:purchases:prepare` | M9: a dealer's quotation |
| `GET /admin/seller-orders/:id/matching` | `commerce:read` | Everything, the check and its exception |
| `POST /admin/seller-orders/:id/matching/check` | `commerce:manage` | M12 |
| `POST /admin/seller-orders/:id/matching/overrides` | `commerce:claims:resolve` | M11 |

Another business's, seller's or city's order is 404. Writes are limited per person and hour
(`writes_per_hour`). Audited: `commerce.supplier_document.recorded`, `.confirmed`, `.withdrawn`,
`commerce.invoice_match.exception` (codes), `.overridden`, `.rechecked`, with ids, kinds and
codes, never figures, words or files.

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.matching.enabled` | on | default, `party:<buyer org>` | M1: the feature's switch |
| `commerce.matching.quantity_tolerance_bps` | 0 | default, `party:<buyer org>` | M4 |
| `commerce.matching.price_tolerance_paise` | 100 | default, `party:<buyer org>` | M4, per line |
| `commerce.matching.price_tolerance_bps` | 0 | default, `party:<buyer org>` | M4 |
| `commerce.matching.tax_tolerance_paise` | 100 | default, `party:<buyer org>` | M4, per line |
| `commerce.matching.freight_tolerance_paise` | 100 | default, `party:<buyer org>` | M4 |
| `commerce.matching.blocking_checks` | every code but `receipt_missing` | default, `party:<buyer org>` | M10 |
| `commerce.matching.holds_payout` | on | default, `party:<buyer org>` | M10 |
| `commerce.matching.override_by` | `ops` | default, `party:<buyer org>` | M11: `ops` or `ops_or_buyer` |
| `commerce.matching.confirm_by_other` | off | default, `party:<buyer org>` | M6 |
| `commerce.matching.receipt_wait_days` | 3 | default, `party:<buyer org>` | M5 |
| `commerce.matching.grace_minutes` | 30 | default | M12 |
| `commerce.matching.check_days` | 90 | default | M12 |
| `commerce.matching.writes_per_hour` | 60 | default | Per person |

The gateway's own `ai.purposes.supplier_document_extract.*` (switch, quota of 20 a day per
organisation, effort, output ceiling) are Ops' as every prompt's.

## 6. Screens

- **Web** (English, Hindi, Kannada; Hindi and Kannada machine drafts for review):
  `/account/purchases/matching/<orderId>?for=<business>`, linked from the purchase order: the state
  and remedy, each line's ordered, received, returned and invoiced (issued and the supplier's), the
  documents (issued and captured, with their state and file), the findings with their figures and
  tolerance, overrides, and, for an approver where the business allows it, the override form.
- **Seller Hub** (English): on an order with a purchase order, "Your invoices and the buyer's
  match": the documents, the findings that hold its payout, and the form to record its invoice or
  credit note: upload the file, have it read (the drafted values each with the page and the words
  read), check and correct every figure, save, then confirm.
- **Ops**: on a marketplace order, "Invoice matching": the findings with their figures and whether
  each holds the payout or calls for a refund investigation, the override form, and "Check again".
  The exception kind is named in the workspace.

## 7. Tests

- `services/core-api/test/invoice-match-rules.test.ts` (pure): 100 / 90 / 85 as the roadmap's
  example; several receipts, invoices and credit notes; returns and shortfall credits never counted
  twice; held goods not a difference; receipt leg only once delivered and received; price, tax,
  freight each apart, at and past their tolerances; duplicates within a financial year only;
  reconciled versus conflicting imports; blocking per setting; remedy before and after release;
  overrides by fingerprint; grace from first sight, kept while a finding's figures change and given once more to an overridden finding's new figures; credit notes adding up against their invoice; the sweeps each run when one fails; a document's totals; printed amounts, dates,
  rates and quantities read without guessing (property test: an amount written with grouping reads
  back to its paise); the prompt's mock against its schema.
- `services/core-api/test/invoice-matching.test.ts` (integration): a business order's issued
  invoice matched to its receipt; the supplier's invoice of 100 against 90 ordered and 85 accepted,
  confirmed only by a person, holding the payout until Ops override it once (a second override and
  a stale fingerprint refused), released after; a buyer's override refused unless its business
  allows it; a copy of the issued invoice reconciled, another number a conflict; a duplicate number
  on another order; the extraction with its evidence kept, the call used once, another's file
  refused, a photo read through its EXIF-free variant or not at all; a held payout still held when a credit note changes the figures, and let go once the order is cancelled; a finding after release a refund investigation; Ops unable to close the exception by
  hand; a quotation captured and confirmed; other buyers, sellers and members refused.
- `apps/web/test/matching.test.ts`, `apps/seller/test/invoices.test.ts`,
  `apps/ops/test/order-matching.test.ts`: the words for every status, code and remedy (each
  language for the web), the forms' readers.

## 8. Left, and for the owner and the CA

- **Left:** filling a rate agreement or an RFQ bid from a confirmed quotation (TD-27's terms are
  still typed; TD-20); the business's web form to record and confirm a supplier invoice it was
  handed (the API is complete; Seller Hub has the supplier's form) and a web page for quotations
  (API only); invoiced amounts in budgets (purchasing.md §10.6); a payable on credit blocked by a
  finding (TD-17 reads `holdsPayout`); releasing the matched part early (Payments releases a hold
  whole, as TD-10 §8 item 2); ~~messages to the supplier when its payout waits for a finding~~ (built, FG-10, [handoff-notifications.md](handoff-notifications.md) H5); the
  supplier's payout view names the waiting reason as the site's receipt (`receiving`), the match's
  findings being on its order page; an e2e test; matching a personal order.
- **Left from the review (2026-11-18, each LOW):** the check reads its facts before it takes the
  match's lock (Payments is a call away), so a check that began before a document was confirmed
  or withdrawn may write the older findings after the newer check; the sweep puts it right within
  15 minutes. An order whose check fails for another reason than Payments being down is not
  stamped, so it stays first in the sweep's batch (TD-12 stamps a refusal; fifty such orders would
  starve it). A freight billed below the order's is a finding like one billed above (M3 compares
  either way). `rematch` after a confirm or withdrawal swallows a failed check (the sweep is the
  fallback) without a log line. A withdrawal's reason is shown to the other party (an override's
  is not shown to the supplier). A supplier's credit note may credit an invoice the business
  recorded, which the business then cannot withdraw before that note (409 `DOCUMENT_CREDITED`).
  Any member of the uploading organisation may read its `supplier_invoice` files through Media by
  id (the purpose has no `orgRead`: the two sides read under different permissions). A photo is
  read by the AI at the variant's 1280 px, which may be too coarse for small print; typing stays
  open. Readings (`commerce_document_extractions`) and drafts never recorded or confirmed are kept
  without an end date (at most the gateway's quota of readings a day per organisation). The
  supplier's GSTIN typed on a captured invoice is checked for its form only, not against the
  seller's registered GSTIN (an invoice from another legal entity is not a finding; for the CA
  with M7).
- **For the owner:** every default in §5; in particular whether a supplier's own invoice should
  block its payout by default (M10: yes, except a missing receipt), whether a business's approvers
  may override (M11: Ops only), and whether a document needs a second person to confirm (M6: no).
  Two things the design allows, for the owner to weigh (review, 2026-11-18): a business's
  receiver may record an invoice it says it was handed and so hold the supplier's payout until
  Ops override it (the supplier cannot withdraw the business's document); and a supplier frees a
  payout held by findings on its own invoice by withdrawing that invoice (the issued set's
  findings stay). Both are audited; neither is limited by a setting yet.
- **For the CA:** (1) M7: a supplier who also issues its own tax invoice for a supply the
  platform invoiced on its behalf has two tax invoices for one supply; confirm the platform's is
  the one to keep and the supplier must cancel its own. (2) The business claims input tax credit
  on the issued invoice less credit notes; confirm that a quantity invoiced beyond what was
  received is reversed until a credit note (s.16(2)(b)) and that the match's report suffices to
  evidence it. (3) The ₹1 per line round-off tolerance (M4).
