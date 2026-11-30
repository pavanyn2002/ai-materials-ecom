# Buyer procurement screens — design

| | |
|---|---|
| **Status** | Built 2026-11-25 against the defaults in §9 |
| **Plan task** | FS-02 (`PRODUCT_PLAN.md` §4, "Missing screens"); closes the web screen gaps of TD-15, TD-10, TD-27, TD-05 and TD-01/TD-04 in `screens-gap-audit.md` |
| **Inputs** | `invoice-matching.md` (M6, M9, §8 Left); `goods-receiving.md` (R4, R9, §8 item 7); `rate-agreements.md` (A3); `purchasing.md` (P2, P6, P11); `identity.md` §5 (addresses) |
| **Deployable** | `apps/web` only; no service change and no migration |

---

## 1. Purpose and boundary

The back ends of these five tasks were built and tested, and parts of them could be reached only
through the API. This task gives each uncalled route a screen in the customer site, for a
business's members by role:

1. **Supplier documents (TD-15).** On an order's *Invoices and matching* page, a receiver or owner
   records the supplier's invoice or credit note they were handed: upload the PDF or photo, have
   it read by AI if they want, check and correct every figure, save it as a draft or confirm it at
   once; a draft is confirmed later, and a recorded document is withdrawn with a reason.
2. **Quotations (TD-15).** A new *Quotations* page keeps a dealer's private quotations the
   business was handed: the same upload, reading and form, free lines instead of the purchase
   order's, a validity day; confirm and withdraw.
3. **Receipt corrections (TD-10).** On a receipt (a person's own order and a business's receiving
   page alike), the receiver corrects what was counted, with a reason; the receipt's history stays.
4. **Withdrawing a specification request (TD-10).** A purchaser withdraws a pending sample or
   specification approval request on the business's approvals page.
5. **A new agreement version (TD-27).** On an agreement, whoever places orders proposes its next
   version, starting from the latest version's terms.
6. **Ask for approval of an RFQ's chosen bids (TD-05).** On a business's RFQ, a purchaser sends the
   chosen bids for approval instead of ordering them, and lands on the approval.
7. **A business's addresses (TD-01/TD-04).** A new *Addresses* page lists the business's own
   addresses (those its sites use), and the owner adds, edits or archives one.

It does **not** change any route, rule, permission or setting; it adds no list of supplier
documents across orders (each order shows its own); and it does not fill a rate agreement or an
RFQ bid from a confirmed quotation (`invoice-matching.md` §8, still left).

| # | Invariant |
|---|---|
| S1 | Each screen offers only what the member's role allows; core-api or Identity checks the same permission again (`org:purchases:receive`, `org:purchases:prepare`, `org:purchases:place`, `org:addresses:manage`) |
| S2 | Money is typed in rupees and sent as integer paise; a GST rate in per cent is sent as basis points. The page never adds the total up for the buyer: core-api refuses one that does not add up (`DOCUMENT_TOTAL`) |
| S3 | An AI reading only drafts the form, each value with the page and the words it was read from; nothing is saved until the person saves, and typing works whatever the reading answers |
| S4 | Every write that core-api makes idempotent carries a key made when the form was shown (a receipt correction, a recorded document), so a double submit does it once |
| S5 | Confirming, correcting, withdrawing and amending each send the version the page read, so a change since is refused (`DOCUMENT_CHANGED`, `RECEIPT_SUPERSEDED`, `AGREEMENT_CHANGED`) and shown in words |
| S6 | A business's page acts for the business in its link (`for`), made the session's active organisation first, as the other purchases pages do |

## 2. Data

None. No table, column or migration (core-api 0226 stayed unused). The pages read core-api's
and Identity's existing answers.

## 3. Routes used, with permissions

