# Proof of material authenticity — design (TP-06)

| | |
|---|---|
| **Status** | v1.0, 2026-11-26: built on `feat/TP-06-material-authenticity` against the defaults in §7 and §10 (migration core-api `0221_material_proof`); light checks only, waits for the lane's batch gate |
| **Plan task** | TP-06 (`PRODUCT_PLAN.md` Phase FN, pain-point rank 7) |
| **Inputs** | `market-pain-points.md` H6 and D4 (fake cement, TMT bars, ISI-marked wires and plywood; the gaps: no badge in search, certificates not stored as files, the homeowner cannot see which brand and batch went into the work); `supply-chain.md` S1, S8 and §9 Q7 (verified brands, the "authorised" badge on product pages only); `goods-receiving.md` R1, R3, R7, R9 and §8 item 7 (parts carry a batch, receipts a typed certificate number, inspections `certificate_checked`; PDF certificates not built); `materials-orders.md` (project orders, C1, the shared order table); `procurement.md` V3 (a vendor's purchase for a job); `project-home.md` (the customer's home); `media.md` (purposes, signed links); `platform-mode.md` §6 (the feature catalogue) |
| **Deployable** | `services/core-api` modules `commerce` (certificates, checks, the gate at dispatch, the materials used, the badges for search) and `media` (the `material_certificate` purpose); `packages/kernel` (two id prefixes); `packages/contracts`; `apps/seller` (Seller Hub's test certificates panel, English); `apps/web` (the badge on search and category cards, the certificates on an order and a business's receiving page, "Materials used" on the project home; en, hi, kn) |

---

## 1. Purpose and boundary

Fake branded cement, TMT bars and ISI-marked wires are seized every year. The platform already
refuses a product under a BIS quality-control order without a licence (catalogue.md I4), lets a
brand authorise its distributors and dealers (supply-chain.md), and lets a business hold goods for
inspection (goods-receiving.md R7). What a buyer could not see was the proof: which sellers are
authorised when they search, which test certificate and batch came with the goods, whether anyone
checked them at the site, and, for a homeowner, which brand and batch went into the work.

TP-06 makes that proof visible, and only that:

1. **The authorised-seller badge in search and on category listings**, read live from Network's
   authorisations, beside the product page's badge that exists.
2. **Test certificates attached by the seller** to an order (a mill test certificate for TMT, a
   cement test certificate with its batch and week, a lab report, a BIS licence), each a file with
   its issuer, number and batch, from payment until delivery; a category may require one before
   its goods leave.
3. **A check at receipt** by the buying side: the batch read on the goods, whether the document and
   the brand or ISI marking were seen, and the outcome, recorded as written with who checked and
   when.
4. **"Materials used" on the project home**: the lines delivered to the customer's project, from
   the customer's own project orders and the contracted vendor's purchases for the job, with brand,
   seller, badge, batches, certificates and their checks.

It does **not**:
- **verify or certify anything.** The platform does not test materials or read certificates. A
  certificate is what the seller declared and uploaded; a check is what a named buyer-side person
  says they saw. Every screen says so, and never shows "genuine" or "verified" (§1 rule P8);
- move money, hold an order or open an exception: a mismatch is a record the buyer acts on through
  receiving's hold (R7), a claim or a return, as today;
- index anything in Search: badges are read per page of results (§9 Q2);
- show prices in "materials used": a vendor's purchase prices are its own business (§9 Q6).

