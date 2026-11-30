# Documents & Media — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-13 |
| **Plan task** | R1-01 |
| **Inputs** | PRD §10 (offline capture), §16 (privacy); R1 plan T5, T6, §5.5; ADR-0022; compliance note §5.7 (DPDP retention) |
| **Deployable** | `services/core-api` module `media`; jobs in `services/workers` |

---

## 1. Purpose and boundary

Media owns every file the platform stores: catalogue images, site and proof photos, KYC documents, and the PDFs the platform generates (quotes, contracts, invoices, statements). Clients upload straight to S3 through presigned URLs; the API only signs, checks and records. Generated PDFs are rendered from HTML by `workers`.

It does **not**:
- decide what a document says (the owning module renders the HTML from its template);
- decide who may see a file beyond the rules below. The owning module stores the media id and passes the access decision through `ownerRef`.

| # | Invariant |
|---|---|
| I1 | No file bytes pass through the API |
| I2 | A purpose fixes the allowed content types, the maximum size, the visibility and the retention; the server signs only uploads that fit it |
| I3 | An object is usable only after `complete` has checked it in S3: it exists, and its size and content type match what was signed |
| I4 | Private objects are read only through short-lived signed URLs, issued after an access check |
| I5 | An image's location metadata never reaches its served variants |
| I6 | A rendered PDF stores the SHA-256 of its bytes; the same HTML gives the same document record |

## 2. Data model (`core_api` schema)

**`media_objects`**

| Column | Notes |
|---|---|
| `id` `med_…` | |
| `purpose` | §2.1 |
| `owner_kind`, `owner_id` | `user`, `org`, or `platform` (empty id) |
| `storage_key` | `<visibility>/<purpose>/<yyyy>/<mm>/<id>`; no user data in keys |
| `content_type`, `size_bytes` | as signed |
| `status` | §3 |
| `sha256` | for generated documents |
| `variants` | jsonb `{ thumb, medium }` → storage keys (images) |
| `quality` | jsonb `{ width, height, sharpness }`: an image's measurements, recorded by `workers` with its variants for the listing checks (listing-extraction.md §6, R2-52) |
| `expires_at` | from the purpose's retention; null = kept |
| `created_by`, `created_at`, `updated_at` | |

### 2.1 Purposes

| Purpose | Types | Max | Visibility | Retention | Variants |
|---|---|---|---|---|---|
| `catalogue_image` | jpeg, png, webp | 10 MB | public | kept | thumb, medium |
| `product_texture` | jpeg, png, webp | 10 MB | public | kept | thumb, medium (room-visualiser.md V3: a tileable image of one repeat) |
| `site_photo` | jpeg, png, webp, heic | 15 MB | private | kept (project record) | thumb, medium |
| `attendance_photo` | jpeg, png, webp, heic | 15 MB | private | until the check-in's end (crew-attendance.md C5), at most 1,095 days | thumb, medium |
| `room_photo` | jpeg, png, webp, heic | 15 MB | private, **its owner alone** (no staff, organisation or service read) | **30 days** after upload (`privacy.retention.room_photos_days`) unless its room is saved to a board (own-photo-visualiser.md R1, R2) | thumb, medium |
| `proof_photo` | jpeg, png, webp, heic | 15 MB | private | kept | thumb, medium |
| `product_brochure` | pdf | 10 MB | private | **7 days** after upload (read once for an AI suggestion, listing-extraction.md §2) | — |
| `kyc_document` | pdf, jpeg, png | 10 MB | private | **30 days** after upload (purpose limitation; verification outcome kept, file not) | — |
| `voice_note` | webm, mp4, mpeg, ogg, wav audio | 10 MB | private | **7 days** after upload (an AI quote draft's voice note, ai-quote-drafts.md §2; uploaded and read by the organisation's members with `org:projects:quote`) | — |
| `quote_attachment` | pdf, jpeg, png, webp | 20 MB | private (the organisation's members with `org:projects:read`; the customer and Ops through Projects, projects.md §15) | kept (the project's record) | thumb, medium for images only; a PDF is ready at once (TP-11) |
| `attachment` | pdf, jpeg, png | 10 MB | private | kept | — |
| `generated_pdf` | pdf | 20 MB | private | kept (8 years for invoices, compliance §5.7) | — |

`generated_pdf` is never uploaded by clients; only the render job writes it.