| Route | Permission (checked by the service) | Screen |
|---|---|---|
| `POST /v1/media/uploads` (`supplier_invoice`, `orgId`), `POST /v1/media/{id}/complete` | a member with `org:purchases:receive` or `org:purchases:prepare` of the active org | web's `POST /api/uploads/supplier-document?for=<org>` |
| `POST /v1/orgs/{orgId}/matching/{orderId}/documents/extract`, `…/documents`, `…/documents/{documentId}/confirm`, `…/withdraw` | `org:purchases:receive` | `/account/purchases/matching/{orderId}?for=` |
| `GET, POST /v1/orgs/{orgId}/quotations`, `…/quotations/extract`, `…/{documentId}/confirm`, `…/withdraw` | read: `org:purchases:read`; writes: `org:purchases:prepare` | `/account/purchases/quotations?for=` (new) |
| `POST /v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/corrections` | the checkout's customer | `/account/orders/{checkoutId}` |
| `POST /v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/corrections` | `org:purchases:receive` | `/account/purchases/receiving/{orderId}?for=` |
| `POST /v1/orgs/{orgId}/spec-approvals/{approvalId}/withdraw` | `org:purchases:prepare` | `/account/purchases/specs?for=` |
| `POST /v1/orgs/{orgId}/rate-agreements/{agreementId}/versions` | `org:purchases:place` | `/account/purchases/agreements/{id}?for=` |
| `POST /v1/rfqs/{id}/approval` | a member who prepares the RFQ's business | `/account/rfqs/{id}` |
| `GET, POST /v1/orgs/{orgId}/addresses`, `PATCH, DELETE …/{addressId}` | read: `org:addresses:read`; writes: `org:addresses:manage` | `/account/purchases/addresses?for=` (new) |

## 4. Events

None new. The services already audit each write (`commerce.supplier_document.*`,
`commerce.goods_receipt.corrected`, `commerce.spec_approval.withdrawn`, the agreement's version
events, `commerce.purchase_approval.requested`, Identity's address audit).

## 5. Screens

**Invoices and matching (an order).** Under the documents, each document the business recorded
shows *Confirm* while a draft (with a tick that every figure was checked) and *Withdraw* with a
reason while not withdrawn; the supplier's own documents are read only. For a receiver or owner,
*Record the supplier's invoice or credit note*: the kind (a credit note names one of the order's
confirmed invoices), the file (PDF or photo, up to 10 MB), an optional *Read it for me*, then the
number, date, supplier's GSTIN, each purchase order line's quantity billed, value before GST, GST
rate and GST, the freight, its GST, the round-off and the total. Each drafted value says where it
was read; *I checked every figure* confirms on save, else it is kept as a draft.

**Quotations.** Linked from the purchases page. The business's quotations newest first: the
supplier, number, date, valid until, total, state, the file, who recorded it and whether AI read
it; *Confirm* and *Withdraw* as above for a purchaser or owner, and the capture form with up to
ten free lines (description, quantity, unit, value before GST, GST rate, GST) and *valid until*.

**Receipts.** Each current receipt gains *Correct this receipt* (closed by default): the time the
goods arrived and each line's counted, damaged, rejected and held figures and batch as recorded,
and a required reason. Held goods already decided cannot be taken back; core-api's refusal says so.

**Specification approvals.** A pending request gains *Withdraw the request* for a purchaser or owner.

**An agreement.** *Propose a new version* (closed by default), for one who places orders while the
agreement is not ended: the latest version's days, offer lines, value agreed, least order and
payment terms filled in. Its sites and any category lines carry over unchanged. Saving withdraws a
version still waiting for the supplier, as core-api does.

**An RFQ.** For a business's RFQ that takes bids, beside *Order*: an optional note and *Ask for
approval of these bids*, which opens the new approval on the business's approvals page.

**Addresses.** Linked from the purchases page: each address with its label, street, city, PIN and
contact; for the owner, *Edit* (the address fields filled in) and *Archive*, and *Add an address*.
Identity keeps an address an open order or project uses (`ADDRESS_IN_USE`).

## 6. Settings

