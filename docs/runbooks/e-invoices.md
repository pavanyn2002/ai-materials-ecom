# E-invoices and IRNs

What to do when a document waits for its IRN or is refused by the IRP, when an IRN must be cancelled, when a debit note does not issue, or when a supplier's invoice cannot be issued or registered. Severity, contacts and escalation are in [README.md](README.md).

**How it works.** Payments issues the platform's own documents and, under each supplier's written authority, the supplier's goods invoices, credit notes and debit notes. A document that needs an IRN is issued `pending`: it is not shown to its recipient nor printed until the IRP registers it through the GSP adapter, then it prints with its IRN and signed QR ([adaptability.md](../design/adaptability.md) §4.4). A refusal is `failed` and goes on Finance's queue (FS-04, [ops-logistics-finance.md](../design/ops-logistics-finance.md)); an outage waits and is tried again. Money is never held back for an IRN: a hold releases against its invoice whatever the IRN's state ([seller-invoicing.md](../design/seller-invoicing.md) §3.3).

- **Debit notes** (FG-05, [gst-documents.md](../design/gst-documents.md) §3): a seller proposes a price increase on a dispatched order, the buyer pays it into the order's hold, then Commerce's sweep issues the note. Debit notes take an IRN as `DBN`.
- **Suppliers' IRNs** (FG-06, seller-invoicing.md §3): a supplier's document to a buyer with a GSTIN needs an IRN when the supplier's declared turnover band is at or above `tax.einvoice.supplier_threshold_paise` (₹5 crore, CA to confirm). It is registered under the supplier's GSTIN, naming the platform as the e-commerce operator.

**Production today.** Payments refuses the mock e-invoice provider (`EINVOICE_PROVIDER`) in production, and the real GSP is TF-21, next version. Until a GSP is contracted (**Owner**), this runbook applies to staging; in production nothing can be registered.

## Who acts

| Who | Does | Where |
|---|---|---|
| Finance (`payments:tax:read`; retry and cancel with `finance:einvoice:manage`) | Works the queue: sends a refused document again, cancels an IRN within 24 hours | Ops `/finance/einvoices`, `/finance/einvoices/<id>` |
| The seller (Seller Hub owners) | Accepts the invoicing authority, declares its turnover band, proposes or withdraws a price increase | Seller Hub `/invoicing`, the order page |
| The buyer | Pays or declines a price increase | Web order page |
| Ops with `commerce:read` | Read an order's debit notes | Ops `/marketplace/orders/<id>`, "Price increases" |
| On-call engineer | The GSP down, the e-invoice job failing, Commerce's sweep failing | `errors payments`, `errors core-api` |
| The CA | What a refusal means for the return; a supplier's band; anything about a document's content | — |

## A document is refused (`failed`)

**Symptoms.**
- Ops `/finance/einvoices` lists it first, with the IRP's last reason.
- The payments log line `e-invoice refused; on Finance’s queue`, with the invoice id and the code.
- A buyer says an invoice is missing from their documents (a `pending` or `failed` one is not shown).
- The GSTR-1 export counts it in `awaitingIrn` and leaves it out of the tables (G3).

**Checks.** The IRP's reason on the document's page. Common ones:
- the recipient's GSTIN or state wrong on the order;
- `EINVOICE_SUPPLIER_DETAILS_MISSING` or `EINVOICE_ADDRESS_INCOMPLETE`: a supplier's legal name, address or PIN code missing; Payments refuses rather than guess;
- a document past the supplier's own reporting window (the IRP's refusal; the platform does not check a supplier's window, S-9);
- a duplicate: the IRP already holds that number.

**Steps.**
1. Fix the cause where it lives: the buyer's GSTIN with the buyer, the supplier's details with the supplier (Seller Hub, its business details). Nothing is edited on the document itself.
2. **Send to the IRP again** on the document's page (`finance:einvoice:manage`). Each try is audited (`einvoice.retried`).
3. A refusal the data cannot fix (past the window, a closed GSTIN): ask the CA. The money has moved regardless; the CA says what document the recipient gets instead.
4. Before filing GSTR-1, the queue is empty or every remaining document has the CA's note.

