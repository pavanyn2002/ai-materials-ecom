# Search — design

| | |
|---|---|
| **Status** | v1.2, 2026-10-23: image vectors and search by photo (R2-12, `visual-search.md`), §12. v1.1, 2026-10-18: offers in search (R2-04, `storefront-gaps.md`), built locally; §11 lists what changed. v1.0, 2026-10-17: built locally. The AWS domain, SigV4 signing and the AWS event routes are the owner's (§6, §10). §10 lists where the build departs from draft v0.1 |
| **Plan task** | R1-06, R2-04 |
| **Inputs** | PRD §5 (fast search with typo tolerance, synonyms such as "ply" = plywood, filters for size, finish, price, brand, colour, room, stock and delivery date), §11 (search p95 < 200 ms), the service list ("`search`: indexer and query API, rebuildable from events"); `catalogue.md` §2 (attributes marked `facet`), §5 (events, `version`); ADR-0001 (stack), ADR-0019 (Amazon OpenSearch Service) |
| **Deployable** | `services/search` (query API and indexer, one service); core-api modules `catalogue` (an internal export for the indexer) and `commerce` (offer facts and `commerce.offer.changed.v1`, R2-04); a local OpenSearch container (`opensearchproject/opensearch:3.9.0`, compose profile `search`) |

---

## 1. Purpose and boundary

Search answers the storefront's product search: words with typos and synonyms, filtered by a category's facets, by brand, and by the product's offer (price, stock, days to dispatch), with counts for each value, and sorted by relevance, newness, price or dispatch. It holds no data of its own beyond an index that it can rebuild from the catalogue and Commerce at any time.

**Not here:** the storefront's search page and its suggestions UI (R1-16); people, orders and projects in Ops' global search (R1-48 adds products to it from core-api's admin product search, which also finds drafts, not from this API); delivery dates, which depend on the address and are shown on the product page and in the cart, and prices per trade tier (the listing shows the public price; the cart prices the buyer). R1 deferred price and stock until offers existed; R2-04 indexes them (`storefront-gaps.md` G1–G3): a listed product's price, stock and dispatch days are its buy-box winner's, and a product nobody offers is not listed.

| # | Invariant |
|---|---|
| S1 | Only `active` products in `active` categories (and under active ancestors) are found, and of those only the ones someone offers (`offered`, G2). A product archived or moved out of sale leaves the index on its next event; a category archived takes its products with it on its event |
| S2 | An older event never overwrites a newer document: every write is a script that compares the product's catalogue `version` with the stored one, so replays and out-of-order delivery change nothing. Events replace a document at the same version too (a re-read refreshes category data); a removal leaves a tombstone at its version, so a document of an older version read before it cannot bring the product back (one of the same version can, as with R1's `external_gte`: a same-version re-read racing a category archive may overwrite the tombstone until the next event). Offer facts are ordered the same way by `offersAt` (G3) |
| S3 | A rebuild from zero gives the same documents and versions as the incremental index, also when the catalogue changes while it runs |
| S4 | A query never fails because of what a visitor typed: the words go to OpenSearch only as the text of match queries, never as query syntax, and filters apply only with a category's own facet keys and allowed values; anything else is left out and named in `ignored` |
| S5 | No personal data: the index holds catalogue data only |

## 2. Data model (the index)

One alias, `products`, points at a versioned index (`products-<n>`); a rebuild writes a new index and swaps the alias in one step (§5). While a rebuild runs, a second alias, `products_next`, points at the index being built. Writes name aliases only (`require_alias`), so a write that races a rebuild's clean-up can never create a stray index.

