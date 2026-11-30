# Visual search — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-23: built against the defaults in §9 |
| **Plan task** | R2-12 |
| **Inputs** | R2 plan §6 row R2-12, U3, §4 (`services/search` + k-NN image vectors); PRD §5.1 (visual search from a photo); ADR-0024 U3; `search.md` (S1–S5, the index, its writes and the rebuild); `storefront-gaps.md` (G1–G3: offers in the index); `media.md` (`catalogue_image`, public URLs, variants, I5); `ai-gateway.md` (`@platform/ai`, providers with a deterministic mock, D24); `storefront.md` (the shop's pages, SF8); `security-and-load.md` (per-client limits) |
| **Deployable** | `packages/ai` (`@platform/ai/image-embeddings`: the `ImageEmbeddings` provider, its mock and a Bedrock adapter); `services/search` (vectors in the product index, the photo route); `apps/web` (`/search/photo` and its route handler). No core-api change, no migration |

---

## 1. Purpose and boundary

A shopper photographs a tile, a laminate or a tap (or picks a photo they have) and sees the products that look most like it, narrowed with the shop's usual filters. Every product's listing image has an **embedding**, a vector from an `ImageEmbeddings` provider, stored in the product's search document in an OpenSearch k-NN field. A query photo is embedded the same way, used for one k-NN query and dropped.

**Not here:** the catalogue's images and their variants (Media, `media.md`); deciding what is listed (Search's S1 and G2 apply unchanged); recommendations (`recommendations.md`); words and photo in one query (§9 Q8). Visual search is a lookup, not AI output in the sense of rule 6: nothing is drafted, stored or shown as written by a model, so the gateway's quotas, call log and kill switch (`ai-gateway.md`) do not apply; the provider lives beside the gateway's providers because it shares their pattern (an interface, a deterministic mock, a production adapter chosen by configuration).

| # | Invariant |
|---|---|
| V1 | A query photo lives only in memory, only for its request: never written to disk, a bucket, the index, a log, a trace or an analytics event. Search zeroes the buffer when the request ends and runs the image library with its cache off; web's route reads it into memory, forwards it and keeps nothing |
| V2 | A product's vector is computed only from the bytes of its listing image by the provider in force. The mock is a pure function of the decoded pixels, so a rebuild from zero reproduces every vector exactly (S3 extended to vectors) |
| V3 | A stored vector carries the media id and the model it came from. A catalogue write keeps it only while the document still shows that image and the provider's model is unchanged; a vector write lands only on a document that still shows the image it was computed from, and never on a tombstone |
| V4 | Photo results follow the listing rules: only offered products (G2), at or below a category when one is asked, every filter checked as for words (S4). Vectors never leave Search: hits carry the same fields as a word search |
| V5 | Search reads product images only under the media public base URL, at most 10 MB each, within 10 seconds; nothing else is fetched on behalf of a document |
| V6 | A failed vector never blocks indexing: the document and its offer facts are written, and the product is not found by photo until a later event or a rebuild computes it |

## 2. Data model (the index)

No table changes. The product index (`search.md` §2) gains three fields when the provider is on (`IMAGE_EMBEDDINGS_PROVIDER` is not `off`):

| Field | Mapping | From |
|---|---|---|
| `imageVector` | `knn_vector`, the provider's dimension (mock 128; Titan 256 by default), method `hnsw` on the `lucene` engine with `cosinesimil` (`m` 16, `ef_construction` 128) | the provider, from the document's `image` (its `medium` variant, else the original) |
| `imageVectorMedia` | keyword: the media id the vector was computed from (V3) | the document's `image.id` |
| `imageVectorModel` | keyword: the provider's model (`mock-colour-texture-v1`, `amazon.titan-embed-image-v1`) | the provider |

The index settings gain `index.knn: true`. With the provider off the index is made as before (no vector fields). A change of provider or dimension is a new index: **after deploying R2-12, or switching the provider, run a rebuild** (`search.md` §11). Until then the old index takes no vector writes (its mapping is strict; the writes fail as V6 allows) and a photo query answers 503 `PHOTO_SEARCH_UNAVAILABLE`.

