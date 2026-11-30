# Off-platform purchases: outside suppliers, their orders, receipts, invoices and payments

**Status:** built (FG-23, 2026-11-27); waits for the batch gate. Builds on
[purchasing.md](purchasing.md) §8 (TD-05: the approval policy), §9 (TD-06: purchase orders) and
§10 (TD-14: budgets), [goods-receiving.md](goods-receiving.md) (TD-10: receipts by line,
corrections as versions), [invoice-matching.md](invoice-matching.md) (TD-15: the supplier's
documents, the AI reading, the three-way match), [site-inventory.md](site-inventory.md) (TD-26:
the site's stock ledger) and [trade-extras.md](trade-extras.md) E2 (the trade statement).

## 1. Purpose and boundary

A contractor orders 200 bags of cement from the dealer down the road, who is not on the platform.
Until now that spend sat outside every ledger: a purchase order existed only for a platform order
(purchasing.md §9), site stock was fed only by platform receipts (site-inventory.md S1, S3), and
budgets, matching and the trade statement saw only platform orders. A site that buys half its
material locally had a stock ledger, a budget and a statement that were each half true.

FG-23 lets a business keep its **outside suppliers** and record its **outside purchases** to them:
an outside purchase order, approved under the business's own policy and numbered; the goods
received line by line; the supplier's invoice recorded (with the AI reading) and matched three ways;
each payment recorded with its UTR or cheque number and the TDS deducted. What is received enters
the **same site stock ledger** as platform receipts; the order commits to the **same budgets** at
issue and its invoices are counted as actuals; the trade statement and the spend by project show it,
**marked as outside**. A site's **opening stock** can be entered as a counted adjustment.

It does **not**: move money (no payment, escrow, hold, payout or refund on the platform; a payment
here is a record of one the business made itself); make an outside supplier a platform seller or
let it sign in (it never sees anything); issue any tax document (the supplier's own invoice is the
document); file TDS returns or GSTR-2B (FG-29 reconciles GSTR-2B against these invoices); keep job
costing (FG-21 reads the figures this records); amend an issued order's quantities or prices (as P19:
cancel and raise again).

| # | Invariant |
|---|---|
| O1 | Everything is the buying business's own: its suppliers, orders, receipts, documents and payments are reached only under `/v1/orgs/:orgId` with the session's active organisation (`orgScoped`), and another business's id answers 404. Ops read, never write. |
| O2 | An issued order is fixed: its lines, supplier and site never change after issue (O-P5). Receipts and payments are append-only (corrections and voids are new facts, the old kept, by trigger). |
| O3 | A unit enters a site's stock once: each receipt or correction posts only the difference from what the ledger already took from that order line and lot (as S3), in the receipt's transaction under the site's lock. |
| O4 | Approval is the platform's: the same policy, the same request table, the same decision route and the same check at issue as a checkout's; one approval issues one order. |
| O5 | Each stage counts once in budgets: approved while waiting to issue, committed from issue, received from receipts, invoiced as actuals beside them; a closed rest or a cancellation frees only the open part. |
| O6 | No money moves; amounts are integer paise and rates basis points throughout. A payment record is idempotent by key and never edited. |

## 2. Decisions