| # | Invariant |
|---|---|
| P1 | A certificate belongs to one order and its seller; it names at least one of the order's lines, a kind, an issuer, a number, a batch and one file: a `material_certificate` upload of the seller's own organisation, live and not used by another certificate |
| P2 | A seller attaches certificates while the order is `paid`, `confirmed`, `dispatched` or `delivered`; never to another seller's order (404); at most `max_per_order` active ones per order; each needs an `Idempotency-Key` (a replay returns it, the same key with another body is refused) |
| P3 | Certificates are never edited. A wrong one is **withdrawn** with a reason, only while nobody has checked it; a withdrawn one stays on record, is shown as withdrawn and counts for nothing |
| P4 | **Gate.** When `commerce.material_proof.required` is on for a line's category or any ancestor, the line's goods do not leave without an active certificate naming it: the whole dispatch, a part carrying that line, and a carrier order's acceptance (which books its pickup) answer 409 `CERTIFICATE_REQUIRED`. Off by default; nothing changes for categories not switched on, nor when the feature is off |
| P5 | A check is the buying side's: a person's own order (marketplace without a business buyer, or a project order of their project), or a business's order by `org:purchases:receive`. It is made once the order has left the seller, is append-only (a trigger refuses update and delete), needs an `Idempotency-Key`, and the latest check of a certificate is its standing |
| P6 | **A check never says "matches" without evidence:** "matches" needs the batch read on the goods equal to the certificate's (ignoring case, spaces and dashes) or the document seen; a batch read that differs is always a mismatch, whatever was chosen; a mismatch needs a note. Pure (`judgeCheck`), with property tests |
| P7 | The badge is a seller's active authorisation for the product's **verified** brand (supply-chain.md S8), read at request time; a revoked brand or authorisation loses it on the next read |
| P8 | Words: "the seller attached", "checked by", "authorised by the brand"; never "verified", "genuine" or "certified by" the platform |
| P9 | "Materials used" lists only the customer's own project: its project orders, and marketplace orders the project's contracted vendor bought for that project (`checkout.project_id`, the vendor as buyer); delivered or later; no prices |

## 2. Data model (`core_api`, migration `0221_material_proof`)

**`commerce_material_certificates`** (`mtc_`): `id`, `order_id` (→ `materials_orders`),
`seller_org_id`, `line_nos` (int[], 1–100, each an order line), `kind` (`mill_test` ·
`cement_test` · `lab_report` · `bis_licence` · `maker_certificate`), `issuer` (2–120), `number`
(1–60), `batch` (1–60: batch, heat or lot number; week of manufacture for cement),
`issued_on` (date, null; never after the day it was attached), `file_id` (unique: one file, one
certificate), `request_key`/`request_hash` (unique per seller and key), `created_by`, `created_at`,
`withdrawn_at`, `withdrawn_by`, `withdraw_reason` (all three or none). Index (`order_id`).

**`commerce_certificate_checks`** (`mcc_`): `id`, `certificate_id`, `order_id`, `outcome`
(`matches` · `mismatch`), `batch_seen` (null), `document_seen`, `marking_seen` (booleans), `note`
(null; required with a mismatch), `checker_kind` (`customer` · `business`), `checker_org_id`
(the business; null for a person), `checked_by` (user id), `checked_at`, `request_key`/
`request_hash` (unique per checker and key). Index (`certificate_id`, `checked_at`). Append-only
by trigger (P5).

No personal data beyond the ids of who acted (as every audit row) and a checker's note about the
goods, kept as receiving keeps an inspection's note (goods-receiving.md §8 item 8).

## 3. Rules (`material-proof-rules.ts`, pure)

- `normaliseBatch(s)`: upper case, without spaces, dashes, dots and slashes.
- `judgeCheck({ certificateBatch, batchSeen, documentSeen, chosen, note })` → `{ outcome }` or a
  refusal (`CHECK_NO_EVIDENCE`, `CHECK_NOTE_REQUIRED`): P6.
- `requiredLines(lines, isRequired)`: the line numbers whose category or an ancestor needs a
  certificate.
- `missingCertificates(lineNos, certificates)`: those not named by an active certificate (P4).
- `standing(certificate, checks)`: `withdrawn`, `unchecked`, `matches` or `mismatch` (the latest
  check).
- `strongestBadge(roles)`: a distributor's badge wins over a dealer's (S8).
- The state of an order a seller may attach to, and a buyer may check (P2, P5).

## 4. API