None new. The pages follow core-api's: `commerce.matching.confirm_by_other` (off: the recorder may
confirm), `commerce.matching.writes_per_hour`, `commerce.receiving.versions_limit`,
`commerce.rate_agreements.versions_per_agreement`.

## 7. Tests

- App tests (`apps/web/test`): the document form reader for an order and for a quotation (rupees
  to paise, per cent to basis points, lines skipped or refused, a credit note's invoice, the
  file), the reading's evidence words, the refusals' words; every server action calling the right
  route with the right body and coming back with a code (documents, quotations, corrections, the
  spec withdrawal, the agreement's version with its sites and category lines carried over, the RFQ
  approval, addresses); the terms defaults from a version; the correction form's defaults.
- Playwright (`apps/web/e2e/procurement-screens.spec.ts`): a business's owner adds, edits and
  archives an address; records a quotation from an uploaded PDF, confirms it and withdraws
  another; withdraws a specification request; proposes an agreement's new version; and asks for
  approval of an RFQ's chosen bids. Axe on each page. The order flows (an invoice against a
  purchase order, a receipt correction) need a delivered business order and are covered by the
  app tests above and by core-api's own route tests.

## 8. Failure modes

| Case | Behaviour |
|---|---|
| The upload is refused (type, size, not a member) | The form says why; nothing else is sent |
| The reading is switched off, out of quota or fails | The form says so and stays open to type |
| A photo is still being made EXIF-free | "Still being prepared": read it again in a moment, or type it in |
| The figures do not add up | `DOCUMENT_TOTAL` in words; the person corrects the figures |
| The same number is already recorded on the order | `DOCUMENT_EXISTS` in words |
| The recorder confirms, where the business asks for a second person | `SELF_CONFIRM` in words |
| Someone changed the document, receipt or agreement since | `DOCUMENT_CHANGED`, `RECEIPT_SUPERSEDED`, `AGREEMENT_CHANGED` in words; the page shows it as it is |
| A receipt corrected as often as allowed | `RECEIPT_VERSIONS` in words |
| Held goods already decided | `HELD_DECIDED` in words |
| An agreement with as many versions as allowed | `AGREEMENT_VERSIONS_FULL` in words: make a new agreement |
| The business needs no approval for that amount | `PURCHASE_APPROVAL_NOT_NEEDED` in words: order it |
| An address an open order or project uses | `ADDRESS_IN_USE` in words |

## 9. Decisions taken unattended

| # | Question | Default built | Why |
|---|---|---|---|
| D1 | Where a business's supplier documents are recorded | **On each order's matching page** | The routes are per order and the findings sit there; a list across orders is not asked for |
| D2 | How the file reaches Media | **A new web upload route, `/api/uploads/supplier-document?for=`**, as the other upload routes do | The site's CSP keeps the browser on its origin; the route asks for the business's own `supplier_invoice` upload |
| D3 | Confirm on save | **A tick, unticked by default** | M6 counts only confirmed documents; a person who checked the figures confirms in one step, others keep a draft |
| D4 | Quotation lines | **Ten free rows**, a row left empty skipped | As the agreement form's ten rows; a longer quotation is recorded in two |
| D5 | A receipt correction's figures | **The current receipt's figures filled in**, every line of it | A correction is a whole new version (R4); starting from what was recorded avoids retyping |
| D6 | A new agreement version | **Starts from the latest version** (proposed or in force); its sites, category lines and source bid carry over | The web form has offer lines only; carrying the rest keeps what the page cannot show |
| D7 | Rows of the version form | **At least ten, more when the latest version has more offer lines** | No line of the latest version is dropped by the form |
| D8 | Where *Ask for approval* sits | **Beside *Order* on a business's RFQ**, with an optional note | The same choice of bids; core-api says when no approval is needed |
| D9 | Who manages addresses | **Owners**; others read the list | Identity's `org:addresses:manage` is the owner's |
| D10 | Where the addresses page lives | **`/account/purchases/addresses?for=`**, linked from the purchases page | The business's sites take their address from this list (P6) |