**Rollback.** None: a retry changes nothing until the IRP accepts.

## Documents pile up waiting (`pending`)

**Symptoms.** The queue's waiting list grows; the payments log line `e-invoice waits; retried later` with the attempts; `e-invoice attempt failed` errors.

**Checks.** The GSP's status; `EINVOICE_CREDENTIALS_MISSING` or `…_REFUSED` (the GSP's credentials for that GSTIN; for a supplier's documents, each supplier needs its own IRP access, seller-invoicing.md §8).

**Steps.** Wait for the GSP; the job tries each document again on its own. A credentials error is the owner's to fix with the GSP: rotate or add the secret ([rotate-secrets.md](../../infra/docs/rotate-secrets.md)). SEV2 when a day's documents are waiting; buyers do not yet see those invoices.

**Rollback.** None needed.

## An IRN must be cancelled

**Symptoms.** A registered document with a wrong recipient, amount or line.

**Steps.**
- Within 24 hours of the IRP's acknowledgement: **Cancel the IRN** on the document's page, with the IRP's reason and a remark. A dialog says it cannot be undone. The cancelled document still counts in GSTR-1 Table 13, as cancelled.
- After 24 hours the IRP does not cancel: a credit note is the way (the page says so). Raise it through the order's normal refund or credit path, never by hand.

**Rollback.** A cancelled IRN cannot be restored; issue the right document.

## A debit note does not issue

**Symptoms.**
- A delivered order whose release does not happen: Commerce refuses it while an increase is being paid or is paid without its document (`DEBIT_NOTE_PENDING`, D3).
- The order's "Price increases" card in Ops shows one `paid` for more than a day.
- `errors core-api`, line `materials order sweep failed`; Payments refusing the note (`DEBIT_EXCEEDS_HOLD`, or the hold no longer `held`).

**Checks.** The note's state on the order: `proposed`, `paid`, `issued`, `lapsed`. Whether the hold still holds the money (`/finance/holds/<holdId>`).

**Steps.**
- A `paid` note is issued by the next sweep; then the release goes on by itself.
- A note Payments refuses for good stays `paid` and holds the release back. This release has no Ops action for it: it lapses only when the order ends (gst-documents.md §9). FG-12 adds an Ops clear (issue or void, with a reason) in a later batch. Until it is deployed: a SEV3 for the engineer and Finance together; never edit the note's row.
- An order cancelled or refunded with an increase paid: the increase goes back with the hold and the note lapses, audited `commerce.debit_note.lapsed` with `paid: true`.
- A return after an increase refunds the line at the order's price; the increase's share stays with the seller (gst-documents.md §9). Support says so; the CA decides whether a credit note is owed.

**Rollback.** A proposed increase is withdrawn by the seller or declined by the buyer. An issued note is corrected only by a credit note.

## A seller cannot dispatch, or its invoices get no IRN

**Symptoms.**
- Dispatch refused with `INVOICING_AUTHORITY_MISSING` (409): the order stays accepted, nothing is invoiced.
- A supplier above the threshold whose business buyers' invoices print without an IRN.

**Checks.** Ops › Vendors & sellers › Invoicing authority (`/queues/network/invoicing-authority`): the seller's state (`current`, `outdated`, `missing`, `revoked`), its turnover band and whether it e-invoices; the settings `network.invoicing_authority.required` and `…grace_until`.

**Steps.**
- **Authority missing or withdrawn:** the seller's owner accepts it in Seller Hub (`/invoicing`) and dispatches again. A withdrawal stops new invoices even when the authority is not required; that is the seller's written choice.
- **No IRN:** an undeclared band means no IRN (S-8); the Seller Hub banner asks the seller to declare it. A note against an invoice issued before the seller crossed the threshold is not e-invoiced, by design.
- **A band declared too high:** the seller cannot lower it (`EINVOICING_BAND_LOWER`) and Ops have no screen for it (seller-invoicing.md §8). The CA confirms the right band, then an engineer corrects it by hand with a second person reading, and records it in the incident.

**Rollback.** Accepting the authority again after a withdrawal is a new record; the history keeps both.