| # | Decision |
|---|---|
| O-S1 | **An outside supplier is the business's private record**, not a party: `commerce_outside_suppliers` (`osp_`) with its name, GSTIN (15 characters, the state code 01 to 38, the PAN inside it and the check character verified), optional PAN where it has no GSTIN, optional Udyam (`UDYAM-XX-00-0000000`), a contact name, phone and email, and an address with its state code and PIN code. One active supplier per GSTIN in a business (409 `SUPPLIER_EXISTS`). Created and edited by members who prepare purchases (on the version seen, 409 `SUPPLIER_CHANGED`), archived (never deleted) once nothing is open to it. At most `max_suppliers` active. |
| O-P1 | **An outside purchase order** (`commerce_outside_purchase_orders`, `opo_`): a supplier of the business, one of its open sites (required: stock and budgets are per site), lines (1 to `max_lines`) each a **catalogue variant or a free-text item** with its unit (the GST unit codes the price list uses), whole quantity, rate per unit, GST rate, HSN; an optional freight with its GST rate; the date wanted and the buyer's terms. Taxable = quantity × rate; GST half up to the paisa per line; totals added. A free-text item is keyed for stock as `item:<digest of its words and unit>` so the same words at a site meet the same balance. |
| O-P2 | **Raised from a BOQ**: `fromBoq` names one of the business's BOQs and rows; each row becomes a line with its item and size as the description, its matched variant when the buyer confirmed one, its unit where it is a GST unit code, and its cart quantity (or its quantity rounded up); rates are then typed. The order keeps the BOQ and each line its row. |
| O-P3 | **States:** `draft` → `issued` → `closed`; `draft` or `issued` → `cancelled`. A draft is edited whole on the version seen; editing it makes any request for its approval stale (P13). Issue needs `org:purchases:place`; cancelling is allowed only while nothing was accepted (409 `OUTSIDE_RECEIVED`); closing the rest (with a reason) once something was received (409 `OUTSIDE_NOTHING_RECEIVED` before: cancel instead). An order fully received stays `issued` with nothing open: what is left is the invoice and payments. Cancelling also needs no live payment (409 `OUTSIDE_PAID`: void it first). |
| O-P4 | **Approval (TD-05, O4).** The subject kind `outside_po` joins `saved_purchase`, `rfq` and `call_off`. Its placement is the site, the supplier's city and PIN code, and per line its item key, the supplier's id as the seller, units and taxable amount; it is asked through the existing request (`POST …/approval`), decided through the existing decision route by whoever the policy allows (owners, named approvers within limit and sites; not one's own unless allowed) and listed with the business's other requests. Issuing asks the same check (`purchaseApprovals.check`) and uses the approval up in the issuing transaction under its lock, so one approval never issues two orders (409 `PURCHASE_APPROVAL_REQUIRED`, `_PENDING`, `_STALE`, `_REVOKED`). The budgets the request touches are counted from its asking with the order's own categories and GST (not Catalogue's, which a free-text line lacks). |
| O-P5 | **Numbered at issue in a series of its own:** `commerce.outside_purchases.number_format` (`OPO/{fy}/{seq}`) and `.number_digits` (5), per business and financial year, the next number taken under the series' row lock in the issuing transaction, as P16. **Why its own series** rather than the platform's `PO/` one: a platform purchase order is numbered when its order is paid, by the platform, and states the platform's terms; an outside one is the business's own letter to a dealer, numbered when it is issued. One series would interleave two different documents, and a dealer, an accountant or GSTR-2B reconciliation (FG-29) could not tell from the number which side keeps the record. The format rules are the same (`purchaseOrderNumber`). |
| O-R1 | **Receipts use receiving's rules** (`receiptLinesOf`, TD-10 R3, R4): per line counted, accepted, damaged and rejected adding up, the delivery note's quantity (short and excess worked out against it), batch, shade and calibre; never more accepted than ordered across receipts (`OVER_ORDERED`); who received and when (after issue, not in the future); an `Idempotency-Key`; corrections as versions naming the one replaced, the replaced kept by trigger, at most `commerce.receiving.versions_limit`. Recorded by `org:purchases:receive` (owners and receivers). **Held for inspection is not offered** (422): the dealer is at the gate, so goods are accepted, damaged or rejected there; inspection holds stay platform-only (no money to hold). |
| O-R2 | **Receipts feed site stock (O3).** In the receipt's or correction's transaction, under the site's lock, accepted per line and lot (`acceptedByLot`) is compared with what the ledger took from that outside order line and lot, and only the difference is posted (`receipt` in, `receipt_correction` out) with `outside_po_id`. A correction taking back goods already issued, sent or used is refused (409 `SITE_STOCK_IN_USE`), as S3. Per business, `commerce.site_stock.enabled` applies as it does to platform receipts. |
| O-R3 | **Opening stock** (`POST …/site-stock/:contextId/opening`): a keeper who may correct the site (S7's `corrections_by`) enters what the site held before the ledger knew it: a variant or free-text item, unit, lot, counted quantity and a reason (3 to 500). It posts one `opening` movement (`count` → `available`, counted as the quantity, expected 0) under the site's lock, once per balance (409 `OPENING_EXISTS`: count the store instead), with an `Idempotency-Key` and when it was counted (S9's backdate rule). |
| O-I1 | **Invoices are TD-15's supplier documents** with `outside_po_id` instead of an order: the same `supplier_invoice` upload (Media checks type and first bytes), the same AI reading (`supplier_document_extract`, a draft with its evidence used once by the person who asked), the same checks (lines on the order's lines, whole quantities, money adding up to the total exactly, GSTIN form), draft until confirmed (`confirm_by_other` applies), fixed once confirmed and only withdrawn with a reason. Recorded by `org:purchases:receive`. A supplier's GSTIN on the document that differs from the supplier record's is refused (422 `DOCUMENT_INVALID`). |
| O-I2 | **Three-way match with TD-15's rules** (`findingsOf`, `fingerprintOf`, `outcomeOf`): ordered is the order's lines and freight, received is accepted (from current receipt versions), the supplier set is the confirmed invoices less credit notes; there is no issued set. The receipt leg is compared once anything was received. `duplicate_invoice`: the same number key in the same financial year on another outside order of the same supplier of the business. Tolerances, blocking codes are the business's `commerce.matching.*` settings. Worked out on each read (nothing to hold, so nothing is stored but overrides). |
| O-I3 | **Overrides** by `org:purchases:approve` (there is no Ops money to protect, so the business's approvers decide), naming the finding's key and fingerprint with a reason, once per figures (unique, trigger-kept); changed figures need a new decision (TD-15 I5). |
| O-M1 | **Payments recorded, not made** (`commerce_outside_payments`, `opy_`): the day paid (not in the future), the amount that left the bank, the mode (`neft`, `rtgs`, `imps`, `upi`, `cheque`, `cash`, `other`), the reference (the UTR for a bank transfer, the cheque number for a cheque; required for both; letters and digits), TDS deducted with its section (`none`, `194Q`, `194C`, `other`) and amount, a note. Recorded by `org:purchases:place` with an `Idempotency-Key`; a payment recorded in error is **voided** with a reason (kept, by trigger). |
| O-M2 | **Settled never beyond what is owed:** what is paid plus TDS across live payments may not pass the larger of the confirmed invoices' total (net of credit notes) and the order's total (an advance before the invoice is normal) (409 `PAYMENT_BEYOND_OWED`). A payment is refused while a blocking finding stands not overridden (409 `MATCH_FINDINGS_OPEN`), as TD-15 M10 holds a payout. |
| O-M3 | **TDS where it applies** (an engineering reading, not legal advice; CA to confirm). On purchase of goods (Income-tax Act 1961 s.194Q; the 2025 Act's provision named by the section setting) a buyer whose turnover last year passed ₹10 crore deducts 0.1% of what it pays a supplier beyond ₹50 lakh in the financial year (5% where the supplier has no PAN). The order's page shows the supplier's year so far and, past the threshold, the amount at the rate as a **suggestion**; the business records what it deducted, since only it knows its turnover and whether 194C (works) applies instead. The threshold, both rates and the section's name are statutory settings. A cash payment above `cash_limit_paise` (₹10,000 a day to a person, s.40A(3)) is recorded with a warning, never refused: it already happened. |
| O-B1 | **Budgets (O5).** The commitment source `outside` joins `approval` and `order`: an issued order writes one line per order line (its category path from Catalogue for a variant, none for a free-text item, which only a whole-site budget covers), checked under the site's lock in the issuing transaction like a checkout's (409 `BUDGET_EXCEEDED`, or recorded where the business only warns); the approval it used stops counting in the same transaction. Its freight is its charges (spread as an order's). Received is accepted units in proportion; a closed rest leaves the commitment; a cancelled order counts nothing. **Actuals at the invoice:** a new figure, `invoicedPaise`, per budget: confirmed outside invoices less credit notes on the business's basis (goods; with their share of freight; with GST), beside committed and received. Platform orders' invoices stay out of it (invoice-matching.md §8, left). |
| O-V1 | **Statements and spend, marked as outside.** The trade statement for a month adds `outside`: each confirmed outside invoice and credit note dated in the month with its supplier, number, taxable, GST and total, and their totals apart; platform totals are unchanged. Spend by project (`GET /v1/orgs/:orgId/purchases`) adds `outsideInvoicedPaise` and `outsidePaidPaise` per project for orders whose site is the project's context. |
| O-V2 | **Ops read** (`commerce:read`): a business's outside orders and one order whole (receipts, documents, match, payments). No Ops write: nothing here is the platform's to decide. |

## 3. Data (`core_api`, migration `0239_off_platform_purchases`)

- `commerce_outside_suppliers` (`osp_`): `buyer_org_id`, `name`, `gstin`, `pan`, `udyam`, `contact_name`, `phone`, `email`, `address_line`, `city`, `state_code`, `pincode`, `status` (`active`, `archived`), `created_by`, `version`, timestamps. Partial unique (`buyer_org_id`, `gstin`) while active.
- `commerce_outside_purchase_orders` (`opo_`): `buyer_org_id`, `supplier_id` (FK), `procurement_context_id` (FK), `boq_import_id` (FK, null), `status` (`draft`, `issued`, `closed`, `cancelled`), `number` (unique per business, null while a draft), `lines` (jsonb, O-P1), `freight_paise`, `freight_gst_rate_bps`, `freight_gst_paise`, `taxable_paise`, `gst_paise`, `total_paise`, `wanted_by`, `terms_note`, `approval_id`, `issued_by`/`_at`, `closed_by`/`_at`/`close_reason`, `cancelled_by`/`_at`/`cancel_reason`, `request_key`/`request_hash` (unique per business), `created_by`, `version`, timestamps.
- `commerce_outside_po_series`: (`buyer_org_id`, `period`) primary key, `next_number`.
- `commerce_outside_receipts` (`ogr_`, append-only by trigger): `purchase_order_id`, `buyer_org_id`, `root_id`, `version`, `supersedes_id` (unique), `received_at`, `recorded_by`, `recorded_at`, `delivery_note`, `vehicle_number`, `lines` (TD-10's `ReceiptLine`), `correction_reason`, `request_key`/`request_hash` (unique per business).
- `commerce_outside_match_overrides` (`omo_`, written once by trigger): `purchase_order_id`, `finding_key`, `fingerprint`, `code`, `reason`, `decided_by`, `decided_at`; unique (order, key, fingerprint).
- `commerce_outside_payments` (`opy_`; only the void columns move, by trigger): `purchase_order_id`, `buyer_org_id`, `supplier_id`, `paid_on`, `amount_paise` (> 0), `mode`, `reference`, `tds_section`, `tds_paise`, `note`, `status` (`recorded`, `voided`), `recorded_by`/`_at`, `voided_by`/`_at`/`void_reason`, `request_key`/`request_hash` (unique per business).
- Changed: `commerce_supplier_documents.outside_po_id` and `commerce_document_extractions.outside_po_id` (FK; an order, an outside order or neither for a quotation; a live number once per outside order and kind); `commerce_site_stock_movements.outside_po_id` (FK) and the kind `opening`; `commerce_budget_commitments.source_kind` takes `outside`; `commerce_purchase_approvals.subject_kind` takes `outside_po`.

## 4. Routes (all `orgScoped` to the session's active organisation, members only)

| Route | Permission | |
|---|---|---|
| `GET /v1/orgs/:orgId/outside-suppliers` | `org:purchases:read` | Active first; `?status=archived` too |
| `POST …/outside-suppliers` · `PUT …/:supplierId` · `POST …/:supplierId/archive` | `org:purchases:prepare` | O-S1. 422 `SUPPLIER_INVALID`; 409 `SUPPLIER_EXISTS`, `SUPPLIER_CHANGED`, `SUPPLIER_LIMIT`, `SUPPLIER_IN_USE` |
| `GET /v1/orgs/:orgId/outside-purchase-orders` | `org:purchases:read` | The latest 200, `?status`, `?contextId`, `?supplierId` |
| `POST …/outside-purchase-orders` | `org:purchases:prepare` | A draft: lines or `fromBoq`. Idempotency-Key. 422 `OUTSIDE_PO_INVALID`, `SITE_CLOSED`; 409 `IDEMPOTENCY_MISMATCH` |
| `GET …/:poId` | `org:purchases:read` | The order, its receipts and line totals, documents, match, payments with TDS suggestion, approval, what the reader may do |
| `PUT …/:poId` | `org:purchases:prepare` | The draft again, on `version` (409 `OUTSIDE_PO_CHANGED`, `OUTSIDE_PO_NOT_DRAFT`) |
| `POST …/:poId/approval` | `org:purchases:prepare` | O-P4 (TD-05's codes) |
| `POST …/:poId/issue` · `/cancel` · `/close` | `org:purchases:place` | O-P3, O-P4, O-P5, O-B1. 409 `PURCHASE_APPROVAL_*`, `BUDGET_EXCEEDED`, `OUTSIDE_RECEIVED`, `OUTSIDE_PO_CHANGED` |
| `POST …/:poId/receipts` · `/receipts/:receiptId/corrections` | `org:purchases:receive` | O-R1, O-R2. TD-10's codes; 409 `SITE_STOCK_IN_USE` |
| `POST …/:poId/documents/extract` · `/documents` · `/documents/:documentId/confirm` · `/withdraw` | `org:purchases:receive` | O-I1 (TD-15's codes) |
| `POST …/:poId/overrides` | `org:purchases:approve` | O-I3. 409 `FINDING_CHANGED`, `OVERRIDE_DECIDED` |
| `POST …/:poId/payments` · `/payments/:paymentId/void` | `org:purchases:place` | O-M1, O-M2. 409 `PAYMENT_BEYOND_OWED`, `MATCH_FINDINGS_OPEN`, `OUTSIDE_PO_NOT_ISSUED`; 422 `PAYMENT_INVALID` |
| `POST /v1/orgs/:orgId/site-stock/:contextId/opening` | `org:stock:keep` | O-R3. 409 `OPENING_EXISTS`; 403 `OWNERS_CORRECT`, `NOT_CUSTODIAN` |
| `GET /admin/orgs/:orgId/outside-purchase-orders` · `GET /admin/outside-purchase-orders/:poId` | `commerce:read` (staff) | O-V2 |

Changed answers: `GET /v1/orgs/:orgId/trade-statement` (`outside`), `GET /v1/orgs/:orgId/purchases` (`outside…Paise`), budgets' figures (`invoicedPaise`), approvals list (`subjectKind` `outside_po`). Writes are limited per person (`commerce.outside_purchases.writes_per_hour`). Audit actions:
`commerce.outside_supplier.created|changed|archived`, `commerce.outside_po.drafted|changed|issued|cancelled|closed`, `commerce.outside_receipt.recorded|corrected`, `commerce.outside_match.overridden`, `commerce.outside_payment.recorded|voided`, `commerce.site_stock.opening`; with ids, counts and amounts, never names, notes or reasons. Documents keep TD-15's actions.

## 5. Events

None new. FG-10 owns handoff notifications; no other module consumes these records yet (FG-21's
job costing will read the budget ledger and the payments).

## 6. Screens

- **Web** (en; hi and kn machine drafts), from a business's purchases page, **Outside purchases**
  (`/account/purchases/outside?for=`): the outside orders with their state, number, supplier, site
  and totals; the business's outside suppliers with the forms to add, edit and archive one; and the
  form for a new order (supplier, site, lines of variant or free text, freight, wanted by, terms),
  also from a BOQ's rows. **An outside order** (`/account/purchases/outside/[poId]?for=`): its
  terms and state, the approval and the forms to ask for it, issue, cancel or close it; each line's
  ordered, received and open units with the receipt form (counted, accepted, damaged, rejected,
  batch per line) and corrections; the supplier's invoices (upload, read by AI, check, record,
  confirm, withdraw) and the match with its findings and the override form; payments with the
  record form (mode, UTR or cheque number, TDS with the suggestion) and void. The site stock page
  gains **Opening stock**. The budget page shows **invoiced**; the trade statement page shows the
  outside documents apart.
- **Ops**: on the business's page in the console, **Outside purchases**: the orders and one order
  read-only.
- **Pro**: none. A contractor's purchasing (BOQs, approvals, budgets, site stock) lives in the web
  account's purchases, where these sit beside the platform orders; Pro buys a job's materials only.

## 7. Settings (Commerce's; in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.outside_purchases.enabled` | on | default, `party:<buyer org>` | The feature, per business |
| `commerce.outside_purchases.number_format` | `OPO/{fy}/{seq}` | default | O-P5 |
| `commerce.outside_purchases.number_digits` | 5 | default | O-P5 |
| `commerce.outside_purchases.max_suppliers` | 500 | default | Active suppliers a business keeps |
| `commerce.outside_purchases.max_lines` | 100 | default | Lines on one order (at most 200) |
| `commerce.outside_purchases.writes_per_hour` | 120 | default | Per person |
| `commerce.outside_purchases.tds_goods_threshold_paise` | ₹50,00,000 | default; statutory, dated, two people | O-M3: s.194Q. CA to confirm |
| `commerce.outside_purchases.tds_goods_rate_bps` | 10 (0.1%) | as above | O-M3. CA to confirm |
| `commerce.outside_purchases.tds_goods_no_pan_rate_bps` | 500 (5%) | as above | O-M3: s.206AA. CA to confirm |
| `commerce.outside_purchases.tds_goods_section` | `194Q` | as above | The provision's name shown. CA to confirm (2025 Act) |
| `commerce.outside_purchases.cash_limit_paise` | ₹10,000 | as above | O-M3: s.40A(3), warned. CA to confirm |

## 8. Tests

- `services/core-api/test/outside-purchase-rules.test.ts` (pure): GSTIN check character (property:
  every valid body with its computed check passes, any other check fails), PAN from GSTIN, Udyam,
  a supplier's problems; line arithmetic (taxable, GST half up, totals add up; property test), item
  keys, the BOQ row to line; states; the approval placement; payments (reference by mode, settled
  never beyond what is owed, TDS suggestion across the threshold, cash warning); the match input.
- `services/core-api/test/off-platform-purchases.test.ts` (Postgres): a supplier added (bad GSTIN
  refused, a second with the GSTIN refused), an order drafted from lines and from a BOQ, approved
  under the business's policy by an owner and issued once with its number (a second issue refused,
  the approval used), budgets committed at issue and refused over, received in two parts and
  corrected, feeding site stock once (a replay adds nothing; a correction of issued goods refused),
  an invoice recorded and confirmed, matched with a price finding, overridden, payments recorded
  (beyond owed refused, while a blocking finding stands refused, replayed by key, voided), the
  invoiced figure in the budget, the statement and the spend marked outside, opening stock once,
  Ops reading; another business, a member without the permission, and a stranger refused.
- `apps/web/test/outside-purchases.test.tsx`: the forms' readers (rupees to paise, lines, receipt
  lines, payment), the words for every state, mode and finding, what each role is offered.
- `apps/web/e2e/outside-purchases.spec.ts`: supplier → order → approve → issue → receive → invoice
  → match → pay, on the screens.

## 9. Decisions taken unattended

| Decision | Chosen | Why |
|---|---|---|
| Where it lives | Commerce, beside the platform's purchasing | It reuses Commerce's approval, receiving rules, site ledger, budgets and supplier documents directly; a module of its own would need ports into each |
| Permissions | No new one: prepare (suppliers, drafts, asks), place (issue, cancel, close, payments), receive (receipts, invoices), approve (overrides) | The same roles mean the same things for platform and outside purchases; owners alone place and pay, as P5 and trade credit already have it |
| PO numbering | A series of its own, `OPO/{fy}/{seq}` | O-P5: two kinds of document, two series; the format rules are shared |
| Site required | Yes | Stock and budgets are per site; a business without one makes a "Yard" or "Head office" site |
| Quantities | Whole units | Receipts and the site ledger count whole units (TD-10, S1); a dealer's 2.5 t is typed as 2500 KGS |
| Held for inspection | Not offered on outside receipts | Inspection exists to hold a platform supplier's money; there is none here |
| Amending an issued order | Not built: cancel (before receipt) or close the rest, and raise again | As P19; approval and budgets then see the new order afresh |
| Match storage | Worked out on each read; overrides stored | Nothing waits on a sweep: no payout to hold, and payments ask the match afresh |
| Payment while findings stand | Refused until overridden or corrected | The off-platform equivalent of TD-15's held payout: the business's own control |
| Payment ceiling | Larger of invoiced and ordered | Advances before an invoice are common with local dealers; more than either is an error |
| TDS | Suggested, recorded as typed | Whether 194Q applies turns on the buyer's turnover, which the platform does not know; the CA confirms the reading |
| Cash over the limit | Warned, not refused | A record of a payment already made; refusing it would hide spend |
| Invoiced in budgets | A figure of its own, outside orders only | Committed stays what it was for every source; platform invoices are TD-15's left item |
| Opening stock | Once per balance, by those who may correct | A second opening is a count; who may count already decides corrections |
| Pro | No screen | Contractors' purchasing lives in the web account; Pro buys a job's materials only |
| Supplier contact | Kept as the business's record; the business clears it by editing | A dealer's counter phone and email are business contacts; no person signs in |

## 10. Left, and for the owner and the CA

- **Left:** amending an issued order's quantities or prices; a part payment's allocation across
  several orders of one supplier (each payment is for one order); inspection holds on outside
  receipts; a PDF of the outside order to send the dealer (the page prints); the outside section
  in the trade statement's PDF (the page and the JSON carry it); MSME 45-day warnings for an outside
  supplier with Udyam (FG-03 reads `udyam` when it lands); GSTR-2B reconciliation (FG-29); job
  costing (FG-21); messages to approvers (FG-10's events cover platform approvals only).
- **Security review (2026-11-27):** no critical or high finding; org scoping and permissions held
  on every route. Fixed: a payment takes the order's matching lock, as document confirmations and
  withdrawals do, so it never passes an invoice being confirmed with a blocking finding; a confirmed
  invoice is not withdrawn while live payments would then settle more than is owed (409
  `OUTSIDE_PAID_BEYOND`); supplier creates take a lock per business so the limit holds; a draft
  share-locks its supplier and an issue checks the site and supplier again in its transaction.
  Left (low): a typed line's `boqRowNo` is not checked against the BOQ (the business's own
  record); recording a document takes an optional Idempotency-Key, as the platform route does (the
  number's unique index stops a duplicate).
- **For the owner:** every default in §7; whether a receiver may also record payments (today owners
  only); whether payments while findings stand should only warn.
- **For the CA:** O-M3's reading of s.194Q (threshold per supplier per financial year counted on
  payments here, the buyer's ₹10 crore turnover condition left to the business, 206AA's 5% without
  PAN) and s.40A(3)'s ₹10,000; the 2025 Act's provisions replacing them.