**Writes** (all scripted bulk updates, as `search.md` §2):

- A catalogue write keeps the stored offer fields, as before, and keeps the three vector fields only when the stored `imageVectorMedia` equals the new document's `image.id` and `imageVectorModel` equals the model in force (V3); otherwise they are dropped.
- A vector write (no upsert) sets the three fields only when the stored document is not a tombstone and its `image.id` equals the media id the vector came from; anything else is a no-op. A product the index does not hold is skipped.

**The mock's vector** (`mock-colour-texture-v1`, 128 numbers): the image is decoded, auto-rotated, flattened on white and resized to 64 × 64; then

- 64: a colour histogram (4 levels each of red, green and blue), square-rooted;
- 48: the mean colour of each cell of a 4 × 4 grid (layout);
- 16: two gradient-orientation histograms (8 directions, magnitude-weighted) at 64 × 64 and 32 × 32 (texture).

Each block is centred on its mean and scaled to unit length (texture weighted 0.7), the whole is scaled to unit length and rounded to six decimals. A photo of the same product (re-encoded, resized) lands close; a different colour or pattern lands far. The production model replaces it with a learnt embedding behind the same interface.

## 3. State machines

None. A vector exists while its document shows the image it was computed from (V3).

## 4. API

| Route | Auth | What |
|---|---|---|
| `POST /v1/search/products/by-photo` (Search) | public, **30 a minute per client** (as other public writes) | Body: the photo itself, `content-type` `image/jpeg`, `image/png` or `image/webp`, 1 byte to **5 MB** (413 above, 415 another type). Query: the word search's parameters except `q` — `category`, `f.<key>`, `brand`, `minPrice`, `maxPrice`, `inStock`, `dispatchWithin`, `sort`, `page`, `size` — with the same rules (S4). Answers the word search's shape (`hits`, `total`, `facets`, `brands`, `price`, `inStock`, `ignored`). The results are the **100 most similar offered products** (in the category, when given), most similar first unless `sort` asks otherwise (`relevance` means similarity); the filters narrow those 100 and their counts follow the multi-select rule among them. 413 `PHOTO_TOO_LARGE` when its header says a side is over **2,048 px** (read before anything is decoded); 422 `PHOTO_UNREADABLE` when the bytes are not a readable JPEG, PNG or WebP; 503 `PHOTO_SEARCH_BUSY` when **three** photos are already being embedded in the process (turned away, not queued); 503 `PHOTO_SEARCH_UNAVAILABLE` when the provider is off or failing, or the index has no vector field or one of another length; any other refusal by OpenSearch is logged with its reasons and answered 500; 503 `SEARCH_UNAVAILABLE` as for words; 404 for an unknown category |
| `POST /api/search/photo` (web) | the site's own pages (Origin checked), no sign-in | The browser posts the photo here (its own type as the body), with the page's filters as the URL's query in the shop's form (`price=500-2000`, `f.finish=matt`, `brand=…`). Web's server rebuilds the request with the shop's own parsing (`searchRequest`), refuses another Origin (403), a type other than JPEG, PNG or WebP (415), no or a wrong length (411, 413 above 5 MB) before reading, reads exactly the stated bytes, forwards them with the visitor's address (`x-forwarded-for`, so Search's limit counts the visitor) and answers Search's result, checked with the page's schema, or `{ error }` (`PHOTO_UNREADABLE` 422, `RATE_LIMITED` 429, `PHOTO_SEARCH_UNAVAILABLE` 503) |

The public allow-list (`packages/contracts/public-operations.json`) gains `search POST /v1/search/products/by-photo`. No permission is added.

