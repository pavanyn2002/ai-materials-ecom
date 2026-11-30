# Invoicing for sellers: the written authority and suppliers' IRNs — design (FG-06)

| | |
|---|---|
| **Status** | v1.0, 2026-11-27: built on `feat/FG-06-seller-invoicing` (on FG-05's `feat/FG-05-gst-documents`) against the defaults in §7 and §9 (migration core-api `0234_seller_invoicing`; Payments needs none); light checks only, waits for the lane's batch gate. An engineering reading of the CGST Act and Rules, not legal advice: every value a statute sets is a setting marked "CA to confirm", the authority's text "lawyer to confirm" |
| **Plan task** | FG-06 (`PRODUCT_PLAN.md` Phase FG), after FG-05 |
| **Inputs** | CGST Act s.31, s.34; CGST Rules r.46, r.48(4) and its notifications (13/2020-CT and those lowering the threshold, last 10/2023-CT); `invoices-and-tax.md` §1a (TC-08: the vendor's authority, `assertInvoicingAuthority`); `gst-documents.md` (FG-05: debit notes, `DBN`, §4's "supplier IRN waits for FG-06"); `adaptability.md` §4.4 (e-invoicing, the GSP adapter and its mock); `ops-logistics-finance.md` (FS-04's `/finance/einvoices` queue); `seller-hub.md` §3 (onboarding); `compliance-checklist.md` §14.6 |
| **Deployable** | `services/core-api` (Network: the authority's revocation, grace and history, sellers in it, the supplier's turnover band; Commerce: the check and the flag at a goods invoice; one setting each in Network and Pricing); `services/payments` (a supplier's goods invoice and its notes e-invoiced; the IRP document in the supplier's name); `apps/seller`, `apps/ops` |

---

## 1. Purpose and boundary

The platform issues a seller's goods invoice (at dispatch), credit notes (refunds) and debit notes
(FG-05) in the seller's own name and GSTIN (`invoices-and-tax.md` §1). TC-08 built the written
authority for vendors only; sellers were never asked (`compliance-checklist.md` §14.6, "not asked").
FG-06 closes both gaps a supplier's document has:

1. **The seller's written authority.** Seller Hub records the owner's acceptance of the authority
   in force (version, words, who, when), which the owner may withdraw, with its history kept; a
   goods invoice is not issued in a seller's name without it while the authority is required.
2. **A supplier's IRN.** A supplier's document to a business buyer (the buyer has a GSTIN) is
   registered at the IRP before it reaches the buyer when the supplier's aggregate turnover crosses
   the e-invoicing threshold, through the same GSP adapter (mock today), queue and print as the
   platform's own e-invoices.

It does **not**: add a real GSP or the IRP credentials of a supplier (§8); check a declared
turnover against returns (the seller declares, Ops read it); change how the platform's own
documents are e-invoiced; e-invoice a vendor's service invoice issued at a release (it carries no
buyer GSTIN today, §8); gate credit or debit notes on the authority (§2.3).

## 2. The written authority

### 2.1 What is kept

TC-08's `network_invoicing_authorities` (append-only) keeps each acceptance. FG-06 adds:

- **Revocation, with history.** `network_invoicing_authority_revocations` (`nir_`, append-only):
  the business, the **round** it ends, the owner who withdrew it, when, an optional reason (at
  most 500 characters) and the request id. Each acceptance records the round it was given in
  (`round`, 0 for every row before FG-06): the number of revocations before it. Only acceptances
  of the current round count, so an acceptance before a withdrawal never authorises after it, and
  accepting again after a withdrawal is a new row. The unique index becomes (business, version,
  words, round), so a repeated acceptance in one round is still one row. Both writes lock the
  party row, so an acceptance and a withdrawal never interleave.
- **History.** The owner's view lists acceptances and withdrawals, newest first (at most 50).

### 2.2 Where a business stands (pure, `authorityState`)

| Status | When | Authorises |
|---|---|---|
| `current` | an acceptance of this round, of the version and words in force | yes |
| `outdated` | only acceptances of earlier versions or words, this round | only while `honour_earlier_versions` is on, or in grace |
| `missing` | none ever | only in grace, or while not required |
| `revoked` | withdrawn, and not accepted again since | **never**, required or not (the business said no in writing) |

"In grace": `network.invoicing_authority.grace_until` is a day (IST) not yet passed. It lets the
owner switch `required` on at launch without stopping existing sellers' (and vendors') dispatches
the same day; Seller Hub's banner names the day.

