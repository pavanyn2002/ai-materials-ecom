// The product index behind its aliases (docs/design/search.md §2, S2, S3). Queries read the
// alias (`products`); writes go to it and, while a rebuild runs, to `<alias>_next` as well, so
// the new index misses nothing. Writes name aliases only (`require_alias`), so a write that races
// a rebuild's clean-up can never create a stray index.
//
// Every write is a scripted update that OpenSearch applies atomically to the stored document, so
// two orders hold at once (R2-04): the catalogue `version` field (an older document never replaces
// a newer one, S2) and the offer facts' `offersAt` (an older fact never replaces a newer one,
// storefront-gaps.md G3). A catalogue write keeps the stored offer fields; an offer write changes
// only those. A product that leaves search becomes a tombstone (`removed`, with its version), so a
// slow reader's older document cannot bring it back. An image vector (visual-search.md V3) stays
// through a catalogue write only while the document shows the image it was computed from.
import { OFFER_FIELDS, toIndexed, type OfferFields, type SearchDocument } from './documents';
import { indexDefinition, type VectorSettings } from './index-schema';
import { SYNONYMS } from './synonyms';
import { OpenSearchError, type OpenSearch } from './opensearch';

export interface Gone {
  id: string;
  /** The product's version now; null when the catalogue does not know it. */
  version: number | null;
}

/**
 * `same_or_newer` for events (a re-read at the same version refreshes category data); `newer` for
 * a rebuild's fill, which never replaces what the indexer wrote at the same version.
 */
export type VersionRule = 'same_or_newer' | 'newer';

export interface WriteResult {
  written: number;
  /** Skipped because the index already holds that version or a newer one (S2). */
  stale: number;
}

/** A stored document's state, as the indexer's stale check needs it (S2, G3). */
export interface Held {
  /** The catalogue version stored. */
  version: number;
  /** A tombstone. */
  removed: boolean;
  /** Offer facts have been written (they are only missing while Commerce did not answer). */
  hasOffers: boolean;
  /** The image the document shows, and the media id its stored vector came from (V3). */
  image: DocumentImage | null;
  vectorMedia: string | null;
}

/** A product's offer facts as they are written. */
export type ProductOffers = OfferFields & { productId: string };

/** A document's image as the export gives it (search.md §2). */
export type DocumentImage = NonNullable<SearchDocument['image']>;

/** The document fields that hold a product's image vector (visual-search.md §2). */
export const VECTOR_FIELDS = ['imageVector', 'imageVectorMedia', 'imageVectorModel'] as const;

/** What an index holds of a product's image and its vector. */
export interface VectorState {
  /** The media id of the image the document shows; null without one. */
  imageId: string | null;
  /** The media id and model of the stored vector; null without one. */
  media: string | null;
  model: string | null;
}

/** One vector for one index taking writes. */
export interface VectorWrite {
  target: string;
  productId: string;
  /** The image it was computed from: written only while the document still shows it (V3). */
  mediaId: string;
  model: string;
  vector: readonly number[];
}

/** Offer writes, counted per product and index that takes writes. */
export interface OfferWriteResult {
  /** Written: the document held older facts or none. */
  applied: number;
  /** Skipped: the document holds facts as new or newer (G3), or is a tombstone. */
  stale: number;
  /** Skipped: the index does not hold the product. */
  missing: number;
}

interface BulkItem {
  status: number;
  result?: string;
  error?: { type?: string; reason?: string };
}
interface Action {
  target: string;
  lines: unknown[];
  /** A 404 here is an answer (the document is not there), not a failure. */
  missingIsFine?: boolean;
}
interface BulkResponse {
  errors: boolean;
  items: Record<string, BulkItem>[];
}

const PAGE = 1_000;
/** What `held` reads of a stored document. */
const HELD_FIELDS = 'version,removed,offersAt,image,imageVectorMedia';
/** What `vectorState` reads of each stored document. */
const VECTOR_STATE_FIELDS = 'removed,image.id,imageVectorMedia,imageVectorModel';

interface MgetResponse {
  docs?: {
    _id: string;
    found?: boolean;
    _source?: {
      removed?: boolean;
      image?: { id?: string } | null;
      imageVectorMedia?: string;
      imageVectorModel?: string;
    };
  }[];
}
/** Attempts when another write to the same document lands between OpenSearch's read and write. */
const RETRY_ON_CONFLICT = 5;
/** Versioned indexes are `<alias>-<n>`. */
const versioned = (alias: string) => new RegExp(`^${alias}-(\\d+)$`);

