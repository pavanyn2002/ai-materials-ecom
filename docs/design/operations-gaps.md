# Operations gaps from R1 — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18 (built) |
| **Plan task** | R2-05 |
| **Inputs** | `messaging.md` Q3 (inbox kept a year; a purge with the retention review), `security-and-load.md` §4 (Identity's purge pattern), `seller-hub.md` Q7 (sellers' photos with the proposal queue), `marketplace-operations.md` (proposals, M4), `media.md` (purposes) |
| **Deployable** | `services/core-api` (Media: a seller photo purpose and adoption into the catalogue; Catalogue: proposal photos), `services/comms` (the inbox purge), `apps/ops`, `apps/seller` |

---

## 1. Purpose and boundary

R2-05 also built Ops' review of a vendor's quote before the customer sees it. Quotes belong to the
platform's other product, Projects, and are not part of this product; this note leaves them out
(invariants O1 to O3 and the quote parts of each section).

2. **Inbox retention.** Comms deletes inbox and thread messages older than a year (messaging Q3); conversations (threads) stay with their timestamps, so a returning customer's thread still opens.
3. **Sellers' product photos.** A seller's product proposal (and a row proposed from a bulk upload) carries the seller's photos of the product; when Ops accept the proposal they choose which photos become the new product's catalogue images.

It does **not** purge anything but message bodies (notifications keep their own 90-day rule), or let sellers set images on canonical products (still the catalogue team's).

| # | Invariant |
|---|---|
| O4 | Messages older than 366 days are gone; their conversations and the newer messages are untouched; the purge works in batches and never blocks the inbox |
| O5 | A catalogue image made from a seller's photo is a new platform-owned public image; the seller's own upload stays private and is never served publicly |

## 2. Data model

**Media.** A purpose `product_photo`: private, uploaded by a seller organisation's members with `org:offers:manage`, readable by its own members and by staff with `catalogue:manage`; JPEG, PNG, WebP or HEIC up to 15 MB; unattached ones expire as any upload. Only the EXIF-free `medium` variant is ever copied out.

**Catalogue.** `catalogue_proposals.photo_ids` (up to 8 of the seller's own `product_photo` uploads; a CHECK holds the limit).

## 3. Flows

**Inbox purge (Comms).** A job (Identity's pattern): at start-up and every `RETENTION_INTERVAL_MS`, delete `conversation_messages` rows created more than 366 days ago, 1,000 at a time with `FOR UPDATE SKIP LOCKED`, until none are left; emit `MessagesPurged` as a metric. Conversations stay.

**Seller photos (Media, Catalogue).** Seller Hub uploads `product_photo`s through its uploader and sends their ids with a proposal (also from the upload screen's propose button). Ops see them on the proposal; accepting takes `imageIds` chosen from them (in order, up to the catalogue's limit): Media copies each into a new `catalogue_image` (`adopt`: read the private object, ingest as platform-owned, the variants worker makes its sizes), and the draft product starts with those images. What would refuse the accept anyway (not open, slug taken) is checked before copying; if the accept still fails, or a later photo cannot be copied, the copies already made are deleted.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/orgs/{orgId}/proposals` | `org:offers:manage` | Gains `photoIds` |
| `POST /admin/catalogue/proposals/{id}/accept` | `catalogue:manage` | Gains `imageIds` (from the proposal's photos) |

## 5. Events

None for the inbox purge or the seller photos.

## 6. Failure modes

| Case | Behaviour |
|---|---|
| A photo is not the seller's own, or not a `product_photo` | The proposal is refused (`PHOTO_NOT_YOURS`) |
| Copying a photo fails at accept | The accept fails as a whole and can be retried; no half-made product; copies already made are deleted |

## 7. Tests

Comms: purge deletes only old messages, keeps conversations, batches, repeats safely. Media and Catalogue: seller uploads, ownership refusal, adoption makes a public image and keeps the private one private; accept with chosen photos. Playwright: a seller proposes with a photo and Ops accept it into a product with that image.

## 8. Open questions

| # | Question | Default built against |
|---|---|---|
| — | None left for this product's parts | Q1 and Q2 were about quote review (Projects) |