### 2.3 Where it is checked

| Document | Check |
|---|---|
| A seller's goods invoice (Commerce's `ensureInvoice`, at dispatch or an e-way bill) | **`supplierInvoicing`** (Network, through Commerce's port): `assertInvoicingAuthority`, then whether e-invoicing applies (§3). Refused `INVOICING_AUTHORITY_MISSING` (409) before Payments is asked: nothing is invoiced, the order stays accepted, the seller accepts in Seller Hub and dispatches again |
| A vendor's service invoice at a release, an enquiry partner's booking (seller or vendor) | Unchanged (TC-08), now also refused once revoked |
| Credit notes and debit notes against an invoice issued under the authority | **Not gated**: each corrects a document issued while the authority was in force (the text: "documents already issued are not affected"); refusing them would stop a buyer's refund or a paid increase |

Today (FG-05's base) a seller's invoice is issued whatever the authority says, since sellers were
never asked; with `required` off (as shipped) and no withdrawal, that is unchanged.

### 2.4 Routes

| Route | Who | |
|---|---|---|
| `GET /v1/orgs/:orgId/network/invoicing-authority` | `org:network:read`, users | Gains `terms.graceUntil`, `revoked`, `history[]` and `einvoicing` (§3.2); `status` gains `revoked` |
| `POST /v1/orgs/:orgId/network/invoicing-authority` | `org:network:manage`, users | Unchanged body; records the round |
| `POST /v1/orgs/:orgId/network/invoicing-authority/revoke` | `org:network:manage`, users | `{ confirm: true, reason? }`; 409 `INVOICING_AUTHORITY_NOT_GIVEN` without a current-round acceptance; a second withdrawal in the round changes nothing. Audited `network.invoicing_authority.revoked` |
| `GET /admin/network/invoicing-authorities` | `network:read`, staff | Sellers too: `partyKind`, `kind=vendor|seller` filter, `revoked` state, each party's turnover band and e-invoicing |

## 3. A supplier's IRN

### 3.1 When it applies (pure, `supplier-einvoicing-rules.ts`)

E-invoicing applies to a registered person whose aggregate turnover in any financial year from
2017-18 exceeds the notified threshold (r.48(4); ₹5 crore from 1 August 2023, Notification
10/2023-CT). The platform cannot read a supplier's turnover, so the **seller declares its band**:
the highest aggregate turnover (its PAN's, all registrations) in any year since 2017-18.

| Band | More than | Up to |
|---|---|---|
| `upto_5cr` | — | ₹5 crore |
| `5cr_to_10cr` · `10cr_to_20cr` · `20cr_to_50cr` · `50cr_to_100cr` · `100cr_to_500cr` | its first figure | its second |
| `above_500cr` | ₹500 crore | — |

The bands' edges are every threshold the law has had (₹500, 100, 50, 20, 10, 5 crore), and the
threshold setting accepts only an edge, so a band is always wholly above or below it:
**applies ⇔ declared ∧ band's floor ≥ threshold**. Undeclared: does not apply (the banner asks).
Once over, a supplier stays over (the test is "any year since 2017-18"), so a band never needs a
date of its own.

### 3.2 The declaration

`network_einvoicing_declarations` (`ned_`, append-only, the latest is in force): the business,
its band, who and when, the request id. `PUT /v1/orgs/:orgId/network/einvoicing`
(`org:network:manage`, users, sellers only: `EINVOICING_NOT_SELLER` 409) `{ turnoverBand }`; the
same band again changes nothing; a **lower** band is refused (`EINVOICING_BAND_LOWER`, 409: the
highest turnover in any year only goes up, so the owner cannot switch IRNs off with a click; a
mistake is Ops' correction, §8); audited `network.einvoicing.declared` with the band before and
after. The owner's authority view carries
`einvoicing: { band, declaredAt, applies, thresholdPaise }`.

### 3.3 The document

- **Commerce** passes `supplierEinvoicing: true` with a goods invoice when §3.1 says so at that
  moment. Payments decides the rest: the invoice is issued `pending` only when the buyer has a
  GSTIN (B2B); a consumer's invoice is untouched. The flag is not part of the request's hash, so a
  replay after the band changes returns the invoice as first issued.
- **Notes follow their invoice.** A credit or debit note against an invoice that was e-invoiced
  is `pending` too (once over the threshold, always over); one against an invoice that was not, is
  not (§8: a supplier that crossed between the two).
- **Same flow as the platform's** (`adaptability.md` §4.4): a `pending` document is not listed to
  its buyer nor printed until registered; the job registers it through the configured provider
  (the mock today) under the **supplier's** GSTIN, name and address (`SellerDtls`), naming the
  platform's registration that issued it as the e-commerce operator (`EcmGstin`, s.52; CA to
  confirm); the IRN,
  acknowledgement and signed QR are kept and print in the locked `statutory.irn_qr` block, and the
  signature block is left off (r.46(q) proviso, FG-05 §2). A refusal is `failed`, on Finance's
  queue (`/finance/einvoices`, FS-04) with the IRP's reason, sent again by Finance; an outage
  waits. Cancelling within 24 hours is Finance's, as for the platform's.
- **The reporting window** (`tax.einvoice.reporting_window_days`) is the platform's turnover, so
  it is not applied to a supplier's document before the IRP: the IRP refuses one past the
  supplier's own window, and the refusal is on the queue.
- **Release and money are unchanged**: a goods-invoiced hold releases against the invoice
  whatever its IRN (C7); only the document waits.
- **GSTR-1** (FG-05 §5): a supplier's document waiting for its IRN or refused is left out of
  Table 14 and counted in `awaitingIrn`, as the platform's own are (G3).

### 3.4 Where it shows

- Ops' e-invoice queue names the supplier ("for *seller*, GSTIN …") on a supplier's document.
- Payments' document refuses a supplier's document without its legal name or address
  (`EINVOICE_SUPPLIER_DETAILS_MISSING`) or without a PIN code in it
  (`EINVOICE_ADDRESS_INCOMPLETE`, naming the supplier's address): on the queue, never guessed.

## 4. Events

None new. Audits: `network.invoicing_authority.accepted` (now with `round`),
`network.invoicing_authority.revoked`, `network.einvoicing.declared`; Payments' existing
`einvoice.registered`, `.refused`, `.retried`, `.cancelled` cover supplier documents.

## 5. Screens

- **Seller Hub › Business › Invoicing** (`/invoicing`, new; the business's invoicing settings):
  where the authority stands, its text (folded once accepted), the owner's tick-and-accept, the
  owner's withdrawal (a confirmation tick and an optional reason, saying what stops), the history,
  and the turnover band with whether e-invoicing applies and the threshold ("CA to confirm").
- **Onboarding**: a sixth step, "Invoicing authority", and the same panel on the page.
- **The overview and Invoicing**: a banner while the authority is needed and not current (or in
  grace, naming its last day), or the band is undeclared, linking to `/invoicing`. While dispatch is
  stopped (the authority missing, outdated or withdrawn) it shows on the order pages too (`/orders`,
  `/queue`, `/seller-orders`), where it blocks the seller; not on every page (2026-11-29).
- **Ops › Vendors & sellers › Invoicing authority**: sellers beside vendors, a kind filter, the
  `revoked` state, each party's band and whether it e-invoices; **Finance › E-invoices** names the
  supplier on its documents.

## 6. Tests

- core-api `seller-invoicing-rules.test.ts` (pure, fast-check): applies exactly for bands whose
  floor is at or above the threshold, monotonic in the band, never undeclared; only edges are
  thresholds; the authority's states with rounds, withdrawal and grace (withdrawal beats grace and
  "not required").
- core-api `seller-invoicing.test.ts` (Postgres): a seller accepts, withdraws (history, audit,
  idempotent, 409 with nothing to withdraw, members and staff refused), accepts again; a dispatch
  refused while required without it, allowed in grace, refused once withdrawn even when not
  required; the band declared (audited, members refused) and the flag on the goods invoice only
  above the threshold; Ops' list with sellers, the kind filter and `revoked`.
- payments `supplier-einvoice.test.ts` (Postgres, the mock IRP): a goods invoice to a business
  buyer with the flag waits, is registered under the supplier's GSTIN, lists and prints with its
  IRN and QR (no signature block); a consumer's is untouched; without the flag untouched; a credit
  note and a debit note follow; a refusal on Finance's queue and retried; a past-window supplier
  document still sent; the replay without the flag; GSTR-1 leaves a waiting one out of Table 14;
  the supplier as `SellerDtls`, and its name, address or PIN code missing refused.
- Apps: Seller Hub `invoicing.test.ts` (the line for each state, the banner, the band's words, the
  step); Ops `invoicing-authority.test.ts` (labels with `revoked`, the kind filter) and the queue's
  supplier line; Pro's line for `revoked`.
- Seller e2e (`seller.spec.ts`, onboarding): the owner accepts the authority and declares a band.

## 7. Settings

| Key | Default | |
|---|---|---|
| `network.invoicing_authority.grace_until` | `none` | Commercial, dated, two-person: the last IST day on which a business without a current acceptance (never withdrawn) is still invoiced while the authority is required. **Lawyer to confirm** |
| `network.invoicing_authority.required` | off (unchanged) | Now covers sellers' goods invoices too (help updated); the owner switches it on at launch with a grace day |
| `tax.einvoice.supplier_threshold_paise` | ₹5 crore | Statutory, dated, two-person (`Tax and invoices › E-invoicing`), one of the band edges. Seeded by 0234 as cited rows: ₹500 crore from 1 October 2020, ₹100 crore from 1 January 2021, ₹50 crore from 1 April 2021, ₹20 crore from 1 April 2022, ₹10 crore from 1 October 2022, ₹5 crore from 1 August 2023. **CA to confirm** |

## 8. Left, and for the owner

- **A real GSP for suppliers' IRNs** needs each supplier's own IRP API user (the GSP adapter's
  credentials are per GSTIN): without one, the document waits (`EINVOICE_CREDENTIALS_MISSING`, an
  outage, on the queue as waiting). The owner's GSP contract and how sellers delegate their IRP
  access are the owner's; the mock registers any GSTIN.
- **A declared band is the seller's word**: no check against its returns; a CA may want proof.
  A mistaken band cannot be lowered by the owner and Ops have no correction screen yet (a
  configuration change by hand); an undeclared band is not refused at dispatch (S-8), so a seller
  over the threshold that never declares gets no IRNs until it does: the banner asks.
- **Ops' authority list** shows the first 500 registered vendors and sellers by name, then sorts
  the waiting first; past that size it needs paging.
- **A note against an invoice issued before its supplier crossed** is not e-invoiced (§3.3).
- **A vendor's service invoice at a release** has no buyer GSTIN today, so it is B2C and never
  e-invoiced; giving releases the business customer's GSTIN is a later step.
- **A seller's own counter bills and toolkit invoices** (`own:` documents, seller-pos.md) are the
  seller's own acts through its tools, not documents the platform issues under the authority: not
  gated, and not e-invoiced here.
- **Pro** shows `revoked` but has no withdrawal of its own yet (a vendor writes to the platform;
  Seller Hub's route serves Pro too when its screen is added). Ops cannot record a withdrawal
  received on paper.

## 9. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| S-1 | One switch for vendors and sellers, or two | **One** (`network.invoicing_authority.required`): the same law and the same text; a grace day covers the switch-over |
| S-2 | Existing sellers | **A banner on every page and a grace setting** (`grace_until`, `none` as shipped): the owner sets a day when it switches `required` on, so nobody's dispatch stops the same day |
| S-3 | What withdrawal stops | **New invoices only**, required or not; credit and debit notes against invoices already issued go on, so refunds and paid increases are never stuck |
| S-4 | Withdrawal's shape | **An append-only row per round**, acceptances carrying their round: history is never rewritten, and accepting again is a fresh, provable act |
| S-5 | Where the authority is checked for sellers | **At the goods invoice** (dispatch), the only point a seller's own invoice is issued; not an eligibility reason, so a seller's listings never vanish because of it |
| S-6 | Turnover: band or flag | **A band**, with edges at every threshold the law has had, and a threshold setting that only takes an edge: the setting can follow the law without asking sellers again |
| S-7 | Who decides a document needs an IRN | **core-api decides the supplier** (it holds the band and the setting), **Payments decides the document** (B2B by the buyer's GSTIN, notes after their invoice), so Payments needs no new setting or call |
| S-8 | Undeclared band | **Not applicable**, with the banner asking: an IRN asked for a supplier the IRP has not enabled is refused anyway, and would hold the buyer's invoice back |
| S-9 | Reporting window for suppliers | **Not applied before the IRP**: the window setting is the platform's turnover; the IRP's own refusal lands on the queue |
| S-11 | A lower band | **Refused from the owner** (security review): the test is the highest turnover in any year, so a band only goes up; lowering it would stop IRNs silently |
| S-12 | `EcmGstin` on a supplier's IRP document | **The platform's issuing registration**: the supply is made through it (s.52), and the IRP takes the operator there; the platform's own documents keep null |
| S-10 | Payments migration (0043 reserved) | **None**: invoices already carry the IRN columns, and nothing restricts them to the platform's own |