**Uploaders and allowances (R1-52).** Each purpose names who may upload it (`uploaders` in `purposes.ts`): `catalogue_image` and `product_texture` staff with `catalogue:manage` only; `site_photo` a person for themselves, or staff with `projects:manage`; `room_photo` a person for themselves only; `proof_photo` an organisation (with `org:projects:manage` or `org:orders:manage`) or staff with `commerce:manage`; `portfolio_photo` and `kyc_document` an organisation with `org:network:manage`; `quote_attachment` an organisation with `org:projects:quote` or `org:projects:manage`; `attachment` a person or any member of an organisation. An organisation upload must be for the uploader's active organisation (`MEDIA_UPLOADER_NOT_ALLOWED` / `FORBIDDEN` otherwise). Each owner may sign 300 files and 2 GiB a rolling day (staff count one by one; `MEDIA_QUOTA_EXCEEDED`, 429), and each person 60 signings a minute.

An upload without a retention expires 14 days after it is signed unless a module takes it. Modules take files only through Media's lookups (`sitePhotosOf`, `customerFilesOf`, `quoteAttachmentsOf`, `proofPhotosOf`, `platformProofPhotosOf`, `inspectionPhotosOf`, `portfolioPhotosOf`, `sitePhotoVariantsOf`, `publicImages`, `publicTextures`, `urlsOf`; and, for a room photo, whose end the rooms set, `roomPhotos`, `roomPhotoLinks`, `keepRoomPhotos`), which clear that expiry before their final read; the sweep re-checks each row under a lock, so a file is never both taken and swept. A new module that stores media ids must take them through one of these.

## 3. State machine (`media_objects.status`)

| From | To | Trigger | Who |
|---|---|---|---|
| — | `pending` | `POST /v1/media/uploads` signs a PUT | the uploader |
| `pending` | `uploaded` | `POST /v1/media/:id/complete` after a HEAD check (I3) | the uploader |
| `uploaded` | `ready` | variants recorded, or immediately for types without variants | `workers` (`media:process`) |
| `uploaded` | `failed` | variants not recorded a day after the upload (R1-52) | core-api job |
| `failed` | `ready` | the variant job's retry lands late | `workers` |
| `pending` · `uploaded` · `ready` · `failed` | `deleted` | expiry sweep, or owner deletion | core-api job / owner |
| — | `rendering` → `ready` / `failed` | a document render request and its job | modules / `workers` |

A pending upload older than one hour is swept to `deleted`.

## 4. API

| Route | Auth | Purpose |
|---|---|---|
| `POST /v1/media/uploads` | authenticated (user, staff) | Body: purpose, content type, size, optional org. Returns the media id, a PUT URL (10 min) and the headers to send |
| `POST /v1/media/:id/complete` | the uploader | HEAD check and the file's first bytes against its type, then `uploaded`; publishes `media.object.uploaded.v1` |
| `GET /v1/media/:id` | owner, a member of the owning org, staff with `media:read`, or a service | Metadata plus signed GET URLs for the original and its variants (5 min); public objects return stable URLs. R1-52: an org's `generated_pdf` (its invoices) needs `org:money:read` and its `kyc_document` `org:network:manage` in the active org; staff need `network:manage` too for `kyc_document`; every staff read of a private file writes an audit row (`media.object.read`). Signed reads pin the content type; documents are served as downloads |
| `POST /internal/media/:id/variants` | service, `media:process` | `workers` records variants; status `ready` |
| `POST /internal/documents` | service, `media:render` | Request a PDF from HTML: returns the media id (`rendering`); publishes `media.document.requested.v1` |
| `POST /internal/documents/:id/rendered` | service, `media:process` | `workers` records the key, size and SHA-256; status `ready` |

The new permissions are `media:read` (staff: support, ops, finance), `media:process` (the workers client) and `media:render` (services that generate documents; core-api modules call the service directly).

How each app gets a file to its presigned PUT (R1-52):

| App | Path | Why |
|---|---|---|
| Pro | The phone PUTs to the bucket itself: Pro's `/api/uploads` (JSON) signs for the organisation, `/api/uploads/:id/complete` completes. Its CSP's `connect-src` allows `MEDIA_UPLOAD_ORIGIN` | Offline outbox; big photos never pass through Pro's server |
| Ops | The form posts the file to Ops' `/api/uploads`; Ops' server signs as the staff member, PUTs and completes | Ops' CSP keeps the browser on its own origin |
| web (customer) | Since APP-16, each claim or review photo is posted, one request per photo with the photo's own type as its body, to web's `/api/uploads`; web's server signs a `site_photo` as the customer, then reads exactly the stated bytes (at most 15 MB), PUTs and completes, and returns the media id the form submits. Server actions carry ids only and keep Next's 1 MB limit | Web's CSP keeps the browser on its own origin, so opening the bucket to it would need a new CSP origin, env and bucket CORS for the same result. The route refuses another `Origin` (403) and anything but a photo type (415, which no cross-site form can send) before the session is read, and a size over 15 MB or none (413, 411) before a byte is read; the PUT is signed before the body is read, so Media's type, size and allowance checks come first |