**The page** `/search/photo` ("Search by photo", linked from the search page): two buttons, **Take a photo** (a file input with `capture="environment"`, which opens the phone's camera app) and **Choose a photo**. Since R3-03 (`pwa.md` §6, A7) a third, **Use the camera here**, opens an in-page viewfinder (`getUserMedia`, the back camera) only when pressed; this page alone has `camera=(self)` in its `Permissions-Policy` (every other page of web keeps `camera=()`), and without the camera it falls back to the camera app. The browser decodes the photo, scales it to at most 1,024 px on its longer side and re-encodes it as JPEG (90%) before sending, so a 12-megapixel phone photo travels as a few hundred kilobytes and HEIC from an iPhone arrives as JPEG; the preview is that re-encoded image as a `data:` URL (web's CSP allows `data:` images, not `blob:`). The 48 most alike show as the shop's cards (Search's largest page; no paging, §9 Q9) with a filter panel (price bands, in stock, ships within, brand; the category's facets when a category is chosen) and an order choice; changing a filter re-sends the same photo, held in the page's memory only. A status line announces "Finding similar products…" and the count; errors are said in words; the controls are labelled buttons reachable by keyboard. A note says the photo is used only for this search and not kept.

## 5. Flows

**Indexing (V2, V3, V6).** After the indexer writes a page of documents and their offer facts (`search.md` §5), it reads, for each index taking writes (the live one and, during a rebuild, `products_next`), the stored `image.id`, `imageVectorMedia` and `imageVectorModel` of those products (`_mget`). A product whose stored document shows its image without a vector of that image and model needs one: the image is read (`medium`, else the original URL; V5), embedded (four at a time) and written to each index that lacks it. A product whose image did not change keeps its vector through the catalogue write and costs nothing. A product event at a version the index already holds (S2's stale path) also checks this, so a vector that failed earlier is computed on the product's next event at any version.

**Rebuild (S3).** The rebuild's fill does the same for each page against `products_next`, after the offer facts, so the new index has every vector before the swap. Vectors are recomputed, not copied from the old index: with the mock they come out identical; with a production model it costs one embedding call per product image per rebuild (§9 Q7).

**A photo query (V1, V4).** Search's route reads the body into one buffer (its parser caps it at 5 MB), checks the first bytes are a JPEG, PNG or WebP, embeds it, zeroes the buffer in a `finally`, then sends one k-NN query: `knn` on `imageVector` with `k` 100 and a filter of `offered`, the category and `imageVectorModel` (the model in force, so a half-migrated index never mixes models), the shop's filters as the `post_filter` and the same aggregations as a word search. Hits and counts come back in the word search's shape.

## 6. Calls to other modules and providers

- **`ImageEmbeddings`** (`@platform/ai/image-embeddings`): `embed({ bytes, mediaType }) → number[]` of the provider's `dimension`, unit length; `name`, `model`. Implementations:
  - `mockImageEmbeddings()`: §2's colour and texture features, through `sharp` (decoded in memory; `limitInputPixels` 50 megapixels, as Media's variants; `sharp.cache(false)`). Local and CI, and the default wherever a key is not configured.
  - `bedrockImageEmbeddings({ region, model, dimension })`: Amazon Titan Multimodal Embeddings G1 (`amazon.titan-embed-image-v1`) through `@aws-sdk/client-bedrock-runtime` `InvokeModel` in `ap-south-1` (D24: data stays in India), `{ inputImage, embeddingConfig: { outputEmbeddingLength } }`. The image is first re-encoded to JPEG at most 1,024 px (Titan takes JPEG and PNG only; catalogue variants are WebP). The answer is checked (length, finite numbers) and scaled to unit length. 10-second timeout, one retry. Unused locally.
  - Both refuse anything that is not a JPEG, PNG or WebP by its first bytes (`ImageUnreadable`).
- **Media's public images**: Search reads the documents' image URLs over HTTPS (locally LocalStack) under `MEDIA_PUBLIC_BASE_URL` only (V5).
- **Configuration** (`services/search/src/config.ts`): `IMAGE_EMBEDDINGS_PROVIDER` `off` (default) · `mock` (refused in production) · `bedrock`; `IMAGE_EMBEDDINGS_MODEL` (default `amazon.titan-embed-image-v1`), `IMAGE_EMBEDDINGS_DIMENSION` (256, 384 or 1024; default 256), `IMAGE_EMBEDDINGS_REGION` (default `ap-south-1`); `MEDIA_PUBLIC_BASE_URL`, required unless the provider is off. `pnpm db:reset` sets the mock and LocalStack's bucket URL.
- **Owner:** Bedrock model access to Titan Multimodal Embeddings G1 in ap-south-1; `bedrock:InvokeModel` on it for Search's task role; `IMAGE_EMBEDDINGS_PROVIDER=bedrock` and `MEDIA_PUBLIC_BASE_URL` (the CDN's catalogue origin) in Search's task definition; the domain's k-NN plugin (on by default for Amazon OpenSearch Service); the Search image installs `sharp` beside its bundle, as the workers image does (`scripts/bundle.mjs`, media.md §8); a rebuild after the deploy.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A product image cannot be read (404, timeout, over 10 MB, not an image) or the provider fails while indexing | V6: logged as a warning with the product id, the event succeeds, the product has no vector until its next event or a rebuild |
| An index made before R2-12 (the live one during the first rebuild after the deploy) | Skipped, not failed: Search looks up once per index name whether its mapping has `imageVector`, writes vectors only to the ones that do (`products_next` during the rebuild) and computes nothing for the others; a rebuild makes the new mapping |
| The provider is off | No vectors are computed; the index has no vector fields; the photo route answers 503 `PHOTO_SEARCH_UNAVAILABLE` and web says "Search by photo is unavailable just now" |
| The provider fails or times out on a query photo | 503 `PHOTO_SEARCH_UNAVAILABLE`; the photo is dropped as always |
| A visitor sends a non-image, a renamed file, a decompression bomb or an SVG | Refused by its first bytes or by the 50-megapixel header check before decoding: 422 `PHOTO_UNREADABLE`; nothing is kept |
| A visitor sends very many photos | 30 a minute per client (429 `RATE_LIMITED`); a photo over 2,048 px on a side is refused from its header (413), so a decode stays under about 4 megapixels; at most three are embedded at once per process, the rest answer 503 `PHOTO_SEARCH_BUSY` at once; each request holds at most 5 MB |
| The provider or its dimension changes without a rebuild | Queries filter on the model in force, so old vectors never answer; a dimension the mapping refuses answers 503 until the rebuild |
| A product's image changes | The catalogue write drops the old vector (V3); the indexer computes the new one in the same pass |
| An event and a rebuild race | As for documents (S3): the indexer writes vectors to both indexes; the rebuild's own vector writes are conditional on the image (V3) |

