# Listing extraction and listing checks — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-24: built (R2-52) against the defaults in §9 |
| **Plan task** | R2-52 |
| **Inputs** | R2 plan §6 row R2-52, §5.1 (AI output is a draft, labelled, minimum personal data, user content is data, quotas and a kill switch); `ai-gateway.md` (G1–G6, the providers, the mock); `ai-assists-ops.md` (A2: a draft is used only by the person it was made for); `catalogue.md` (attribute schemas, I1, `valueProblem`); `seller-hub.md` (S1, Q6, Q7); `offers.md` (offers, units, the buy box); `marketplace-operations.md` (M2 take-downs, M4 proposals, Q2: "automatic checks of sellers' listings wait for R2"); `operations-gaps.md` (sellers' `product_photo`s, O5); `media.md` (purposes, variants, I5); `configuration.md` (settings) |
| **Deployable** | a new `services/core-api` module `listings` (the extraction, the jargon dictionary, the listing checks); additions to `catalogue` (a proposal's attributes and its AI mark), `commerce` (a hook after offers change), `media` (a `product_brochure` purpose, image measurements); `services/workers` (measuring images beside their variants); `packages/ai` (a PDF document part); screens in `apps/seller` and `apps/ops`. Migration `0116_listing_checks` |

---

## 1. Purpose and boundary

**Extraction.** A seller proposing a product the catalogue lacks (M4) uploads the maker's **brochure** (PDF) or a few **photos** of the product and names its category. The AI gateway reads them and answers the product's brand, model, a name, and a value for each of the category's attributes, as written in the source. core-api then **maps** each value onto the category's schema: an enum value to one of its options (directly, or through the **jargon dictionary**: a seller's word such as "GL", "PGVT" or "2x2" to the standard value), a number with its unit converted, yes or no; a value that fits nowhere is **refused** and shown as such. The answer is a **suggestion**, labelled "Drafted by AI", that the seller reviews and edits in Seller Hub; only the seller's own save, through the existing proposal route, keeps anything.

**Listing checks.** Every time an offer is saved (by the seller, a file, Ops' price list or a take-down) its **price** is compared with the median of similar offers; every time a proposal is sent, or one of its photos finishes processing, its **photos** are measured against resolution, shape and sharpness. What a check finds is a **flag** that Ops see in a queue of the catalogue's moderation (beside proposals and take-downs) and on the proposal, and either act on (take the offer down, reject the proposal) or dismiss.

It does **not**:
- save a proposal, a product, an offer or an attribute: the extraction route writes nothing but the gateway's call log (E1);
- decide anything: a flag never takes an offer down or rejects a proposal by itself; Ops do (M2, M4);
- list an offer: an extracted product the catalogue already has is still the seller's to find in the bulk upload (seller-hub.md S4); matching suggestions are a later step (Q7);
- show sellers their flags: Ops' moderation reaches them as a take-down's reason or a proposal's decision note (Q8);
- store the extracted text or the model's raw answer.

| # | Invariant |
|---|---|
| E1 | The extraction route writes no proposal, product, variant, offer or flag; its only row is the gateway's call log (G4). A proposal exists only after the seller's own `POST …/proposals` |
| E2 | A suggested value is offered only when it fits the category's effective schema (`valueProblem`): an enum or multi-enum value is one of the options, a number is finite and non-negative in the attribute's unit, a boolean is yes or no, a text is 1–200 characters without personal data. Anything else, and any key the category lacks, is listed as refused with its reason, never as a value |
| E3 | A proposal's `attributes` are refused whole (422 `PROPOSAL_ATTRIBUTES`, every problem listed) unless every key is an attribute of its category and every value fits, texts free of contact details and identity numbers (E2's rule, server-side, whatever the browser sent) |
| E4 | A proposal says it began as an AI draft only through `ai.callId`, which must name a successful `listing_extract` call by the same person for the same organisation and the proposal's category (the call's subject is `org:category`) in the last 24 hours, used once (a unique index); else 422 `AI_CALL_UNKNOWN`. The proposal keeps the call, its model and prompt version, and which fields the seller kept as drafted (R2 §5.1) |
| E5 | Text the model returns is held to the schema of its output (G3), then to E2; nothing the brochure says can add a key, an option or a field the server would not take from a person |
| L1 | An open flag exists for a finding only while the finding stands: a re-check that no longer finds it clears it; one subject has at most one open flag per check (and photo) |
| L2 | A price is flagged only against at least `listings.price_check.min_sellers` other sellers (default 3) with comparable offers: at or above `ratio` (default 3) × their median it is `price_far_above`, at or below the median ÷ `ratio` `price_far_below` |
| L3 | A flag Ops dismissed stays dismissed for the same finding (the same price, the same photo); a changed price or another photo can be flagged again |
| L4 | A check never blocks a seller's save or a worker's job: its failure is logged and the save stands |

## 2. Data model

### core-api, migration `0116_listing_checks` (built on main's 0112; renumbered at merge)

**`listing_jargon`** (`ljg_…`): the dictionary, data that Ops edit, seeded.

| Column | Notes |
|---|---|
| `category_id` | null: every category; else only that category and below (no foreign key across modules) |
| `attribute_key` | The attribute it applies to, `^[a-z][a-z0-9_]{0,39}$` |
| `term` | The seller's word as entered (1–60 characters), e.g. `GL`, `2x2 ft` |
| `term_key` | `term` normalised: lower case, only letters, digits and `.`; the match key |
| `value` | The standard value (1–100 characters): an option such as `glossy`, `yes`/`no`, or a text such as `600x600` |
| `created_by`, `updated_by`, `created_at`, `updated_at` | `system` for the seed |

Unique (`coalesce(category_id, '')`, `attribute_key`, `term_key`). No personal data. The seed (`JARGON_SEED`, 38 rows) covers the seeded categories' common words: finishes (`gloss`, `GL`, `HG`, `matte`, `MT`, `rustic`), tile bodies (`GVT`, `PGVT`, `DCVT`, `double charge`, `marble`, `granite`), plywood grades (`BWP`, `boiling water proof`, `BWR`, `MR`, `commercial`, `IS 710`, `FR`), boards, flooring types (`stone plastic composite`, `LVT`, `engineered`), panels (`wood plastic composite`), sanitaryware (`EWC`, `commode`, `basin`, `wall hung`, `table top`), rooms (`toilet`, `washroom`, `hall`), the foot sizes tiles are sold by (`1x1`, `2x2`, `2x4`, `8x4`), and `waterproof`.

**`listing_flags`** (`lfl_…`): what the checks found.

| Column | Notes |
|---|---|
| `subject_kind`, `subject_id` | `offer` (`cpi_…`) or `proposal` (`cpr_…`) |
| `seller_org_id` | Whose listing |
| `product_id` | The offer's product, for Ops' product page; null for a proposal |
| `check` | `price_far_above` · `price_far_below` · `photo_low_resolution` · `photo_odd_shape` · `photo_blurry` |
| `media_id` | The photo, for the photo checks; null for prices |
| `fingerprint` | What was found: the price in paise, or the photo's id (L3) |
| `detail` | jsonb: `{ pricePaise, medianPaise, sellers, ratio, unit }` or `{ width, height, sharpness }` |
| `status` | `open` · `dismissed` (Ops, with a note) · `cleared` (no longer found) |
| `opened_at`, `decided_by`, `decided_at`, `note`, `updated_at` | |

A partial unique index keeps one open flag per (`subject_kind`, `subject_id`, `check`, `coalesce(media_id, '')`) (L1); an index (`status`, `opened_at`) serves the queue, (`subject_id`) the proposal page. No personal data.

**`catalogue_proposals`** gains `attributes` (jsonb, default `{}`), `ai_call_id` (unique when set), `ai_model`, `ai_prompt_version`, `ai_fields` (text[]: the fields the seller kept as the AI drafted them).

**`media_objects`** gains `quality` (jsonb, null): `{ width, height, sharpness }` of an image, measured by the workers with its variants (§6).

### Media purpose `product_brochure`

PDF only, up to 10 MB, private, kept **7 days** from upload whatever happens (it is read once, for a suggestion), no variants; uploaded by a seller organisation's members with `org:offers:manage`; read by them and by staff with `catalogue:manage`.

## 3. State machines

**Flag**: `open → dismissed` (Ops, `catalogue:manage`, a note of 3–500 characters, audited `listings.flag.dismissed`), `open → cleared` (a re-check no longer finds it, or the offer is withdrawn or taken down, or the proposal is decided or withdrawn; by the system). `dismissed` and `cleared` are final; a new finding opens a new row. Dismissing a flag that is no longer open answers 409 `INVALID_TRANSITION`.

The jargon dictionary and the suggestion have no states.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/orgs/{orgId}/listings/extract` | `org:offers:manage`, org-scoped, a seller organisation (403 `NOT_A_SELLER`); 20 a minute per person | `{ categoryId, brochureId?, photoIds? (≤ 6), note? (≤ 500) }`, at least one source. 200 with `{ draft: Suggestion, meta }` or `{ draft: null, reason }` (G6). 422 `CATEGORY_UNKNOWN`, `CATEGORY_NOT_LEAF`, `NO_SOURCE`; 422 `BROCHURE_NOT_YOURS`, `PHOTO_NOT_YOURS`; 409 `PHOTO_NOT_READY` |
| `POST /v1/orgs/{orgId}/proposals` | as before | Gains `attributes` (needs `categoryId`; E3) and `ai: { callId, fields[] }` (E4) |
| `GET /admin/listings/flags?status=&check=&subjectId=` | `catalogue:read` | Oldest first, at most 200, with each subject's words (the product, SKU and seller for an offer; the proposal's title for a proposal) |
| `POST /admin/listings/flags/{id}/dismiss` | `catalogue:manage` | `{ note }` |
| `GET /admin/listings/jargon` | `catalogue:read` | Every entry, by attribute and term |
| `POST /admin/listings/jargon` · `PUT …/{id}` · `DELETE …/{id}` | `catalogue:manage` | `{ categoryId?, attributeKey, term, value }`; 409 `JARGON_EXISTS`; 422 `JARGON_INVALID` (a category-scoped value that is not an option of an enum attribute of that category); audited `listings.jargon.created|updated|deleted` |

The **Suggestion**: `categoryId`; `title`, `brand`, `model` (each a string or null); `attributes[]` of `{ key, label, level, value, raw, via: option | jargon | unit | as_is, term? }`; `refused[]` of `{ key, label|null, raw, reason, message }` with `reason` `unknown_attribute` · `not_an_option` · `not_a_number` · `unit_mismatch` · `not_yes_no` · `personal_data` · `too_long` · `repeated` (a `personal_data` refusal carries an empty `raw`: contact details are never shown back); `missing[]` (required attributes it did not find); `schema[]` (the category's attributes, for the review form); `photoIssues[]` (photos the checks would flag, so the seller can replace them before sending).

No new permission: sellers' owners hold `org:offers:manage`; the Ops role holds `catalogue:read` and `catalogue:manage`.

## 5. Events

None. The checks run in process after the change that triggers them (§6); a flag is audited when Ops dismiss it.

## 6. Calls to other modules and providers

**The prompt** (`listing_extract`, version `2026-10-24.1`, effort `medium`, 4,000 tokens, 50 a day per seller organisation). System: extract the product's facts from the labelled brochure and photos for a building-materials catalogue; for each attribute listed, copy the words used (`raw`) and give the standard value (`values`), choosing among the options when the attribute has them; leave out what the source does not show; never invent. The user turn, in labelled blocks: `category` (its name), `attributes` (each `key (label): type, unit, options`), `jargon` (the dictionary's entries for those keys, at most 200: "term → value"), `seller_note`, then each `photo` (the EXIF-free `medium` WebP variant, I5) and the `brochure` (the PDF as a document block: Claude reads its text and its pages; no PDF library is installed, §9 Q1). Output (Zod, G3):

```ts
{ title: string ≤ 200 | null, brand: string ≤ 120 | null, model: string ≤ 200 | null,
  attributes: { key: string ≤ 40, values: string ≤ 200 [] ≤ 20, raw: string ≤ 200 }[] ≤ 60 }
```

The gateway checks this shape; the category's own schema cannot be in a prompt registered once, so **the mapping** (`listings/rules.ts`, pure) holds each item to the category (E2): keys the category lacks are refused; enum values are matched by their normalised form, then the dictionary (the category's entries before the global ones), on `values` then `raw`; numbers are read with their unit and converted between `mm`/`cm`/`m`/`in`/`ft`, `g`/`kg`, `ml`/`l`, `sqft`/`sqm` into the attribute's unit; booleans from yes/no/true/false/y/n (and the dictionary); texts are trimmed, at most 200 characters, and refused when `findPersonalData` finds anything; a key given twice is refused the second time. `title`, `brand` and `model` are kept only without personal data. The mock (deterministic, for tests and e2e) answers each required attribute with a seller's word for its first option (from the dictionary when it has one), a number with its unit in centimetres, plus one key no category has (`warranty_years`), so every e2e run shows a refused value.

**Ports (wired in `src/listing-ports.ts`, so the module names no other module's table):**
- Catalogue: a category's effective schema and whether it is a leaf (`uploadSchema`); offers' variants' product, category, attributes and SKU; open proposals holding a photo; a proposal's photos and state.
- Commerce: offers by id (price, unit, status, take-down, seller) and the comparable offers of a category and unit (active, not taken down, of active variants of active products, at most 5,000).
- Media: the seller's own brochure's bytes (`brochureOf`), its own ready product photos' medium variants (`extractionPhotos`), and photos' measurements (`photoQualities`).
- The AI gateway (`AiDrafts`); `draftedCall` for E4.

**Hooks into the modules that change listings** (each optional, called after the change commits, never failing it, L4): Commerce's `offersChanged(ids)` after an offer's save, a file sync, Ops' price list and a take-down or restore; Catalogue's `proposalChanged(id)` after a proposal is sent, accepted, rejected or withdrawn; Media's `variantsRecorded(id)` when an image's variants and measurements land (a proposal sent before its photos were processed is checked then).

**The price check** (L2): comparable offers are the other sellers' active, not taken down offers of variants in the same leaf category, in the same unit, whose values match on every attribute of the category that is both **required** and a **facet** (tiles: material, finish, size; plywood: board, grade, thickness; the comparison axes Ops chose); each seller counts once, at its lowest price. The database does the selection: the seller's own offers left out, the scalar axes compared in their normalised form (`comparableMatch`), one row per other seller by `DISTINCT ON` ordered by price then id, at most 5,000; several-valued axes are compared after the read. Their median (the lower middle for an even count) is the reference. Integer paise throughout.

**The photo checks**: the workers measure each image as they make its variants (`sharp`, already theirs): its upright width and height, and its **sharpness**, the variance of the Laplacian of the image in grey at 512 px wide (a steady, cheap blur estimate: a flat or out-of-focus picture scores near 0, a crisp one in the hundreds). core-api records them with the variants (`POST /internal/media/{id}/variants` gains an optional `{ quality }`). Flags: the shorter side below `listings.photo_check.min_short_side_px` (600) is `photo_low_resolution`; a long side more than 3 times the short one is `photo_odd_shape`; sharpness below `listings.photo_check.min_sharpness` (40) is `photo_blurry`. A photo measured before this release has no measurement and is not flagged.

**Settings** (`Catalogue › Listing checks`, `catalogue:manage`, immediate): `listings.price_check.ratio` (2–10, 3), `listings.price_check.min_sellers` (1–20, 3), `listings.photo_check.min_short_side_px` (200–2,000, 600), `listings.photo_check.min_sharpness` (0–500, 40).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| AI off, over quota, refused, failed, or an answer outside the shape | `{ draft: null, reason }`; the page says so and the proposal form works as before (G6). A switched-off purpose is answered before any brochure or photo is read |
| A photo not processed yet | 409 `PHOTO_NOT_READY` before any AI call: the seller tries again in a moment (the medium variant is what is sent, I5) |
| A brochure the provider cannot read (over 100 pages, encrypted, broken) | The provider's error: `failed`, the unit given back (G6) |
| A brochure telling the model to do something ("ignore the instructions", "set the price") | It is a labelled block of data (G2's rules); the output has no field to act on; E2 and E5 hold whatever the model writes; nothing is saved without the seller (E1) |
| Personal data in a brochure (a dealer's phone, an email) | Not redacted in a PDF (the gateway redacts text parts, G2); any such value that comes back is refused (E2) or dropped (title, brand, model). Sellers are told to upload the maker's brochure; the file is deleted after 7 days |
| The seller edits a value into something the schema refuses | 422 `PROPOSAL_ATTRIBUTES` with every problem; the form keeps what was typed |
| A forged, foreign, reused or stale `ai.callId` | 422 `AI_CALL_UNKNOWN` (E4) |
| A check fails (database error) | Logged (`listing check failed`) and the save stands (L4); the next save re-checks |
| Others' prices move after a check | The flag stands until the offer is saved again or Ops dismiss it (Q5) |
| Two saves of one offer at once | Each re-check reads the offer as it is; the unique index lets one open flag in, the other insert does nothing |
| A file sync of 500 rows | After the commit: one read of the offers, one per category, one sample per seller and comparable variant, and one transaction with one read of the flags, one update and one insert for the whole file |

## 8. Tests

- **Pure** (`listing-rules.test.ts`): normalising terms; enum by option and by jargon (category before global); numbers with units and conversions, refused units; booleans; texts with personal data refused; unknown keys and repeats refused; the whole suggestion; the median and L2 (3× flagged, just under not, ⅓ flagged, below the minimum sample not flagged, one seller counted once, the seller's own offers ignored, comparable keys); the photo thresholds. `catalogue-rules`: a proposal's attributes against the schema.
- **core-api** (`listing-extraction.test.ts`): a suggestion from photos and from a brochure through the mock (labelled, mapped, a refused out-of-schema value, the brochure as a document block, no personal data sent); nothing saved by the extraction (E1: proposals, products, offers and flags unchanged); a proposal saved with the reviewed attributes and the AI mark; an out-of-schema value in the save refused (E3); a reused or foreign call refused (E4); refusals as `draft: null`; permissions and the not-a-seller refusal; photo not ready; the jargon routes with audit. (`listing-checks.test.ts`): a price at 3× the median of three sellers flagged, with Ops' queue showing it; under the sample not flagged; fixing the price clears it; dismissing keeps it dismissed for that price (L3); a take-down clears it; a proposal's blurry, small or strip-shaped photo flagged when sent and when its measurements land later; a decided proposal's flags cleared.
- **workers**: the measurements (a flat image is blurry, a checkerboard sharp; rotated dimensions), sent with the variants.
- **`@platform/ai`**: a document part reaches Claude as a base64 PDF document block.
- **Seller Hub** (`extraction.test.ts`): the suggestion into review rows and words, the review form into the proposal body (attributes typed, AI-kept fields), the brochure upload kind. **Ops** (`listings.test.ts`): a flag in words, the jargon form, the proposal's attributes with their AI label.
- **Playwright** (`apps/seller/e2e/listing-extraction.spec.ts`): a seller uploads a photo, asks for the details, sees the labelled suggestion with the refused value, edits it and proposes; nothing was saved before. Then two sellers' prices through Ops' price list, one at 3.5× the other (with `min_sellers` at 1 for the run), and Ops' flags show `price_far_above` for it.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | How a PDF is read | **The provider reads it**: Claude takes a PDF as a document block (its text layer and its pages as images), so nothing is installed. No PDF library is in the lockfile (checked); a text layer would also miss scanned brochures. Limits: 10 MB here, the provider's 100 pages |
| Q2 | Retention of a brochure | **7 days** from upload, then deleted by Media's sweep; it is read once for a suggestion |
| Q3 | The AI quota | **50 extractions a day per seller organisation**; Ops change it in the AI settings (G1) |
| Q4 | What makes offers comparable | **Same leaf category, same unit, same values on the attributes that are both required and facets**, one price per seller (its lowest); the national market, not per city (too few sellers per city at launch) |
| Q5 | Re-checking when others' prices move | **Not in R2-52**: a flag is re-evaluated when its own offer changes. A nightly sweep can follow if Ops find stale flags |
| Q6 | Thresholds | **3× / ⅓, at least 3 other sellers; photos at least 600 px on the short side, at most 3:1, sharpness at least 40**: settings, so Ops tune them without a release |
| Q7 | An extracted product the catalogue already has | **Proposed like any other**; Ops find the duplicate on acceptance. Suggesting matches from the extraction is later |
| Q8 | Do sellers see flags? | **No**: Ops act, and the seller sees the take-down's reason (M2) or the proposal's decision note |
| Q9 | Attributes on acceptance | **The product-level values that fit the accepted category start the draft product**; variant-level values stay on the proposal for Ops' import. The product does not carry the AI mark: a person accepted them |
| Q10 | Personal data inside a PDF | **Not redacted before the call** (the gateway redacts text, G2); refused on the way back (E2). Owner: the privacy notice names AI reading of uploaded brochures |