| Route | Auth | What |
|---|---|---|
| `GET /v1/orgs/:orgId/seller-orders/:id/certificates` | `org:orders:read`, org-scoped | The order's lines (each with `required` and `covered`), its certificates with their file link, standing and checks. Any of the seller's orders, project or marketplace |
| `POST /v1/orgs/:orgId/seller-orders/:id/certificates` | `org:orders:manage`, org-scoped, `Idempotency-Key` | Attach `{ lineNos, kind, issuer, number, batch, issuedOn?, fileId }`. 409 `MATERIAL_PROOF_OFF`, `ORDER_INVALID_STATE`, `CERTIFICATE_LIMIT`, `IDEMPOTENCY_MISMATCH`; 422 `CERTIFICATE_INVALID`, `CERTIFICATE_FILE_INVALID` |
| `POST …/certificates/:certificateId/withdraw` | `org:orders:manage`, org-scoped | `{ reason }`. 409 `CERTIFICATE_CHECKED`, `CERTIFICATE_WITHDRAWN` |
| `GET /v1/materials-orders/:id/certificates` | signed-in person | Their own personal marketplace order or project order (another's 404; a business's 409 `BUSINESS_ORDER`) |
| `POST /v1/materials-orders/:id/certificates/:certificateId/checks` | signed-in person, `Idempotency-Key` | `{ outcome, batchSeen?, documentSeen, markingSeen, note? }`. 409 `MATERIAL_PROOF_OFF`, `ORDER_INVALID_STATE`, `CERTIFICATE_WITHDRAWN`; 422 `CHECK_NO_EVIDENCE`, `CHECK_NOTE_REQUIRED`, `CHECK_INVALID` |
| `GET /v1/orgs/:orgId/receiving/:orderId/certificates` | `org:purchases:read`, org-scoped | The business's order |
| `POST /v1/orgs/:orgId/receiving/:orderId/certificates/:certificateId/checks` | `org:purchases:receive`, org-scoped, `Idempotency-Key` | As the person's |
| `GET /admin/commerce/orders/:id/certificates` | `commerce:read` (staff) | Ops' read, for support and disputes |
| `GET /v1/projects/:projectId/materials-used` | signed-in person, the project's customer | P9: one row per delivered line, newest first, at most 200 orders |
| `GET /v1/commerce/authorised-badges?productIds=` | public, 120 a minute | Up to 48 products: each one's strongest badge among the sellers with a live offer of it, with the brand; absent when none (P7) |

Writes are limited per person (`commerce.material_proof.writes_per_hour`). Every write is audited in
its transaction: `commerce.material_certificate.attached`, `.withdrawn`, `.checked`.

## 5. Events

None. Nothing outside core-api acts on a certificate; a mismatch is the buyer's to act on (§9 Q5).

## 6. Calls to other modules

- **Media** (`material_certificate`, new purpose): a PDF or a photo, 15 MB, private to the
  seller's organisation; uploaded by members who manage its orders (`org:orders:manage`). Commerce
  takes it when attached (`materialCertificatesOf`) and shows it to the order's buyer, the seller
  and Ops through `urlsOf` (a photo through its EXIF-free variant).
- **Network** (`supply.badges`) for the badges; **Catalogue** (`variants`, `variantIdsOf`) for a
  line's brand and category path; **Projects** (`project`) for the project's customer and
  contracted vendor.

