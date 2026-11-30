# Seller POS — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-23: built (R2-50) against the defaults in §9 |
| **Plan task** | R2-50 |
| **Inputs** | R2 plan §6 row R2-50, U1 (`pos` lives in core-api), U8 (offline, number blocks per device), D26 (no money through {Brand}), §5.3 (state machines and audit), §8.3 (airplane-mode test); `offers.md` (offers, stock, movements, O2, O3, O7); `invoices-and-tax.md` I1 (Rule 46 numbering); `seller-hub.md` (the seller's GST month, owners only); `crew-attendance.md` §6 and `pro-app.md` §3.3 (the IndexedDB outbox this copies); CGST Rule 46 (tax invoice), Rule 53 (credit note), s.10(1)(d) IGST Act (over-the-counter supply), GSTR-1 tables 4 (B2B), 7 (B2CS), 9B (credit notes), 12 (HSN) and 13 (documents issued) |
| **Deployable** | `services/core-api` module `pos` (migration `0112_pos`) and Commerce's stock (counter sales and returns as movements); `packages/authz` and Identity's roles (`org:pos:sell`, `org:pos:manage`); `apps/seller` (the tablet POS at `/pos`, installable and offline; `/pos/setup`, `/pos/day-end`, `/pos/bills`, the GST page's counter section) |

---

## Built

As drafted. The tablet is `/pos` (route group `(pos)`, its own full-screen layout); set-up, day-end, bills and the credit book are Seller Hub pages under `/pos/…`, and the counter's GST rows a section of `/gst` with a CSV per GSTR-1 table (`/gst/counter.csv`). The service worker (`public/sw.js`) keeps `/pos` and the hashed build files only; the tablet reads and writes everything else through `/api/pos/state`, `/api/pos/blocks` and `/api/pos/sync`, which act as the signed-in seller. The UPI QR is drawn on the tablet (`qrcode`), so it works offline. The migration is `0112_pos` (renumbered at integration if needed); Commerce's movements gain `ref` and the sources `pos` and `pos_return`.

## 1. Purpose and boundary

A seller on {Brand} also sells over its own counter. The POS lets it **bill walk-in customers on a tablet**, with or without a signal, from **the same stock the marketplace sells**: look up an item by name, SKU or barcode (GTIN), bill it at **the seller's own price** with GST, in **the seller's own invoice series**, take **cash, its own UPI QR, its own card terminal or credit on its own book**, add a **customer GSTIN** for a business bill, take **returns at the counter** against a credit note, see a **day-end summary**, and file the month's **GST rows**.

D26: **no money passes through {Brand}.** The tenders are recorded, never collected: the UPI QR names the seller's own UPI id, the card is the seller's own terminal, and credit is the seller's own receivable. The bills are the seller's supplies, not the marketplace's; {Brand} supplies the software free and takes no commission, TCS or fee on them.

It does **not**: collect or move money (Payments is never called); issue marketplace invoices (Payments does, `invoices-and-tax.md`); price a cart or apply promotions (the counter price is the seller's); decide stock for the marketplace beyond moving Commerce's counts (Commerce owns offers and stock, `offers.md`); file returns (the seller's accountant files them; this gives the rows); print to a thermal printer (the browser prints the bill page).

| # | Invariant |
|---|---|
| P1 | Every bill number is the seller's: `<prefix>/<yyyy>/<nnnnnn>` (at most 16 characters, Rule 46), unique per seller, inside a **number block** drawn by the device that billed it, in the block's financial year. A number is used once: the same number again is the same bill (replayed) or refused |
| P2 | **Gap-free series** (U8): numbers are handed out in blocks from one counter per seller, series and year, taken under the counter's row lock; a block's numbers are used in order by its device; numbers a block will never use (its device retired or the block closed) are recorded as **voided** and reported as cancelled in Table 13, so every number of a series is a bill, voided, or still in an open block |
| P3 | **Idempotent sync**: a bill is recorded once per seller and number; a replay (same device, number and client id) changes nothing and answers the first record; stock moves only in the transaction that recorded the bill |
| P4 | **Stock falls once per bill line**, on the offer of the bill's location, in the bill's transaction, with a movement `sold` from source `pos` naming the bill line. On hand never goes below what checkouts hold (O2): a counter sale the shelf did not have per the books takes on hand down to the held units and marks the line **short** for a recount |
| P5 | A counter sale that leaves an offer without available stock takes it out of the buy box at once (O4 `out_of_stock`) and tells Search (the offer-change event): the marketplace stops selling what the counter sold out |
| P6 | **GST**: a counter sale's place of supply is the shop (s.10(1)(d) IGST Act), so every bill and credit note is intra-state: CGST and SGST halves of the line's GST, by Pricing's goods-line formula (half-up per line, an odd paisa to CGST). The server recomputes every line and total and refuses a bill whose printed totals differ |
| P7 | The tenders add up to the bill's total; credit needs the customer's name and phone; no tender is ever sent to Payments (D26) |
| P8 | A return credits at most what was sold less what was returned, line by line, in a credit note numbered from the seller's credit-note series in the same transaction (Rule 53); returned goods go back on hand only when the seller says they are resaleable |
| P9 | A seller sees and changes only its own POS: settings, devices, blocks, bills, returns and reports (org-scoped routes; a bill of another seller is 404) |
| P10 | Bills and credit notes are kept as issued: only their return status and the credit book's settlement change, by their state machines, audited; a database trigger refuses any other change and every delete |

## 2. Data model (`core_api` schema)

Personal data: a bill's **customer name and phone** (needed for credit on the seller's book and optional otherwise) and a business customer's **legal name and GSTIN** (a business identifier). The seller is the controller; {Brand} processes them for it. They are never written to audit rows or logs and are kept as long as the seller's GST records (Q8).

**`pos_settings`** (one row per seller, made on first save): `seller_org_id` (primary key), `prefix` (1–3 letters or digits, starting with a letter; default `POS`), `upi_id` (the seller's own VPA, or null: no UPI tender), `upi_name` (the payee name the QR shows), `block_size` (10–500, default 50), `updated_by`, timestamps.

**`pos_devices`** (`pdv_…`): `seller_org_id`, `location_id` (Commerce's location: the shop the device bills from; fixed), `name` (≤ 60), `status` (`active` · `retired`), `registered_by`, `retired_by`, `retired_at`, `last_synced_at`, timestamps. Index (`seller_org_id`, `status`).

**`pos_series`**: (`seller_org_id`, `financial_year`, `prefix`, `kind`) primary key → `next_number`. `kind` is `bill` or `credit_note`. Rows are made on first use; numbers are taken with `INSERT … ON CONFLICT DO UPDATE … RETURNING` (as Payments' `invoice_series`).

**`pos_number_blocks`** (`pnb_…`): `seller_org_id`, `device_id`, `financial_year` (`2026-27`), `prefix`, `first_number`, `last_number`, `status` (`open` · `closed`), `voided_from` (the first number it will never use, when closed early; null when closed full or open), `closed_reason` (`used` · `retired` · `closed`), `created_by`, `created_at`, `closed_at`. Unique (`seller_org_id`, `financial_year`, `prefix`, `first_number`). Index (`device_id`, `status`).

**`pos_bills`** (`pbl_…`): `seller_org_id`, `location_id`, `device_id`, `block_id`, `number` (unique per seller), `financial_year`, `seq` (the number's digits), `client_id` (the device's id for the bill, a UUID; unique per device), `billed_at` (the device's clock when it was billed), `billed_by` (the member signed in when the bill synced: the tablet is the shop's, and any member of the business may sync its outbox), `customer_name`, `customer_phone`, `customer_gstin`, `customer_legal_name` (PII as above), `place_of_supply` (the location's GST state code), `lines` (jsonb: line number, offer, variant, SKU, description, HSN, unit, quantity, unit price, MRP when declared, GST rate, taxable, CGST, SGST, total, `short` units), `taxable_paise`, `cgst_paise`, `sgst_paise`, `total_paise`, `tenders` (jsonb: method `cash` · `upi` · `card` · `credit`, amount, the cash received or the card's or UPI's reference), `credit_paise` (what went on the book), `credit_outstanding_paise`, `credit_status` (`none` · `open` · `settled`), `credit_settled_at`, `credit_settled_by`, `credit_settled_method`, `credit_settled_reference`, `credit_settled_paise` (what the customer paid off the book; 0 when a return cleared it), `return_status` (`none` · `part` · `full`), `flags` (text array: `stock_short`, `rate_differs`), `synced_by`, `synced_at`, `updated_at`. Indexes (`seller_org_id`, `billed_at`), (`seller_org_id`, `credit_status`), (`block_id`, `seq`).

**`pos_returns`** (`pbr_…`): `seller_org_id`, `bill_id`, `number` (the credit note's, unique per seller), `financial_year`, `seq`, `client_id` (unique per bill: a retried return is the same return), `lines` (jsonb: bill line number, quantity, taxable, CGST, SGST, total, `restock`), `taxable_paise`, `cgst_paise`, `sgst_paise`, `total_paise`, `refund_method` (`cash` · `upi` · `card` · `credit`: off the customer's credit), `reason` (≤ 200), `created_by`, `created_at`. Index (`seller_org_id`, `created_at`).

**Commerce** (`offers.md` §2) gains: movement source `pos` (a counter sale, kind `sold`) and `pos_return` (kind `restocked`), and a nullable **`ref`** on `commerce_stock_movements` naming the bill or return line (`pbl_…:2`, `pbr_…:1`).

## 3. State machines

**Device**: `active` → `retired` (an owner; closes its open blocks, voiding their unused numbers; audited `pos.device.retired`). A retired device draws no blocks and syncs no bills.

**Number block**:

| From → to | Trigger | Side effects |
|---|---|---|
| — → `open` | The device asks for numbers (online), with fewer than 2 open blocks | Takes `block_size` numbers from the series under its row lock; audit `pos.block.drawn` |
| `open` → `closed` (`used`) | The sync that records its last number | — |
| `open` → `closed` (`retired`, `closed`) | The device is retired, or an owner closes the block (a lost tablet, a new financial year) | `voided_from` = one past the highest number synced (its first number when none); audit `pos.block.closed` with the voided range |

**Bill** (recorded at sync, `pos.bill.issued`): return status `none` → `part` → `full` (`none` → `full` in one return), by returns (`pos.bill.returned`). Credit status `open` → `settled` (`pos.bill.credit_settled`, the method the customer paid by), or by a return refunded off the credit down to nothing. A bill without credit is `none` for ever.

Any other move is `INVALID_TRANSITION` (409).

## 4. API

New permissions: **`org:pos:sell`** (owners and members: the counter) and **`org:pos:manage`** (owners: settings, devices, closing blocks, the GST rows). Every route is org-scoped.

| Route | Auth | Purpose |
|---|---|---|
| `GET /v1/orgs/:orgId/pos` | `org:pos:sell` | Settings (defaults until saved), the seller's bill heading (legal name, GSTIN, registered address), its devices with their open blocks |
| `PUT /v1/orgs/:orgId/pos/settings` | `org:pos:manage` | `prefix`, `upiId`, `upiName`, `blockSize`; a new prefix applies to blocks drawn after it |
| `POST /v1/orgs/:orgId/pos/devices` | `org:pos:manage` | `locationId`, `name`: the seller's open location; the seller must be a registered GST party (409 `SELLER_NOT_REGISTERED`) |
| `POST /v1/orgs/:orgId/pos/devices/:deviceId/retire` | `org:pos:manage` | P2, §3 |
| `GET /v1/orgs/:orgId/pos/devices/:deviceId` | `org:pos:sell` | The device, its open blocks with the numbers synced so far, and the location |
| `POST /v1/orgs/:orgId/pos/devices/:deviceId/blocks` | `org:pos:sell` | Draws a block; 409 `BLOCKS_ENOUGH` with two open |
| `POST /v1/orgs/:orgId/pos/blocks/:blockId/close` | `org:pos:manage` | Closes a block early (§3) |
| `GET /v1/orgs/:orgId/pos/catalogue?locationId=` | `org:pos:sell` | The location's offers (active or withdrawn: the counter may sell what the shop withdrew online), each with SKU, GTIN, title, unit, price, MRP, HSN, today's GST rate, and stock (tracked or not, available), for the device to keep offline |
| `POST /v1/orgs/:orgId/pos/devices/:deviceId/sync` | `org:pos:sell` | 1–50 bills; each recorded in its own transaction; answers per bill `recorded`, `replayed` or `refused` with its code, and the device's open blocks |
| `GET /v1/orgs/:orgId/pos/bills?date=&locationId=&q=` | `org:pos:sell` | A day's bills (IST), or a bill by number |
| `GET /v1/orgs/:orgId/pos/bills/:billId` | `org:pos:sell` | A bill with its returns |
| `POST /v1/orgs/:orgId/pos/bills/:billId/returns` | `org:pos:sell` | `clientId`, `lines` (`lineNo`, `quantity`, `restock`), `refundMethod`, `reason`: P8. Online only: a return needs the synced bill |
| `POST /v1/orgs/:orgId/pos/bills/:billId/credit/settle` | `org:pos:sell` | `method` (`cash` · `upi` · `card`), `reference` |
| `GET /v1/orgs/:orgId/pos/credit` | `org:pos:sell` | The credit book: open credit bills, oldest first, with the customer |
| `GET /v1/orgs/:orgId/pos/day-end?date=&locationId=` | `org:pos:sell` | §4.2 |
| `GET /v1/orgs/:orgId/pos/gst-report?month=` | `org:pos:manage` | §4.3 |

**Sync refusals** (per bill; the device keeps the bill and shows it): `NUMBER_NOT_ISSUED` (not in a block of this device), `NUMBER_VOIDED` (in a closed block's voided range), `NUMBER_TAKEN` (the number is another bill's), `CLIENT_ID_TAKEN`, `FINANCIAL_YEAR_MISMATCH` (billed outside the block's year), `BILLED_AT_INVALID` (the tablet's clock off by more than a day: later than now, or earlier than its block; a smaller drift is taken as printed, so it never leaves a gap), `BILL_TOTALS_MISMATCH` (P6), `TENDERS_INVALID` (P7), `CUSTOMER_INVALID` (a GSTIN without a legal name, a malformed GSTIN or phone, credit without a name and phone), `OFFER_NOT_AT_LOCATION`, `PRICE_ABOVE_MRP` (the price with GST above the MRP the device had: Legal Metrology), `DEVICE_RETIRED`.

### 4.1 The tablet (`apps/seller`, `/pos`)

An installable page of its own (no Seller Hub frame, large touch targets, landscape first). On first use an owner registers the tablet for a shop (`/pos/setup`); the tablet keeps its device id, the catalogue of its location, the settings and the heading, and its open blocks in **IndexedDB**, and refreshes them whenever it has a signal. The service worker keeps the page and its scripts, so a tablet that loses signal, or is reopened without one, keeps billing.

A bill: scan a barcode (a scanner types the GTIN or SKU and Enter) or search by name; quantities; the price may be changed (the seller's own price; never above the MRP with GST); a customer GSTIN and legal name for a business bill; tenders (cash with the change shown, the UPI QR for the exact amount drawn on the tablet from the seller's UPI id, card with an optional reference, credit with name and phone). **Save** takes the next number of the oldest open block, writes the bill to the outbox and opens the printable bill. The tablet asks for a new block whenever it is online with fewer than 20 numbers left, and refuses to bill with none (it says to connect).

The outbox (as Pro's, `pro-app.md` §3.3) sends bills oldest first in batches; a bill is removed when recorded or replayed, kept as **not accepted** with its code when refused, and kept waiting on no signal. Bills belong to the device and the seller organisation; a different signed-in organisation never sends them, and its bills wait on the tablet for their own business. Unlike Pro's phone outbox, signing out does not delete them: the tablet is the shop's, and a lost bill would be a gap in its series.

### 4.2 Day-end (`/pos/day-end`)

For a date (IST) and optionally a location: the bills (count, first and last numbers), taxable, CGST, SGST and total; the tenders by method; returns by refund method; **cash expected in the drawer** (cash tenders less change already netted, less cash refunds, plus credit settled in cash that day); credit given and settled; units by SKU; flagged lines (short stock, a GST rate that changed while offline); and per device the numbers in open blocks that are below its highest synced number but not synced yet (**unsynced**).

### 4.3 GST rows (`/gst`, counter sales)

For a month (by bill and credit-note date, IST): **B2B** (each bill with a customer GSTIN: GSTIN, legal name, number, date, value, place of supply, rate, taxable, CGST, SGST); **B2CS** (bills without a GSTIN, net of their credit notes in the month, by place of supply and rate); **credit notes** of B2B bills (GSTIN, note, date, original bill, rate, taxable, tax); **HSN summary** (HSN, unit, quantity, taxable, CGST, SGST, net of credit notes); **documents issued** (per block and month: series, from, to, total, cancelled = voided, and missing = not synced yet), the same for credit notes. Each downloads as CSV from the GST page beside the marketplace's sections; owners only, as the page.

## 5. Events

None consumed. Counter sales move Commerce's stock through its in-process functions, which publish what stock changes already publish (the low-stock alert, O7, and the offer change Search listens for).

**R2-69** (`kpis.md` §1.1): `pos.bill.recorded.v1` in the transaction that records a bill, never on a replay (P3): the bill, seller, location, device, `billedAt`, total and number of lines, never the customer's name, phone or GSTIN. It reaches only Analytics (POS adoption).

## 6. Calls to other modules and providers

In process, through `PosPorts` wired in `app.ts`: Commerce (the seller's location; the location's offers with catalogue facts; `stock.counterSale` and `stock.counterReturn` in the POS transaction), Catalogue (SKU, GTIN, title, HSN through Commerce's view), Pricing (the GST rate of an HSN at a moment; the goods-line formula), Network (the seller's legal name, GSTIN, state and registered address). No provider: no money moves (D26).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| No signal for a day of bills | They wait in IndexedDB with their numbers; the next signal sends them oldest first; each records once (P3) |
| The same bill sent twice (a retry after a lost answer, two tabs) | The second finds the number with the same client id and answers `replayed`; the unique index lets only one insert in, and the loser's transaction (with its stock moves) rolls back |
| The tablet's storage is wiped with bills unsent | Those bills are lost to the system (their paper copies remain); the device's next refresh finds open blocks it does not know of, which an owner closes (`/pos/setup`): the unused numbers are voided, and the lost bills' numbers show as missing in the month's documents for the seller's accountant to explain. The tablet bills only from blocks it drew itself (their ids come back with the draw) and never from another open block of the device, which it names for the owner to close |
| A second browser opens the same device's link | It holds none of the device's open blocks, so it bills from none of them: it draws its own (the device's limit of two open blocks permitting) and names the others for the owner to close. Switching a tablet to another device's link drops the blocks it held |
| The member loses the counter, the device is gone, or another business signs in (403, 404, `ORG_CHANGED`) | The tablet stops making bills until a sync succeeds; bills already made stay queued for their business |
| A return paid back in money on a bill partly on credit | Refused beyond what was paid (the bill less what is still owed and what earlier returns gave back); the rest comes off the credit book |
| Two tablets draw blocks at once | The series row's lock serialises them; each gets its own range |
| A block's year ends while offline | The tablet bills only into a block of the bill's financial year; with none it says to connect; the old block is closed by its owner (`closed`) or left open and reported |
| The counter sells units the books say were held for checkouts | The line is recorded short (P4) and on hand stops at the held units; the seller recounts and syncs its stock as usual |
| A price changed online while the tablet was offline | The bill keeps the price it was billed at (the seller's own price); the next refresh brings the new one |
| A GST rate changed while offline | The bill keeps the printed rate (the tax invoice as issued) and is flagged `rate_differs` for the accountant |
| A return of more than was sold, or a return on another seller's bill | 422 `RETURN_INVALID`; 404 |

## 8. Tests

- Pure (`pos-rules.test.ts`): numbers (format, parse, 16 characters, prefixes, financial years in IST), block arithmetic, bill math against Pricing's formula (property: lines sum to totals, CGST + SGST = GST, an odd paisa to CGST), tenders (P7), customer checks, returns (never beyond what is left; the last return takes the remainder exactly), the day-end and GST aggregations, Table 13 rows with voided and missing numbers.
- Integration (`pos.test.ts`, Postgres container): settings, devices and blocks with audit rows, two blocks at once never overlapping; **the plan's verify**: 20 bills made offline against two blocks, synced in a shuffled order and then all again, give 20 bills numbered 1–20 with no duplicate or gap, stock down once per bill line (the movement log sums to on hand), a replay changing nothing; a counter sale of the last units takes the variant out of the buy box; refusals (another device's number, a voided number, totals, tenders, MRP); a short line; returns with credit notes and restock; the credit book; day-end and GST report figures; another seller's bills are 404 and its routes 403.
- Seller Hub unit tests (`pos-*.test.ts`): the bill math matches core-api's vectors, the number allocator, the outbox (offline, refused, replayed, owner checks), the UPI link.
- Playwright (`apps/seller/e2e/pos.spec.ts`): register a tablet, go offline, make 20 bills, come back online, see all 20 synced in the day-end with numbers 1–20 and the stock down by what was sold; a sold-out variant shows no buy box on the storefront's API.
- Coverage: core-api's 80% gate; `pos/rules.ts` ≥ 90% branches.

## 9. Open questions

Defaults built while the owner was away; each can change before launch.

| # | Question | Default built |
|---|---|---|
| Q1 | Who registers a tablet, who bills | **Owners** register and retire tablets and set the series (`org:pos:manage`); **owners and members** bill, take returns and settle credit (`org:pos:sell`) |
| Q2 | The series | One series per seller, prefix and financial year, `<prefix>/<yyyy>/<nnnnnn>` (e.g. `POS/2627/000001`); credit notes `<prefix>R/<yyyy>/<nnnnnn>`. The prefix is the seller's (1–3 characters), so the bills are visibly its own series, apart from the marketplace's |
| Q3 | Block size | **50** per block by default (10–500, the seller's setting), two open blocks per device, a new one asked for under 20 left: a shop with no signal for a day bills up to 100 |
| Q4 | Selling more than the books show | **Recorded, never refused** (the goods left the counter): on hand stops at what checkouts hold and the line is flagged short (P4). Refusing would leave a printed bill out of the books |
| Q5 | Place of supply | **Always the shop** (s.10(1)(d) IGST Act: goods handed over at the counter), so CGST + SGST even for a customer GSTIN from another state. Delivery from the counter to another state is not a counter sale and is out of scope |
| Q6 | Prices and rounding | The offer's price excluding GST is the default; the seller may change it per line, never above the MRP with GST; GST per line half-up, no round-off of the bill to the rupee (the cash tender can be the exact paise or the customer rounds) |
| Q7 | Returns offline | **Online only**: a credit note needs the synced bill and a number from the credit-note series taken in the same transaction (gap-free without a second block scheme) |
| Q8 | Customers' personal data | Kept with the bill for the GST record-keeping period (s.36 CGST Act: 72 months from the annual return's due date); shown only to the seller's members; never in audit rows or logs. The seller's own customers' data-rights requests go to the seller |
| Q9 | Customer GSTIN | Checked by its pattern offline; not looked up (R2-09's GSTIN lookup needs a signal and is the seller's choice later) |
| Q10 | e-invoicing (IRN) | **Not built**: a seller above the e-invoice threshold must report B2B bills to the IRP; that needs its own GSP credentials and is left for the owner to decide (post-v1) |