Showing a file: every app's CSP `img-src` allows `https:` and the origin Media's links are served from (`MEDIA_ORIGIN`; Pro uses `MEDIA_UPLOAD_ORIGIN`), which matters locally, where LocalStack serves plain http on `localhost:4566` and `pnpm db:reset` sets it; in AWS the links are https anyway.

In process, Catalogue (R1-05) calls `publicImages(ids)`: platform-owned `catalogue_image` objects with their stable public URLs once ready. Ids it does not return are not catalogue images and are refused on a product.

Projects and Commerce call `urlsOf(ids)` for the files their routes show one party about another (a customer's photos to invited vendors, a vendor's update and proof photos to the customer). A photo's link there is its `medium` variant, never the original with its EXIF location (I5, R1-52); documents have no variants and link to themselves. A purpose with variants makes them for its images only (`hasVariants`): a `quote_attachment` PDF is `ready` on completion and links to itself, its images to their `medium` variant.

TP-18 (projects.md §16): a project's files view lists media ids only and signs one link at a time, through `urlsOf`, after Projects checks the file is in the reader's list; a project never lists a `kyc_document`, and an invoice's `generated_pdf` only for its recipient with the money read permission (R1-52's rule).

TP-11 (projects.md §15): `customerFilesOf(userId, ids)` takes a person's own live `site_photo`s and `attachment` **PDFs** for a request (an `attachment` image has no EXIF-free variant, so it is not shown to vendors); `quoteAttachmentsOf(orgId, ids)` takes an organisation's own live `quote_attachment`s and returns each one's type, size and SHA-256, worked out from the stored bytes the first time and kept in `sha256`, so a contract's Annexure C names the exact file.

## 5. Events

| Event | Data | Consumer |
|---|---|---|
| `media.object.uploaded.v1` | mediaId, purpose, contentType | `workers`: makes image variants |
| `media.document.requested.v1` | mediaId | `workers`: renders the PDF |

Both carry ids only. Consumers are idempotent: re-recording the same variants or the same rendered document is a no-op.

## 6. Storage and providers

`MediaStore` is the interface (T7): `presignPut`, `head`, `peek` (a ranged read of the first bytes), `presignGet`, `publicUrl`, `put`, `get` and `delete`. `S3MediaStore` uses the AWS SDK and points at LocalStack locally. Tests use `MemoryMediaStore`, which keeps bytes in a map and uses fake URLs.

The image variants are 320 px and 1280 px wide WebP. `sharp` drops all metadata by default, which removes EXIF and GPS (I5). It refuses images over 50 megapixels from their header (R1-52), so a small file claiming huge dimensions cannot exhaust the worker; 48-megapixel phone photos fit. A rendered PDF's HTML (names, the site's address) is deleted once the PDF is recorded. PDFs are rendered with Playwright's Chromium (`playwright-core`) from self-contained HTML. Rendering blocks network requests, so a document cannot pull remote content.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The client never uploads after signing | Swept to `deleted` after an hour |
| The uploaded object differs from what was signed (size, type, first bytes) | `complete` refuses with `MEDIA_MISMATCH` and deletes the object |
| A variant or render job fails | The SQS retry and DLQ path from R0. An image still without variants a day later is marked `failed` (a late retry still records them); a render that keeps failing stays `rendering`, and the DLQ alarm fires |
| An upload no module takes | Swept to `deleted` 14 days after signing (R1-52) |
| An expired KYC object | The sweep deletes the S3 object and marks the row `deleted`; the row stays as the record |
| Duplicate `complete` or job delivery | Idempotent by status |

## 8. Tests

- **Unit:** purpose limits; key layout; access rules; the state machine.
- **Integration (Testcontainers Postgres plus `MemoryMediaStore`):** sign → upload → complete → read; mismatch refusal; the expiry sweep; variants and render callbacks.
- **Workers:** variant generation strips EXIF GPS (asserted on a fixture with GPS tags); the render job produces a PDF whose SHA-256 matches the record.
- **Local stack:** `pnpm smoke --env=local` uploads an image through LocalStack, waits for the variants, renders a PDF and checks its hash. `test/media-s3.test.ts` checks the S3 store against LocalStack when `MEDIA_S3_TEST_ENDPOINT` is set.
- **Deployment (owner):** `scripts/bundle.mjs` leaves `sharp` and `playwright-core` out of the workers bundle, so the workers image must install them, and Chromium, beside it.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Virus scanning of uploads | Not in R1: types are restricted, and nothing uploaded is executed or served as HTML. Revisit if a purpose accepts office documents |
| Q2 | HEIC from iPhones | Accepted for photos and converted to WebP variants; the original is kept |