## 7. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.material_proof.enabled` | on (both modes) | default | The feature (catalogue: materials marketplace gate). Off: no attaching or checking, no badges in search, no gate; what was recorded stays readable |
| `commerce.material_proof.required` | off | default, `category:<id>` | P4: a category (or its ancestors') goods need a certificate before they leave. Owner to choose categories (TMT bars, cement) |
| `commerce.material_proof.max_per_order` | 30 | default | Active certificates per order |
| `commerce.material_proof.writes_per_hour` | 120 | default | Per person |

## 8. Screens

- **Seller Hub** (English): on a shop order and a project order, **"Test certificates"**: the
  certificates attached (kind, issuer, number, batch, lines, the file, how the buyer checked it),
  a form to attach one (lines, kind, issuer, number, batch, issue date, the file uploaded through
  Seller Hub's upload route) and a withdraw button while unchecked; lines that need one before they
  leave are flagged.
- **Web** (en, hi, kn):
  - search results and category pages: "Sold by an authorised dealer" (or distributor) on a
    product card;
  - a person's order page, per seller's order once it has left: **"Test certificates"** with each
    certificate, its file, "attached by the seller", the latest check ("checked by you on …") and a
    check form; the same panel on a business's receiving page for its receivers (members read);
  - the project home: **"Materials used"**: each delivered line with brand, seller, the badge,
    batches, certificates and their standing, and a note that the platform records what the
    seller attached and what was checked, not a test of the material.

## 9. Tests

- Pure (`material-proof-rules.test.ts`): `judgeCheck` (property: "matches" always has evidence; a
  differing batch never matches; normalisation ignores case, spaces and dashes), required and
  missing lines (property: every required line is either covered or reported), standing, the
  strongest badge.
- Postgres (`material-proof.test.ts`): the seller attaches a mill test certificate to a delivered
  own-delivery order with its file, a replay returns it and a changed body is refused; another
  seller is 404, a member without manage 403, a stranger's file refused; the person reads it and
  checks it (a differing batch is a mismatch whatever was chosen, "matches" without evidence
  refused); withdrawing after a check refused; a business's receiver checks its order, a member
  reads but may not check; the gate: a required category refuses dispatch until a certificate
  names the line; materials used on a project lists the project order's line with its brand,
  certificate and check, and another customer's project is 404; badges for search after a brand
  authorises the seller, gone after revocation; the switch off refuses writes.
- Seller Hub (`material-proof.test.ts`): the attach form read into the body; what the panel offers.
- Web (`material-proof.test.ts`): the check form's reader, the standing in words in three
  languages, the badge words.

## 10. Decisions taken unattended

| # | Question | Default built, and why |
|---|---|---|
| Q1 | Whether the platform verifies certificates | **No.** It stores the seller's file and the buyer's check, with who and when; nothing is called verified (P8). Verifying needs the maker's or BIS's registry, which has no API we can rely on |
| Q2 | Badges in search: indexed or read | **Read per page** from Network (one call for up to 48 products): a revocation shows at once (S1), and Search's index and events stay unchanged |
| Q3 | Which seller's badge a card shows | **The strongest among sellers with a live offer of the product**, any city: a card is the product, not one offer; the product page still names each seller's own badge |
| Q4 | Certificate required before dispatch | **Off everywhere by default**, switchable per category: forcing it before sellers have learned the flow would stall orders; Ops can start with TMT and cement |
| Q5 | A mismatch | **Recorded and shown to the buyer, the seller and Ops; nothing automatic.** The buyer holds goods (R7), claims or returns as today; an automatic hold would need receiving's money rules for project orders too |
| Q6 | Prices in "materials used" | **None**: the vendor's purchase prices are its business; the customer sees what and whose, not what it cost |
| Q7 | Which orders feed "materials used" | **The project's own orders and the contracted vendor's purchases for the project**, delivered or later. Updates the vendor typed (project-home.md) stay in their own section: they carry no batch or seller |
| Q8 | Who checks a project order | **The project's customer**; the contracted vendor checks its own purchases as a business. A vendor checking the customer's order would let the seller's counterparty speak for the buyer |
| Q9 | Editing a certificate | **Never; withdraw and attach again**, and only before a check, so a check always refers to what was checked |
| Q10 | File required | **Yes**: a typed number without the document is what receiving already has (R3); the file is the evidence a buyer can look at |
| Q11 | When a seller may attach | **From payment until delivery**: a certificate that arrives after release proves nothing to the receiver |
| Q12 | Migration | `0221_material_proof`, chained on `main`'s latest snapshot (0211's); the coordinator re-chains at batch time |

## 11. Left, and for the owner

- Which categories require a certificate (P4): none until the owner names them.
- Brand and batch traceability across sellers ("which sites got heat 4471?") for a recall: receiving
  traces by batch per business (`GET /v1/orgs/:orgId/receipts?batch=`); a platform-wide recall
  view is not built.
- The product's BIS standard and licence are on its product page (storefront.md SF3); "materials
  used" does not repeat them.
- No e2e spec yet: the app tests cover the forms and words; the flow is proven by core-api's
  Postgres test.
