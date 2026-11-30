# Ops logistics and finance: the screens for shipments, e-invoices and levies

**Status:** built (FS-04, 2026-11-26); waits for the batch gate. Source: the screens gap audit
([screens-gap-audit.md](screens-gap-audit.md), rows R1-09 / R1-48, R3-15, R3-16 / R3-17 and
R3-18) and the rule of 2026-11-25 that a task with a user-facing part is done only when a person
can complete its main flow in an app. The back ends are built, gated and merged:
[logistics.md](logistics.md) §3, §4 (shipments, holidays, parcel defaults),
[adaptability.md](adaptability.md) §4.2 (levy rates, R3-15), §4.2–§4.3 (the levies' and
withholding heads' return inputs, R3-16 / R3-17) and §4.4.1 (the e-invoice queue, R3-18). This
note covers only their screens. FS-04 also built a page reconciling the Pro app's subscription
charges; Pro belongs to the platform's other product, Projects, so that page is not part of this
product.

## 1. Purpose and boundary

Ops had no page for the carrier's shipments: a shipment showed on its marketplace order, but none
could be found by state, quoted, booked, cancelled or chased, the serviceability of two PIN codes
could not be checked, and the holiday list and parcel defaults that drive every promise could be
changed only through the API. Finance could not see the e-invoice queue, so a document the IRP
refused could not be sent again and a registered IRN could not be cancelled; the pricing page said
"Finance adds rates" for levies with no form; the tax page had no tab for the levies' and
withholding heads' return inputs. FS-04 adds those screens. It changes no rule: every check stays in core-api and Payments.

Out of scope: booking with an invoice from which the carrier generates the e-way bill (Commerce
does that at the seller's acceptance; Ops book with the seller's own number, §9).

## 2. Invariants

| #   | Invariant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | **The service decides.** Each screen offers a step only when its rule (a pure function in `apps/ops/src/lib`) says the service would take it; the service checks the permission, the state, the window and the values again. A refusal comes back as its code and is shown in words; URLs carry codes, never text.                                                                                                                                                                                   |
| F2  | **Permissions as the routes have them.** Shipments, holidays and parcels: `logistics:read` to read, `logistics:manage` to change. E-invoices and the tax inputs: `payments:tax:read`; retry and cancel: `finance:einvoice:manage`. Levy rates: `config:tax:manage` (Finance) on the pricing page (`pricing:read`). Without the permission a step is not offered and its action refuses (`forbidden`, `finance_forbidden`) before calling the service. |
| F3  | **Facts from the record, not the form.** Booking reads the shipment again to decide whether an e-way bill is needed (L3); adding a levy rate reads the levies in force again.                                                                                                                                                                                                                                                                                                                        |
| F4  | **Destructive steps confirm.** Cancelling a shipment, removing a holiday and cancelling an IRN each open a dialog that says what happens and cannot be undone, with a "keep it" way out.                                                                                                                                                                                                                                                                                                             |
| F5  | **Another city's shipment looks absent** (cities.md C7): the queue is filtered by core-api, and one shipment's page is 404 as core-api answers.                                                                                                                                                                                                                                                                                                                                                      |
| F6  | **Money in paise.** Amounts are read as text into paise or basis points, never through floating point.                                                                                                                                                                                                                                                                                                                                                                                               |

## 3. Data

None new. No migration, no new route, no response changed.

## 4. Routes used, with their permissions

| Screen                    | Route                                                                                              | Permission                    |
| ------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------- |
| Shipments                 | `GET /admin/logistics/shipments`, `GET …/:id`, `GET /admin/logistics/serviceability`               | `logistics:read`              |
|                           | `POST /admin/logistics/shipments`, `…/:id/book`, `…/:id/cancel`, `…/:id/poll`                      | `logistics:manage`            |
| Holidays and parcel sizes | `GET /admin/logistics/holidays`, `GET /admin/logistics/parcel-defaults`                            | `logistics:read`              |
|                           | `PUT`/`DELETE /admin/logistics/holidays/:date`, `PUT /admin/logistics/parcel-defaults/:categoryId` | `logistics:manage`            |
| E-invoices                | `GET /v1/einvoices`, `GET /v1/einvoices/:invoiceId`                                                | `payments:tax:read`           |
|                           | `POST /v1/einvoices/:invoiceId/retry`, `…/cancel`                                                  | `finance:einvoice:manage`     |
| Tax returns               | `GET /v1/tax/levies?month=`, `GET /v1/tax/withholdings?fy=&quarter=`                               | `payments:tax:read`           |
| Pricing                   | `POST /admin/pricing/levy-rates`                                                                   | `config:tax:manage`           |

## 5. Events

None new; the services publish theirs (`logistics.shipment.*`, the audit rows of e-invoices and
levy rates) as before.

## 6. Screens

- **`/marketplace/shipments`** (Work › Shipments): the queue by state or order ID, newest first,
  each with its reference, PIN codes, pickup and promised days and freight; a serviceability check
  between two PIN codes; "New shipment" (a dialog: the reference, the seller, both addresses with
  contacts, the items one per line, the consignment's value, optional lead days).
- **`/marketplace/shipments/:id`**: the shipment, its freight as quoted, its proof of delivery,
  both addresses, its parcels and the carrier's tracking; "Book the pickup" (a dialog, asking the
  seller's e-way bill above ₹50,000), "Ask the carrier now", "Cancel" (a dialog with a reason).
- **`/marketplace/logistics`**: holidays by year (add or rename in a dialog, remove after a
  confirmation) and parcel sizes by category (set in a dialog: weight in kg, sides in mm).
- **`/finance/einvoices`** (Finance › E-invoices): refused documents first, then those waiting,
  with attempts, the next attempt and the IRP's last reason; a look-up by invoice ID.
- **`/finance/einvoices/:id`**: the invoice and its state with the IRP; "Send to the IRP again"
  for a refusal; "Cancel the IRN" within 24 hours of the acknowledgement (a dialog: the IRP's
  reason and a remark), else a line saying a credit note is the way.
- **`/finance/tax`**: two more cards, "Levies besides GST" for the GSTR-8 month and "Withholding
  heads" for the TDS quarter, each reconciled with the ledger.
- **`/admin/pricing#levy-rates`**: "Add a levy rate" for Finance (a dialog: the levy, the HSN or
  SAC, a percentage and/or an amount per unit with its UQC, a day from tomorrow, the citation).

## 7. Settings

None new. The e-way bill threshold (₹50,000) is shown as core-api's L3 constant; the 24-hour
cancel window is the IRP's.

## 8. Tests

- `apps/ops/test/shipments.test.tsx`: the create, book, reason, PIN code, holiday and parcel
  forms (each refusal with its code); the steps per state; the year; the pages for staff who read
  and who manage (the dialogs, the e-way bill hint, the cancel confirmation, 404s); the actions as
  the staff member, the refusals before any call, and core-api's refusal shown.
- The e-invoice and levy screens' unit tests and the e2e spec (`finance-irn-levies.test.tsx`,
  `logistics-finance.spec.ts`) also covered the Pro subscription page, so they were left out of
  this product with it. The screens stay; this product has no test of them yet (shipments excepted, above).

## 9. Decisions taken unattended

| Decision                                                                              | Why                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Booking takes the seller's own e-way bill number, not an invoice to generate one from | The invoice form (lines with HSN, UQC, taxable value and rate, CGST/SGST/IGST) is Commerce's at the seller's acceptance; Ops booking by hand above ₹50,000 is the exception, where the seller has its own. core-api refuses a missing one either way. |
| Items are typed one per line ("var_… 4")                                              | The create route is Ops' fallback for Commerce's wiring; a line per item works without script and is easy to paste. A picker can come with the re-skin.                                                                                               |
| Shipments and holidays live under `/marketplace`, with their own navigation entry     | They are marketplace logistics; a separate entry keeps them reachable for `logistics:read` holders without `commerce:read`.                                                                                                                           |
| Parcel weight in kilograms, sides in millimetres                                      | Kilograms is how people weigh parcels; the API's grams are kept exact (three decimals). Millimetres match the API and the variant form.                                                                                                               |
| The e-invoice queue has a look-up by invoice ID                                       | The queue lists only `pending` and `failed`; a registered IRN to cancel is not in it, and its ID comes from the invoice.                                                                                                                              |
| Levy rates are added on the pricing page, by `config:tax:manage` holders only         | The rates are listed there; the route is Finance's. Other versions on that page stay `pricing:manage`'s.                                                                                                                                              |
| A levy rate starts at 00:00 IST of a day from tomorrow                                | core-api refuses the same day (one person adds it); a day, not a time, is what a notification gives.                                                                                                                                                  |
| The levies' input follows the GSTR-8 month and the withholdings' the TDS quarter      | Each is the period its return is filed for, chosen once on the page.                                                                                                                                                                                  |