/**
 * A catalogue write (S2): replaces the document unless the index holds a newer version (or, with
 * `newer`, the same one), keeping the stored offer fields, and the image vector while the new
 * document shows the image it came from and the model is the one in force (V3); a tombstone is
 * replaced like any other.
 */
const WRITE_DOCUMENT = `
def held = ctx._source.version;
if (held != null && (params.newer ? held >= params.doc.version : held > params.doc.version)) {
  ctx.op = 'noop';
} else {
  def kept = new HashMap();
  for (def field : params.offerFields) {
    if (ctx._source.containsKey(field)) { kept.put(field, ctx._source.get(field)); }
  }
  def image = params.doc.image;
  if (params.vectorModel != null && image != null
      && ctx._source.imageVectorMedia == image.id
      && ctx._source.imageVectorModel == params.vectorModel) {
    for (def field : params.vectorFields) {
      if (ctx._source.containsKey(field)) { kept.put(field, ctx._source.get(field)); }
    }
  }
  ctx._source.clear();
  ctx._source.putAll(params.doc);
  ctx._source.putAll(kept);
}`;

/** A product leaves search (S1) at its version, unless the index holds a newer one (S2). */
const WRITE_TOMBSTONE = `
def held = ctx._source.version;
if (held != null && (held > params.version
    || (held == params.version && ctx._source.removed == true))) {
  ctx.op = 'noop';
} else {
  ctx._source.clear();
  ctx._source.id = params.id;
  ctx._source.version = params.version;
  ctx._source.removed = true;
}`;

/** Offer facts (G3): applied only over older facts or none, and never to a tombstone. */
const WRITE_OFFERS = `
def held = ctx._source.offersAt;
if (ctx._source.version == null || ctx._source.removed == true
    || (held != null && held >= params.offers.offersAt)) {
  ctx.op = 'noop';
} else {
  ctx._source.putAll(params.offers);
}`;

/** An image vector (V3): only on a live document that still shows the image it came from. */
const WRITE_VECTOR = `
def image = ctx._source.image;
if (ctx._source.version == null || ctx._source.removed == true || image == null
    || image.id != params.mediaId) {
  ctx.op = 'noop';
} else {
  ctx._source.imageVector = params.vector;
  ctx._source.imageVectorMedia = params.mediaId;
  ctx._source.imageVectorModel = params.model;
}`;

const script = (source: string, params: Record<string, unknown>) => ({
  source,
  lang: 'painless',
  params,
});

/** An update action line for one document. */
const update = (target: string, id: string) => ({
  update: { _index: target, _id: id, retry_on_conflict: RETRY_ON_CONFLICT },
});