## 8. Tests

- **`packages/ai`** (`test/image-embeddings.test.ts`): the mock is deterministic (the same bytes twice, and a re-encoded copy, give the same or a near vector), an image is most similar to itself, a different colour and a different pattern land far, the vector is unit length with 128 entries; JPEG, PNG and WebP decode, anything else (text, SVG, truncated bytes) is `ImageUnreadable`, an image over 50 megapixels by its header is refused; the Bedrock adapter sends Titan's body with the re-encoded JPEG and the configured length, checks and normalises the answer, refuses a wrong length, and maps a decode failure before any call.
- **`services/search`** against the run's OpenSearch container (`test/visual-search.test.ts`): the mapping has the k-NN field; a product's own photo (its image re-encoded, as a phone would send it) ranks it first among products of other colours and patterns; filters, category and sort apply and the counts follow the multi-select rule; a product nobody offers is never found; a rebuild from zero reproduces every vector exactly, and a second search over a fresh alias computes the same ones; a catalogue write keeps the vector while the image is unchanged and drops it when the image changes, and the new one is computed; a vector write to a document that shows another image is a no-op; an image that cannot be read leaves the document listed and without a vector, and the next event computes it; **the query photo is gone after the request**: the buffer the provider received is all zeros, OpenSearch saw only the `_search` call, no file appeared in the temporary directory, and the response carries no vector; 413, 415, 422, 429, and 503 with the provider off; a photo over 2,048 px refused from its header with nothing decoded; a fourth photo at once turned away as busy; an index of another vector length 503 and any other refusal 500, both logged; the first rebuild after the deploy skipping the old index while the new one gets every vector.
- **`apps/web`** (`test/photo-search.test.tsx`): the scaled size keeps the aspect and never enlarges, the query the page sends and the route forwards (the shop's parsing; words dropped), the answer parsed or turned into an error code, and the error messages; the page's first render.
- **Playwright** (`apps/web/e2e/photo-search.spec.ts`, the plan's verify): three tiles with distinct photos, offered by the smoke seller; a visitor chooses one tile's photo on `/search/photo` and that tile is the first result; a filter keeps it; axe finds no serious violation. **p95:** after five warm-up queries, 50 photo queries to Search on the seeded catalogue answer with a p95 under 300 ms (each from its own address, so the per-client limit is not what is measured). `pnpm --filter @svc/search bench:photo` runs the same measurement against a running Search on any catalogue.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Where vectors are computed. The plan's row says workers | **In Search's indexer**, which already reads every document and is the only writer of the index: the query photo must be embedded by Search anyway (the same provider in the same process), a rebuild must recompute vectors from the catalogue like every other field (S3), and a worker would need a new queue and an internal write route into Search for the same result. `services/workers` is unchanged |
| Q2 | Which images get a vector | **The listing image** (the first ready catalogue image, the one the card shows), one per product. Gallery images would need nested vectors; added if search logs show photos of details failing |
| Q3 | The production model | **Amazon Titan Multimodal Embeddings G1 on Bedrock in ap-south-1, 256 dimensions** (data stays in India, IAM, no new contract, as D24). **Owner to confirm** model access and the dimension; another provider is a new adapter behind the same interface |
| Q4 | How many similar products a photo returns | **The 100 most similar** offered products; filters narrow those, so a narrow filter can show few. No similarity threshold: the closest are shown even when none is close |
| Q5 | Photo limits | **JPEG, PNG or WebP up to 5 MB**, re-encoded by the browser to at most 1,024 px; 30 queries a minute per visitor |
| Q6 | Whether a vector failure should retry the event | **No** (V6): a broken image would otherwise send a whole category's event to the dead-letter queue. The product's next event, at any version, or a rebuild computes it |
| Q7 | Rebuild cost with a paid model | **Recompute every vector** (about 50,000 Titan calls for 50,000 products, a few dollars). Copying vectors from the live index by media id and model is the change to make if rebuilds become frequent |
| Q8 | Words and a photo together | **Not in R2-12**: the photo route ignores `q`. A hybrid score can follow once there is a real model to tune against |
| Q9 | Paging photo results | **None**: the page shows the 48 most alike of the 100 Search ranks; a filter narrows them. Paging would re-send the photo per page for little gain |

## 10. Follow-ups (from the review, 2026-10-23)

- **A model change needs a rebuild.** The indexer's repair of a missing vector (§5) compares the stored media id only, not the model; vectors of an older model are replaced by the rebuild a provider change needs anyway (§2), and until then queries never use them (they filter on the model in force).
- **Search's image must ship `sharp`** beside its bundle, as the workers image does (media.md §8); `scripts/bundle.mjs` has no `search` target yet (owner, §6).
- **An edge throttle for `/api/search/photo`.** Search limits 30 a minute per visitor by the address web forwards; a WAF or CloudFront rate rule on web's route would stop a flood before it reaches web's servers (owner, with the R1 WAF rules).
- **OpenSearch slow logs may hold query vectors.** A k-NN query logged by the domain's search slow log carries the photo's vector (not the photo). Keep the slow log off for the product index, or its threshold above the query timeout, and its retention short (owner, with the domain's log settings).
