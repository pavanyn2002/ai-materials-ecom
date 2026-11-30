# Invoices, tax reports, payment links and export — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-13 |
| **Plan task** | R1-03 |
| **Inputs** | R1 plan T6, T12; compliance note §5.2, §5.4, §5.7; `docs/design/payments-ledger.md`; `docs/design/pricing.md`; ADR-0022 |
| **Deployable** | `services/payments` (plus PDFs through core-api's Documents & Media) |

---

## 1. Purpose and boundary

Payments issues {Brand}'s own GST tax invoices at the moment money is released. It produces the monthly inputs for the TCS return (GSTR-8) and the 194-O TDS return, and exports the ledger for accounting. It also creates payment links that let onboarded vendors collect from off-platform clients.

| From | To | Document | Issued by this task |
|---|---|---|---|
| {Brand} | Vendor or seller | Commission invoice (commission + 18% GST) | yes, at release |
| {Brand} | Customer | Platform-fee invoice | yes, at release when a fee is charged |
| {Brand} as deemed supplier (s.9(5)) | Customer | Service invoice for an unregistered vendor's work | yes, at release |
| Registered vendor or seller | Customer | Their own tax invoice (`supply`), issued on their behalf, with their registered address (Rule 46) | Vendors: **built in R1-22** (milestones.md Q3) when the breakdown carries `supplierGstin` and `supplierName` (and `supplierAddress`, R1-11); sellers' goods: **built in R1-11**, at dispatch with lines (materials-orders.md Q4); a line records a seller's own discount before GST in `discount_paise` (R3-06, `seller-promotions.md` S5) |
| Registered seller | Customer | Its credit note (`credit_note`) against a goods invoice, for refunded lines | **Built in R1-11** (materials-orders.md C7) |
| {Brand} | Customer | Its own service supplied in its own name (`platform_service`), today a paid inspection (B2C, place of supply the customer's state, SAC and text from core-api's pinned fee) | **Built in TF-13** (`inspection-fees.md` §4), when the inspection's hold is earned (`POST /v1/holds/:holdId/earn`), numbered in the platform-fee series (`PF/…`) |
| Registered seller | Customer | Its debit note (`debit_note`) against a goods invoice whose price rose, once the buyer paid the increase into the hold | **Built in FG-05** (`gst-documents.md` §3), its own `DN` series per supplier GSTIN |

| # | Invariant |
|---|---|
| I1 | Invoice numbers are consecutive and unique per series and financial year, at most 16 characters (CGST Rule 46), and never reused or skipped. A number is taken in the same transaction as the invoice |
| I2 | Invoices are immutable (database trigger); a correction is a credit note (R1-13) |
| I3 | Each release issues each of its invoices exactly once (unique on hold and kind), even when the release is replayed |
| I4 | An invoice's tax lines equal the release breakdown's lines: commission GST, platform-fee GST and 9(5) GST, split CGST/SGST or IGST exactly |
| I5 | The GSTR-8 input for a month equals the TCS postings in the ledger for that month, and the report says whether it does |
| I6 | A payment link exists only for a payee with an activated sub-merchant account, and its payee is that account (compliance §5.2) |

## 1a. The supplier's authority, and the IRP's window (plan TC-08)

- **Authority.** A `supply` invoice is the supplier's own document, issued by {Brand} in its name. Network keeps each business's acceptance of the written authority in force (`network_invoicing_authorities`, append-only: who, when, the version, the text's SHA-256 and register row, the request id). Projects (milestones, quick jobs) and Enquiries (vendor partners' bookings) ask `assertInvoicingAuthority` before a breakdown that carries `supplierGstin`, so a vendor's completion, Ops' release or a customer's approval that would issue one is refused with `INVOICING_AUTHORITY_MISSING` (409) until the owner accepts it in Pro (Verification). The text, its version, whether it is required and whether an earlier version still counts are dated two-person settings (`network.invoicing_authority.*`, lawyer to confirm). Payments is unchanged: the check sits where the supplier's fields are put on the breakdown, in core-api, where vendors live. **Sellers (FG-06, `seller-invoicing.md`)**: Seller Hub's onboarding and Business › Invoicing record a seller's acceptance; Commerce asks before a seller's goods invoice (dispatch); the owner may withdraw it (a new round, its history kept), which stops new invoices in its name even while the authority is not required; `network.invoicing_authority.grace_until` lets businesses already trading go on until a day.
- **A supplier's IRN (FG-06, `seller-invoicing.md` §3).** A seller's goods invoice, credit note and debit note to a business buyer get an IRN through the same GSP adapter and queue as {Brand}'s own when the seller's declared turnover band is above `tax.einvoice.supplier_threshold_paise` (₹5 crore, CA to confirm); Commerce passes the answer with the goods invoice and its notes follow it.
- **Reporting window.** `tax.einvoice.reporting_window_days` (30; 0: none): a document still `pending` more than that many IST days after its date is refused by Payments before the IRP (`EINVOICE_WINDOW_PASSED`, on Finance's queue), as the IRP refuses it for aggregate turnover of ₹10 crore or more (GSTN, from 1 April 2025).

## 2. Release breakdown additions (wire format, optional for compatibility)

| Field | Meaning | Rule |
|---|---|---|
| `supplyTaxablePaise` | Taxable value of the supply, excluding GST | **Required for registered payees** (`TAXABLE_VALUE_MISSING`). Must be ≤ `supplyPaise`; equals `supplyPaise` for unregistered payees (defaulted) |
| `customerStateCode`, `payeeStateCode` | Two-digit GST state codes for the place of supply | Default: the payee's GSTIN prefix, else {Brand}'s state (from `brand.legal.gstin`) |
| `serviceSacCode` | SAC of the service (the 9(5) and supply invoices) | Default `9954` (construction services). Projects (R1-22) passes the catalogue service's code |
| `supplierGstin`, `supplierName` | A registered supplier's GSTIN and legal name | Registered payees only, both or neither, and the GSTIN must be the payee's sub-merchant GSTIN when it has one (`BREAKDOWN_INVALID_LINE`). Issues the `supply` invoice: the supplier as issuer, the customer as recipient, the supply's taxable value and GST, intra-state when the place of supply is the GSTIN's state |
| `supplierAddress` | The supplier's registered business address from Network (R1-11) | With the supplier only; printed on its invoice |

Pricing's `releaseBreakdown` emits `supplyTaxablePaise`.

## 3. Data model (`payments` schema)

**`invoice_series`**: (`prefix`, `financial_year`) → `next_number`. Rows are created on first use. The number is taken with `INSERT … ON CONFLICT DO UPDATE … RETURNING`, so concurrent releases never share a number.

**`invoices`** (immutable):

| Column | Notes |
|---|---|
| `id` `inv_…`, `number` (unique per issuer GSTIN) | `CM/2627/000001` (commission), `PF/…` (platform fee), `SV/…` (9(5) service), `SP/…` (a supplier's own invoice, in a series per supplier GSTIN: `SP:<gstin>` in `invoice_series`) |
| `kind` | `commission` · `platform_fee` · `service_9_5` · `supply` (later also `credit_note`, `subscription`, and `platform_service`, TF-13: {Brand}'s own service to a customer, issued with the F-earn entry, migration 0035) |
| `issuer_gstin`, `issuer_name` | {Brand}'s GSTIN (name null) for its own kinds; the supplier's GSTIN and legal name for `supply` |
| `issuer_ref` | The supplier's party (a seller's or vendor's organisation) on `supply` invoices and their credit notes; null where {Brand} issues. A GSTIN is not unique to a party (two parties may hold one; one given up may be another's later), so a party's own documents are found by this, never by GSTIN. Since Payments' `0017_invoices_issuer_ref` (R1-30), which backfilled it from releases, scheduled releases, a GSTIN only one party holds, and credit notes' invoices, lifting the immutability guard for that backfill only |
| `recipient_kind`, `recipient_ref`, `recipient_gstin` | `customer` (usr) · `vendor` / `seller` (org), with the GSTIN when registered |
| `place_of_supply` | State code; intra-state when it equals {Brand}'s state |
| `sac_code`, `description` | |
| `taxable_paise`, `cgst_paise`, `sgst_paise`, `igst_paise`, `total_paise` | |
| `hold_id`, `entry_id`, `issued_at` | Unique (`hold_id`, `kind`) (I3) |

**Goods invoices and credit notes** (R1-11, materials-orders.md Q4, C7): a seller's goods invoice is issued at dispatch through `POST /v1/holds/:holdId/supply-invoice` (`payments:invoice:issue`), once per hold, with lines in **`invoice_lines`** (description, HSN, quantity and unit code, taxable value, rate, tax split) and `entry_id` null; `POST /v1/invoices/:id/credit-notes` issues the seller's credit note (`CN` series per supplier GSTIN, `original_invoice_id`, per line never beyond the invoice, in all never beyond what the hold refunded). A release of a hold with a goods invoice must supply exactly the invoice less its credit notes.

**`invoice_documents`**: `invoice_id` → `media_id`. The PDF arrives later, so it lives in its own table and `invoices` stays immutable.

**`payment_links`**: `id` `pl_…`; `payee_ref` (activated sub-merchant); `amount_paise`; `purpose_ref`; `description`; `status` (`created` → `paid` / `expired` / `cancelled`); `provider_link_ref`; `short_url`; `expires_at`; `hold_id` once paid; `created_by`; timestamps.

## 4. Flows

**Release** (in `postRelease`'s transaction, after the journal entry): build the invoices the breakdown implies, take numbers, and insert them. A replayed release finds them already there (I3).

**PDFs** (Payments job): for invoices without a document, render HTML from `@brand/config`'s legal details and the invoice lines. Send it to core-api `POST /internal/documents` (`media:render`, owner = the recipient) and store the media id. If core-api is down, the next run retries; the invoice itself is already issued.

**Payment links** (§5.2): `POST /v1/payment-links` (vendor, staff or service; `payments:link:create`) refuses unless the payee's sub-merchant is `activated`. The provider creates a link whose payee is the vendor's linked account. When the link is paid, the capture creates a hold for the payee (purpose `payment_link`). From there it is released like any other hold, with TDS, TCS and commission as on-platform, so there is no lighter tax path. Since R1-24, `GET /v1/payment-links?payeeRef=` lists a payee's links, `GET /v1/invoices?payeeRef=` its commission and supply invoices, and `GET /v1/parties/:partyRef/statement?month=` (`payments:payee:read`) its month of releases and payouts, for Pro's money pages (pro-app.md §4).

**A party's GST month** (R1-30, seller-hub.md §9 Q9): `GET /v1/parties/:partyRef/gst-report?month=YYYY-MM` (`payments:payee:read`; core-api serves it to the organisation as `GET /v1/orgs/:orgId/network/gst-report`, `org:money:read`) returns the GSTINs the party has held, the goods invoices and credit notes issued in its name in the IST month (by `issuer_ref`; service invoices issued at a release are left out) with their lines, B2B or B2C by the buyer's GSTIN, an HSN summary net of credit notes (its GSTR-1 inputs), the TCS collected from its releases in the month on GSTR-8's basis (so it equals its row there), the commission invoices issued to it (its input credit), and totals. Supplies count by invoice date and TCS by release date, so one order's two can fall in different months; the tax adviser confirms the basis (owner item).

**Reports** (`payments:tax:read`), in IST months and quarters:
- `GET /v1/tax/gstr8?month=YYYY-MM`: one row per supplier GSTIN with net taxable value and TCS CGST/SGST/IGST from the month's releases, plus the TCS postings total and `reconciled` (I5).
- `GET /v1/tax/tds-194o?quarter=YYYY-Qn`: one row per payee with gross (taxable), TDS deducted, and whether the ₹5 lakh exemption applied. PAN comes from Vendor Network (R1-04); rows carry `partyRef` until then.

**Export** (`ledger:export`): `GET /v1/ledger/export?from=&to=` returns CSV, one line per posting: entry id, date (IST), account code, debit and credit in rupees with two decimals, party, source, memo. It imports into Tally or Zoho through their CSV mappers.

## 5. Permissions

New permissions:
- `payments:invoice:read` (finance, support);
- `payments:link:create` (vendors through Pro later; staff finance; services);
- `ledger:export` (finance).

The Payments service client gains `media:render`.

## 6. Failure modes

| Case | Behaviour |
|---|---|
| Two releases take a number at once | The series row's upsert serialises them; numbers stay consecutive |
| A release rolls back after taking a number | The number is taken inside the same transaction and rolls back with it, so there is no gap |
| core-api unavailable for PDFs | Invoices are issued; PDFs follow on a later job run |
| Registered payee without a taxable value | Release refused (`TAXABLE_VALUE_MISSING`); Pricing always sends it |
| Link for a non-activated payee | `SUBMERCHANT_NOT_ACTIVE` (409) |

## 7. Tests

- Numbering under concurrent releases (no duplicates or gaps).
- The invoice set for registered and unregistered releases, with and without fees, intra- and inter-state.
- Replay is idempotent.
- GSTR-8 reconciliation over a generated month of releases, with the trial balance at zero (the plan's Verify).
- The TDS report with the exemption.
- The CSV export balances: debits equal credits.
- A seller's GST month (`goods-invoices.test.ts`): its invoice and credit note netted in the HSN summary, TCS equal to its GSTR-8 row, its commission invoice; another party, and another party sharing its GSTIN, see none of it; a vendor's service invoice at release stays out; a bad month is refused.
- A link refused for a non-activated payee, and a paid link becomes a releasable hold.
- PDFs requested through a faked core-api.

## 8. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | SAC for commission and platform fees | `998599` (other support services) until the CA confirms |
| Q2 | Invoice PDF layout | A plain GST-compliant layout (Rule 46 fields); the design team styles it later |