export function productIndex(
  opensearch: OpenSearch,
  alias: string,
  /** The synonyms in force when an index is made (settings.ts); the shipped ones without. */
  synonyms: () => Promise<readonly string[]> = async () => SYNONYMS,
  /** The image vectors in force (visual-search.md §2); none without a provider. */
  vectors?: VectorSettings,
) {
  const next = `${alias}_next`;
  /** The body of a new index: these synonyms (the shipped ones without) and the vectors. */
  const definition = (words?: readonly string[]) => indexDefinition(words, vectors);
  /** Whether each index, by name, maps the vector field; a mapping never changes once made. */
  const vectorMapped = new Map<string, boolean>();

  /** Index names behind an alias; none when it does not exist. */
  async function behind(name: string): Promise<string[]> {
    const res = await opensearch.call<Record<string, unknown>>(
      'GET',
      `/_alias/${name}`,
      undefined,
      {
        allow: [404],
      },
    );
    return res.status === 404 ? [] : Object.keys(res.body);
  }

  /** Every `<alias>-<n>` index, in creation order. */
  async function versions(): Promise<string[]> {
    const res = await opensearch.call<{ index: string }[]>(
      'GET',
      `/_cat/indices/${alias}-*?format=json&h=index`,
    );
    const pattern = versioned(alias);
    return res.body
      .map((row) => row.index)
      .filter((name) => pattern.test(name))
      .sort((a, b) => Number(pattern.exec(a)?.[1]) - Number(pattern.exec(b)?.[1]));
  }

  async function nextName(): Promise<string> {
    const last = (await versions()).at(-1);
    const n = last ? Number(versioned(alias).exec(last)?.[1]) : 0;
    return `${alias}-${n + 1}`;
  }

  /** Aliases that take writes now: the live one, and the one being built if any. */
  async function writeAliases(): Promise<string[]> {
    return (await behind(next)).length > 0 ? [alias, next] : [alias];
  }

  /** Sends actions (an action line, and a body for updates); one result per action. */
  async function bulk(actions: readonly Action[]): Promise<BulkItem[]> {
    if (actions.length === 0) return [];
    const res = await opensearch.call<BulkResponse>(
      'POST',
      '/_bulk?require_alias=true',
      actions.flatMap((action) => action.lines),
      { ndjson: true },
    );
    const items = res.body.items.map((item) => Object.values(item)[0] as BulkItem);
    const failed = items.filter(
      (item, i) =>
        item.error &&
        !(item.status === 404 && actions[i]?.missingIsFine) &&
        // The rebuild swapped in between our look and our write: the live alias has the document.
        !(actions[i]?.target === next && item.status === 404),
    );
    if (failed.length > 0) {
      const reasons = failed
        .slice(0, 3)
        .map((item) => `${item.error?.type}: ${item.error?.reason}`);
      throw new Error(`OpenSearch refused ${failed.length} write(s): ${reasons.join('; ')}`);
    }
    return items;
  }

  return {
    alias,
    nextAlias: next,
    definition,
    writeAliases,

    /** Creates the first index behind the alias when there is none (first start). */
    async ensure(): Promise<void> {
      if ((await behind(alias)).length > 0) return;
      const name = await nextName();
      try {
        await opensearch.call('PUT', `/${name}`, definition(await synonyms()));
      } catch (error) {
        // Another instance created it a moment ago; aliasing it again is harmless.
        const raced =
          error instanceof OpenSearchError && error.type === 'resource_already_exists_exception';
        if (!raced) throw error;
      }
      await opensearch.call('POST', '/_aliases', {
        actions: [{ add: { index: name, alias } }],
      });
    },

    /**
     * Writes catalogue documents at their versions to every alias that takes writes (or only
     * `to`), keeping each stored document's offer fields; `putOffers` writes the offers.
     */
    async put(
      documents: readonly SearchDocument[],
      options: { to?: string; rule?: VersionRule } = {},
    ): Promise<WriteResult> {
      const targets = options.to ? [options.to] : await writeAliases();
      const newer = options.rule === 'newer';
      const actions = targets.flatMap((target) =>
        documents.map((document) => ({
          target,
          lines: [
            update(target, document.id),
            {
              script: script(WRITE_DOCUMENT, {
                doc: toIndexed(document),
                newer,
                offerFields: OFFER_FIELDS,
                vectorModel: vectors?.model ?? null,
                vectorFields: VECTOR_FIELDS,
              }),
              scripted_upsert: true,
              upsert: {},
            },
          ],
        })),
      );
      const items = await bulk(actions);
      const stale = items.filter((item) => item.result === 'noop').length;
      return { written: items.length - stale, stale };
    },

    /** Writes products' offer facts where they are newer than the stored ones (G3). */
    async putOffers(
      offers: readonly ProductOffers[],
      options: { to?: string } = {},
    ): Promise<OfferWriteResult> {
      const targets = options.to ? [options.to] : await writeAliases();
      const actions = targets.flatMap((target) =>
        offers.map(({ productId, ...fields }) => ({
          target,
          missingIsFine: true,
          lines: [update(target, productId), { script: script(WRITE_OFFERS, { offers: fields }) }],
        })),
      );
      const items = await bulk(actions);
      const count = (match: (item: BulkItem) => boolean) => items.filter(match).length;
      return {
        applied: count((item) => item.result === 'updated'),
        stale: count((item) => item.result === 'noop'),
        missing: count((item) => item.status === 404),
      };
    },

    /** Writes image vectors where the document still shows their image (V3). */
    async putVectors(writes: readonly VectorWrite[]): Promise<{ applied: number }> {
      const items = await bulk(
        writes.map((write) => ({
          target: write.target,
          missingIsFine: true,
          lines: [
            update(write.target, write.productId),
            {
              script: script(WRITE_VECTOR, {
                mediaId: write.mediaId,
                model: write.model,
                vector: write.vector,
              }),
            },
          ],
        })),
      );
      return { applied: items.filter((item) => item.result === 'updated').length };
    },

    /**
     * Whether every index behind an alias maps the vector field: one made before R2-12 (the live
     * index during the first rebuild after the deploy) takes no vectors, and is skipped.
     */
    async takesVectors(target: string): Promise<boolean> {
      if (!vectors) return false;
      const names = await behind(target);
      for (const name of names.filter((n) => !vectorMapped.has(n))) {
        const res = await opensearch.call<Record<string, { mappings?: object }>>(
          'GET',
          `/${name}/_mapping/field/imageVector`,
          undefined,
          { allow: [404] },
        );
        const mapped = Object.keys(res.body[name]?.mappings ?? {}).length > 0;
        vectorMapped.set(name, res.status !== 404 && mapped);
      }
      return names.length > 0 && names.every((name) => vectorMapped.get(name) === true);
    },

    /** The image and vector an index holds for each of these products (live documents only). */
    async vectorState(target: string, ids: readonly string[]): Promise<Map<string, VectorState>> {
      const state = new Map<string, VectorState>();
      if (ids.length === 0) return state;
      const res = await opensearch.call<MgetResponse>(
        'POST',
        `/${target}/_mget?_source_includes=${VECTOR_STATE_FIELDS}`,
        { ids },
        // The index being built has gone (the rebuild swapped it in): nothing to look at there.
        { allow: [404] },
      );
      for (const doc of res.body.docs ?? []) {
        const source = doc._source;
        if (!doc.found || !source || source.removed === true) continue;
        state.set(doc._id, {
          imageId: source.image?.id ?? null,
          media: source.imageVectorMedia ?? null,
          model: source.imageVectorModel ?? null,
        });
      }
      return state;
    },

    /** Removes products that are no longer findable (S1), at their version when known (S2). */
    async remove(gone: readonly Gone[]): Promise<void> {
      const targets = await writeAliases();
      await bulk(
        targets.flatMap((target) =>
          gone.map(({ id, version }) => ({
            target,
            // Unknown to the catalogue: no version to order by, so simply deleted.
            lines:
              version === null
                ? [{ delete: { _index: target, _id: id } }]
                : [
                    update(target, id),
                    {
                      script: script(WRITE_TOMBSTONE, { id, version }),
                      scripted_upsert: true,
                      upsert: {},
                    },
                  ],
          })),
        ),
      );
    },

    /** What the index holds for a product (a tombstone too), if anything. */
    async held(id: string): Promise<Held | undefined> {
      const res = await opensearch.call<{
        found?: boolean;
        _source?: {
          version?: number;
          removed?: boolean;
          offersAt?: number;
          image?: DocumentImage | null;
          imageVectorMedia?: string;
        };
      }>(
        'GET',
        `/${alias}/_doc/${encodeURIComponent(id)}?_source_includes=${HELD_FIELDS}`,
        undefined,
        { allow: [404] },
      );
      const source = res.body._source;
      if (!res.body.found || typeof source?.version !== 'number') return undefined;
      return {
        version: source.version,
        removed: source.removed === true,
        hasOffers: source.offersAt !== undefined && source.offersAt !== null,
        image: source.image ?? null,
        vectorMedia: source.imageVectorMedia ?? null,
      };
    },

    /** Ids of indexed products at or below a category, including ones written a moment ago. */
    async idsInCategory(categoryId: string): Promise<string[]> {
      await opensearch.call('POST', `/${alias}/_refresh`);
      const ids: string[] = [];
      let after: unknown[] | undefined;
      for (;;) {
        const res = await opensearch.call<{ hits: { hits: { _id: string; sort: unknown[] }[] } }>(
          'POST',
          `/${alias}/_search`,
          {
            size: PAGE,
            _source: false,
            query: { term: { categoryPath: categoryId } },
            sort: [{ id: 'asc' }],
            ...(after ? { search_after: after } : {}),
          },
        );
        const hits = res.body.hits.hits;
        ids.push(...hits.map((hit) => hit._id));
        if (hits.length < PAGE) return ids;
        after = hits.at(-1)?.sort;
      }
    },

    /** Makes recent writes visible to queries now rather than within a second. */
    async refresh(name: string = alias): Promise<void> {
      await opensearch.call('POST', `/${name}/_refresh`);
    },

    behind,
    versions,
    nextName,
  };
}

export type ProductIndex = ReturnType<typeof productIndex>;