| Field | Mapping | From |
|---|---|---|
| `id`, `slug` | keyword | product |
| `version` | long | product: the catalogue version every write compares (S2) |
| `title` | text (`product_text`, synonyms at search time) and a `keyword` subfield | product |
| `brand` | text and keyword | product |
| `description` | text, lower weight | product |
| `categoryId`, `categoryPath` (ids, root first), `categoryNames` | keyword, keyword, text | the category and its ancestors |
| `category` | not indexed: `{ id, slug, name }` for the hit | the product's category |
| `matchText` | text: `title`, `brand` and `categoryNames` copied together, so one query's words may span them | |
| `facets.<key>` | keyword, per attribute marked `facet`, product and variant level, every active variant's value; enums as given, booleans as `true`/`false`, numbers in decimal text (`18`, `0.5`) | product and variants |
| `skus` | keyword | active variants |
| `image` | not indexed: `{ id, url, thumb, medium }` | the first ready catalogue image |
| `publishedAt` | date | product |
| `offered` | boolean: someone offers the product; queries list only these (G2) | Commerce's offer facts |
| `price` | long, paise: the cheapest variant's buy-box winner's unit price with GST for the launch city (G1); the source keeps Commerce's decimal text; null when not offered | Commerce's offer facts |
| `inStock`, `dispatchDays` | boolean, integer (null when not offered): the winner's | Commerce's offer facts |
| `offersAt` | date (epoch milliseconds): when Commerce computed the facts; an older fact never replaces a newer one (G3) | Commerce's offer facts |
| `removed` | boolean: a tombstone `{ id, version, removed: true }` left by a removal (S2); never listed, dropped by the next rebuild | |

The mapping is `strict` except under `facets`, where a dynamic template makes every key a keyword. R2-04 dropped the reserved `deliveryBy` (delivery dates are per address) and added the offer fields and `removed`: an index made before it cannot take the new writes, so a rebuild follows the deploy (§11).

**Writes.** Every write is a painless script in a bulk `update`, which OpenSearch applies to the stored document atomically (retried on a concurrent write), so two orders hold at once:

- A catalogue document (scripted upsert) replaces the stored one unless that holds a newer `version` (a rebuild's fill: the same or newer), and keeps the stored offer fields.
- A removal (scripted upsert) leaves a tombstone at its version unless the stored document is newer; a product the catalogue does not know at all is simply deleted.
- Offer facts (no upsert) change only the offer fields, only when the stored `offersAt` is older or missing, never on a tombstone; a product the index does not hold is skipped.

The document's `_version` is OpenSearch's own write counter and means nothing to search; R1's external versioning could not stay, as a scripted update always advances it.

The `product_text` analyser: standard tokens, lowercase, ASCII folding; its search-time twin adds a `synonym_graph` filter from `services/search/src/synonyms.ts` (Solr format: `ply, plywood`; `wp => waterproof`), reviewed in code like any other change. Synonyms live in the index settings, so a change takes effect with the next rebuild.

## 3. State machines

None. A document exists while its product is findable (S1), and is listed while it is also offered (G2); a tombstone stands in for a removed one until the next rebuild.

## 4. API

| Route | Auth | What |
|---|---|---|
| `GET /v1/search/products` | public, 240 a minute per client | `q` (at most 100 characters), `category` (slug; the results at or below it, and that category's facets, its own and inherited), `f.<key>=<value>` (repeatable: values of one key widen, keys narrow), `brand` (repeatable), `minPrice` (paise, inclusive), `maxPrice` (paise, **exclusive**), `inStock=true`, `dispatchWithin` (days: 1, 3 or 7), `sort` (`relevance`, the default with words; `newest`, the default without; `price_asc`, `price_desc`, `dispatch`), `page` (at most 100), `size` (at most 48, default 24). Only offered products are listed (G2). Answers `hits` (id, slug, title, brand, image, category, `price` in paise as text or null, `inStock`, `dispatchDays` or null), `total`, `facets` (the category's, in its order, each value with its count and `selected`), `brands` (with counts), `price` (the fixed bands `{ from, to, count }` in paise: ₹0–500, 500–2,000, 2,000–10,000, 10,000–50,000 and 50,000+, `from` inclusive, `to` exclusive and null for the top band), `inStock` (how many are in stock) and `ignored` (the `key=value` filters left out). A repeated offer parameter (`minPrice`, `maxPrice`, `inStock`, `dispatchWithin`, `sort`) takes its first value; the repeats are named in `ignored`. Each facet, the bands and the in-stock count count with every other filter applied but not their own, so a visitor can switch values; a band's `from` and `to` sent as `minPrice` and `maxPrice` select exactly the products it counted. Without a category there are no attribute facets, and `f.*` is ignored. An unknown or archived category is 404 |
| `POST /internal/search/rebuild` | service, `search:rebuild` (or the `pnpm --filter @svc/search rebuild` command) | Builds a new index from core-api's export and Commerce's offer facts, swaps the alias, deletes the old index and any half-built one; answers `{ index, documents, removedIndexes }`. One at a time per process: 409 `REBUILD_RUNNING` |
| `GET /internal/catalogue/search-documents` (core-api) | service, `catalogue:export` | Search documents for findable products, by `ids` (comma-separated, at most 200) or a page (`after`, `limit` ≤ 200, optionally `categoryId`: at or below that category). Answers `{ documents, gone, next }`: each document with its `version`; `gone` lists asked-for ids that are not findable, with their version now (null when unknown) |
| `GET /internal/commerce/offer-facts` (core-api, R2-04) | service, `catalogue:export` | Offer facts by `productIds` (comma-separated, at most 100): `{ facts: [{ productId, offered, pricePaise, inStock, dispatchDays, at }] }`; a product unknown to Commerce comes back not offered. Search checks the answer's shape before using it |

**Matching.** A hit's words must all match when there are one or two, three of four and so on (`minimum_should_match: 2<75%`), in `matchText` (with typos) or in the description (without). Typos: `fuzziness: AUTO:4,6` on title, brand and category names, so no edits on words of three letters or fewer, one up to five letters, two beyond; terms with synonyms are matched exactly (OpenSearch does not fuzz synonym expansions). Ranking: title (×3, and ×2 more for the words as a phrase), then brand (×2) and category names (×1.5), then description (×0.5); a SKU typed exactly (case-insensitive) scores 1,000 and comes first. Ties, and searches without words, go newest first.

**Offer filters and sorts (S4).** `minPrice` and `maxPrice` must be whole paise (up to 15 digits), `inStock` `true` (or `false`, the same as leaving it out), `dispatchWithin` 1, 3 or 7 (at most that many days; a product without dispatch days is left out), `sort` one of the five; anything else is left out and named in `ignored` (`minPrice=abc`). `relevance` without words is `newest`. The price sorts and `dispatch` put products without the value last, then break ties as before: relevance with words, newest, id.

**The category's facets** come from core-api's public tree (`GET /v1/catalogue/categories`, the live tree with each category's facet attributes), read at most once a minute and again right after a category event. When a refresh fails the last tree is kept (retried after 5 s); with no tree at all a category search answers 503.

New permissions: `catalogue:export`, `search:rebuild`. The public routes (`/v1/search/products`, `/v1/health`) are on `packages/contracts/public-operations.json`. Search's client at Identity is `search` (`sessions:introspect`, `catalogue:export`).

## 5. Events

Consumed from the `search-events` queue (dead-letter after five receives):

- `catalogue.product.changed.v1`: when the index already holds the event's version or a newer one, as a tombstone or with offer facts, nothing happens, not even a read (S2). When it holds that version without facts (Commerce did not answer when it was written), only the facts are read and written. Otherwise the product is re-read from the export and written at its version, or left as a tombstone at its version when it is not findable; then its offer facts are read and written (below).
- `catalogue.category.changed.v1`: the tree is read again, then every findable product at or below the category is re-read and written, and the products the index still holds under the category but the export no longer lists there are re-read by id (written where they now are, or removed); their offer facts follow, as for a product.
- `commerce.offer.changed.v1` (R2-04, `{ productId }`): the product's facts are read from Commerce now and written over the offer fields only where the stored `offersAt` is older or missing (G3). A product the index does not hold is skipped (outcome `ignored`): its own indexing reads the facts. Facts no newer than the stored ones, or a tombstone, change nothing (`stale`). When Commerce does not answer the event fails, so the queue retries it.

**Offer facts after a document.** A catalogue write keeps the stored offer fields; the facts for the written products are read from Commerce after the documents are written, in calls of at most 100, and written with the offer script. Reading them after the write closes a race: an offer event that found a document missing (in the live index or the one being built) and skipped it read its facts before this read. When Commerce does not answer, the documents stay written, keeping their stored offer fields (a new product, or one restored from a tombstone, has none, so it is not listed), and the catalogue event fails so the queue retries it (`storefront-gaps.md` §5): a category event's retry redoes its pages; a product event's retry finds its version held without facts and reads only the facts. A product that already had facts keeps them, and its retry is stale; its next offer event refreshes them.

Locally `scripts/db-reset.ts` routes `catalogue.` and `commerce.offer.` to the queue (and ElasticMQ's `infra/local/elasticmq.conf` declares it); in AWS the routes are the owner's (core-api's `EVENT_ROUTES` in Terraform, `storefront-gaps.md` Q2). Nothing is published.

**The rebuild (S3).** It names the next index `products-<n+1>`, deletes any index not behind the alias (a failed rebuild's), creates the new one and points `products_next` at it. It then pages through the export, writing each page with the rule "newer only", so it never replaces what the indexer wrote meanwhile at the same or a newer version, then reading that page's offer facts and writing them (a Commerce failure fails the rebuild, leaving the alias where it was). The indexer writes to both aliases while `products_next` exists; an event's document is read before the aliases are looked up, so a change the indexer wrote only to the old index was committed before the rebuild started reading. Finally one `_aliases` call moves `products` to the new index and drops `products_next`, and the old index is deleted.

## 6. Calls to other modules and providers

- core-api's search export (above), with the search service's client token, and its public category tree.
- Commerce's offer facts (core-api, above), with the same client and token. `coreApiSource` calls it through the generated client (`offerFacts`) and checks the values (paise text, the timestamp) with its own schema before they reach the index.
- OpenSearch over its REST API (`fetch`, no client library): the local container (`opensearchproject/opensearch:3.9.0`, single node, security plugin off, a 512 MB heap, port `${SEARCH_PORT:-9200}`, compose profile `search`) and, in AWS, the managed domain over HTTPS with SigV4 (owner). `createOpenSearch` takes a `sign` function that receives each request (method, URL, headers, body) and returns it signed: the owner supplies one built on `@aws-sdk/signature-v4` (service `es`) and passes it in `src/server.ts` and `src/rebuild.ts`. `loadConfig` refuses a non-HTTPS `OPENSEARCH_URL` in production.

## 7. Failure modes

| Case | Result |
|---|---|
| OpenSearch is down, overloaded (429) or failing (5xx), or the index does not exist yet | Search answers 503 `SEARCH_UNAVAILABLE`. The service starts anyway. The indexer stops receiving until OpenSearch answers, so messages wait on the queue instead of using up their receives; it creates the index on first contact |
| core-api is down when an event arrives | The message returns to the queue and retries; after five receives it goes to its dead-letter queue, and a rebuild repairs anything missed. Category searches keep the last tree |
| An event arrives twice or late | S2: the older version is skipped, and the write script refuses an older document; a tombstone refuses a strictly older one read before the removal (a same-version re-read racing a category archive can still overwrite it, as before R2-04) |
| Commerce cannot answer for offer facts | An offer event is retried from the queue. A catalogue event writes its documents (keeping their stored offer fields) and is retried: a category event redoes its pages, a product event without facts reads only the facts, so a new or restored product is listed once Commerce answers. A rebuild fails |
| An offer event arrives before its product is indexed | Skipped; the product's own indexing reads the facts |
| Two offer events race, or an offer event races a catalogue write | The newer `offersAt` wins (G3): the offer script compares it in the stored document |
| A category's facet set changes | The category event re-reads the tree and re-indexes its products; a rebuild repairs anything else |
| A rebuild fails midway | The alias still points at the old index; the half-built index keeps taking the indexer's writes until the next rebuild deletes it |
| Two rebuilds at once | In one process the second is refused (409). Across processes the later one deletes the earlier one's index as a leftover, and the earlier one then fails; the alias always points at a complete index |
| Two instances create the first index at once | The second sees `resource_already_exists` and aliases the same index |
| An image becomes ready after the product was saved | Media publishes no catalogue event, so the document shows no image until the product's next change or a rebuild |
| `pnpm db:reset` | Drops the local `products-*` indexes when OpenSearch is up; the service creates an empty index on its next check |

## 8. Tests

Against one OpenSearch container per test run (`startOpenSearch()` in `@platform/testing`, 256 MB heap), shared by the test files through aliases of their own (`services/search/test`):

- `search.test.ts`: synonyms ("ply" finds plywood, "lam" laminates, "wp plywood" the waterproof board), typos ("plywod", "lamnate", "venner"; none on "oaj"), words across title, brand and category, ranking, a SKU typed exactly first, query syntax typed by a visitor (`title:*`, `*:*`, quotes, brackets, `AND (`, JSON, regex, control characters) treated as words (S4), facets and their counts (own and inherited, multi-select counting), the category's facets only with unknown keys and values ignored (S4), brand filters, paging, 404 for an unknown category, 503 before the index exists.
- `indexer.test.ts`: archiving and unpublishing remove a product and republishing restores it (S1); a category renamed, archived under an ancestor, restored, and given new facets; a product moved out of a category; out-of-order and repeated events, and the index refusing an older document and an older document after a delete (S2); a rebuild equal to the incremental index (233 products after updates, an archive, a rename and new products), a rebuild during which products change and are archived, a failed rebuild's leftover deleted by the next, one rebuild at a time, and the route's permission (S3).
- `unavailable.test.ts`: 503 when OpenSearch is unreachable or answers 429/5xx, the indexer failing the message so it stays queued, the queue loop receiving nothing while OpenSearch is down, the request signer seam, the category tree through a core-api outage, the core-api adapter over the generated client (offer facts included: the token, the ids, a malformed answer and an error refused), and the configuration.
- `offers.test.ts` (R2-04): only offered products listed, and one following its offer events on and off sale (G2); the hits' price, stock and dispatch days (G1); `minPrice` inclusive and `maxPrice` exclusive, `inStock`, `dispatchWithin` and their combinations with words; repeated offer parameters (the first applies, the rest named); each sort, products without a price last and ties newest first; the price bands and in-stock count under the multi-select rule (a band's ends select exactly what it counted); invalid values ignored and named (S4).
- `offer-indexing.test.ts` (R2-04): the mapping (offer fields, no `deliveryBy`); a document merged with its facts; an offer event changing only the offer fields and leaving the catalogue version to the product's event; older facts refused whether written directly, by a late offer event or by a catalogue write (G3); products not indexed and tombstones skipped; Commerce failing an offer event; a product event failing after its document is written, a new or restored product listed by its retry (which reads only the facts) and a product that already had facts kept and its retry stale; a category event failing and its retry listing its products; a rebuild reading facts at most 100 at a time and keeping an offer change made while it ran, and failing when Commerce cannot answer.

core-api: `catalogue-search-export.test.ts` covers the export's documents (category path and names, facet values from the product and active variants only, SKUs, the first ready image, the version), `gone` for drafts, archived and unknown ids, paging and the category filter, the limits, and the permission (service clients with `catalogue:export` only).

**The benchmark** (`pnpm --filter @svc/search bench`, the plan's verify): 5,000 synthetic products in six categories loaded through a rebuild, then 300 searches of each kind through the HTTP route. 2026-10-17, local container with a 512 MB heap on the shared development machine: p95 words 25.9 ms, typos 16.9 ms, synonyms 15.8 ms, facets 12.1 ms, exact SKU 8.0 ms, against the 200 ms budget. It is also covered by the k6 test's search class once the storefront calls it.

The local smoke run (`pnpm smoke`) finds the product it publishes by searching "bwp marine plywod" in its category, when the `search` profile is running; otherwise it prints that it skipped.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | The synonym list | A starter list from the catalogue's categories (ply/plywood, wp/waterproof, tiles/tile, laminate/lam, cement/opc) that Ops extend by code review |
| Q2 | Whether search shows products no seller offers yet | Decided in R2-04: only products with an offer on sale (G2); their pages still open by link |
| Q3 | Hindi and Kannada words | Not in R1; transliterated synonyms can join the list |
| Q4 | Stemming (plurals) | Not added: fuzziness already reaches most plurals ("tiles", "panels"); a light English stemmer can join the analyser with a rebuild if search logs show the need |

## 10. Changes from draft v0.1

- Facet values are all keywords, numbers in decimal text, rather than doubles: an attribute key may be a number in one category and an option in another, which a typed mapping would refuse. Ranges can add a typed field when the price facet arrives.
- The document's image is `{ id, url, thumb, medium }` (the catalogue's image shape) rather than one `imageUrl`, so cards can use the thumbnail; the hit's category is `{ id, slug, name }`. A `matchText` field lets one query's words span title, brand and category names.
- Brand is a filter of its own (`brand=`, with `brands` counts), as the PRD lists brand among the filters and it is a product field rather than a category attribute.
- Unknown filter keys and values are ignored and named in `ignored`, not refused, so an old link never fails; an unknown category is 404.
- The export also filters by `categoryId` (the category event needs every product below a category) and answers `gone` with versions, so deletes carry the version too.
- The category tree (slugs and facet definitions) is read from core-api's public tree route rather than from the export.
- Rebuild writes use `external` rather than `external_gte`, and the indexer writes to the index being built through a second alias, so S3 holds while the catalogue changes.
- The indexer stops receiving while OpenSearch is down, so messages are not used up into the dead-letter queue.

## 11. Changes in R2-04

Offers in search, as `storefront-gaps.md` designs them (G1–G3, §3, §5):

- **Index:** `offered`, `price`, `inStock`, `dispatchDays`, `offersAt` from Commerce's offer facts; `deliveryBy` dropped; `removed` for tombstones (§2). A new index version: **after deploying, run a rebuild** (`pnpm --filter @svc/search rebuild`, or `POST /internal/search/rebuild`). Until it runs the old index refuses the new writes (its mapping is strict) and lists nothing (no document is `offered`), so the indexer's messages retry meanwhile. Locally `pnpm db:reset` drops the index and the service creates the new one.
- **Writes:** scripted updates instead of external versions (§2). An offer write must change a document without moving the catalogue version, and a scripted update always advances OpenSearch's `_version`, which would have made later catalogue events look stale; so the catalogue version moved into the scripts (the `version` field), removals became tombstones, and both orders (S2 by `version`, G3 by `offersAt`) are checked in the stored document. S2 and S3 hold as before; the `_version` no longer equals the catalogue version.
- **Indexing:** the offer event (§5); a catalogue write followed by its products' facts, read after the write rather than merged into it beforehand, so an offer event skipped for a missing document can never leave older facts behind; a catalogue event failing (for a retry) when Commerce does not answer, its product event's retry reading only the facts when the document has none; the rebuild reading each page's facts.
- **Query:** every query filters `offered: true`; `minPrice`, `maxPrice` (exclusive, so a band's `to` sent as `maxPrice` selects exactly that band), `inStock`, `dispatchWithin`, `sort`; hits carry `price`, `inStock`, `dispatchDays`; `price` bands and an `inStock` count beside `brands` (§4).

## 12. Changes in R2-12

Search by photo, as `visual-search.md` designs it (V1–V6):

- **Index:** with `IMAGE_EMBEDDINGS_PROVIDER` on, `imageVector` (a `knn_vector`, HNSW on Lucene, cosine), `imageVectorMedia` and `imageVectorModel`, and `index.knn: true`. **After deploying, run a rebuild**, as for §11; until then the old index takes no vector writes (they are logged, never failing an event) and photo searches answer 503.
- **Writes:** a catalogue write keeps the stored vector while the document's image and the model are unchanged; a scripted vector write lands only on a live document still showing the image it came from.
- **Indexing:** after a page's documents and offer facts, the products whose stored document lacks a vector of its image are given one (the `medium` variant read from `MEDIA_PUBLIC_BASE_URL` only); a product event at a version already held computes a vector that failed before. The rebuild computes every vector for the new index.
- **Query:** `POST /v1/search/products/by-photo` (public, 30 a minute per client): the photo is the body, the word search's filters the query; a k-NN query over the offered products replaces the words, with the same post-filter, counts and sorts.

## 13. Changes in R3-05

Sponsored results, as `sponsored-placement.md` designs them (§4, A1, A4, A5): no index change.

- **Query:** the products route answers `sponsored` (at most two) on its first page when `ADS_CLICK_KEY` is set; `GET /v1/search/sponsored` (public, 240 a minute per client) answers a page's sponsored results alone, with `placement` and `exclude`, fresh for each view. The organic `hits` are unchanged.
- **Reads:** core-api's live bids (`GET /internal/ads/live-bids`, under `catalogue:export`), held 15 seconds and kept through an outage for 5 minutes; two small scored queries per page with bids (the candidates on the page's own query and filters, and the best organic score) for the relevance floor.
