// Offer facts in the index (storefront-gaps.md G1, G3, §3, §5; R2-04): the mapping, a product's
// document merged with its facts, offer events updating only the offer fields, an older fact never
// replacing a newer one whichever write carries it, products the index does not hold, Commerce
// outages, and the rebuild reading facts for every page.
import { afterEach, describe, expect, it } from 'vitest';
import type { OfferFacts } from '../src/documents';
import {
  categoryChanged,
  DEFAULT_OFFER,
  fakeCatalogue,
  offerChanged,
  productChanged,
  startSearch,
  type TestSearch,
} from './harness';

const open: TestSearch[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});

/** A catalogue of one category and one product, indexed. */
async function setUp(options: Parameters<typeof startSearch>[0] = {}) {
  const c = options.catalogue ?? fakeCatalogue();
  const boards = c.category({ slug: 'boards', name: 'Boards' });
  const board = c.product({ title: 'Century plywood', categoryId: boards.id });
  const s = await startSearch({ ...options, catalogue: c });
  open.push(s);
  await s.indexAll();
  return { s, c, boards, board };
}

const listed = async (s: TestSearch, q: string) => {
  await s.refresh();
  const res = await s.client().GET('/v1/search/products', { params: { query: { q } } });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.hits.map((hit) => hit.id);
};

/** Commerce answering these facts for every product asked, whatever the catalogue holds. */
const answering =
  (facts: Omit<OfferFacts, 'productId'>) =>
  async (productIds: readonly string[]): Promise<OfferFacts[]> =>
    productIds.map((productId) => ({ productId, ...facts }));

describe('the mapping', () => {
  it('has the offer fields and no longer the reserved delivery date', async () => {
    const { s } = await setUp();
    const res = await s.opensearch.call<
      Record<string, { mappings: { properties: Record<string, { type: string }> } }>
    >('GET', `/${s.alias}/_mapping`);
    const properties = Object.values(res.body)[0]!.mappings.properties;
    expect(properties).toMatchObject({
      offered: { type: 'boolean' },
      price: { type: 'long' },
      inStock: { type: 'boolean' },
      dispatchDays: { type: 'integer' },
      offersAt: { type: 'date' },
      removed: { type: 'boolean' },
    });
    expect(properties).not.toHaveProperty('deliveryBy');
  });
});

describe('the document and its facts (G1)', () => {
  it('writes a product with its offer facts', async () => {
    const { s, board } = await setUp();
    expect(await s.stored(board.id)).toMatchObject({
      id: board.id,
      version: 1,
      title: 'Century plywood',
      offered: true,
      price: '100000',
      inStock: true,
      dispatchDays: 2,
      offersAt: Date.parse(DEFAULT_OFFER.at),
    });
  });

  it('updates only the offer fields on an offer event', async () => {
    const { s, c, board } = await setUp();
    // A catalogue change whose event has not arrived yet stays out of the document.
    c.update(board.id, { title: 'Century Club plywood' });
    const offer = c.offer(board.id, { pricePaise: '95000', inStock: false, dispatchDays: 4 });
    expect(await s.search.indexer.handle(offerChanged(board.id))).toBe('indexed');
    expect(await s.stored(board.id)).toMatchObject({
      version: 1,
      title: 'Century plywood',
      price: '95000',
      inStock: false,
      dispatchDays: 4,
      offersAt: Date.parse(offer.at),
    });
    // The catalogue version is untouched: the product's own event still applies.
    expect(await s.search.indexer.handle(productChanged(c.products.get(board.id)!))).toBe(
      'indexed',
    );
    expect(await s.stored(board.id)).toMatchObject({
      version: 2,
      title: 'Century Club plywood',
      price: '95000',
    });
  });
});

describe('ordering (G3)', () => {
  it('never lets older facts replace newer ones, whichever write carries them', async () => {
    const { s, c, board } = await setUp();
    const newer = c.offer(board.id, { pricePaise: '90000' });
    await s.search.indexer.handle(offerChanged(board.id));
    const older = { ...DEFAULT_OFFER, pricePaise: '80000' };

    // Written directly: refused by the stored document.
    expect(
      await s.search.index.putOffers([
        {
          productId: board.id,
          offered: true,
          price: '80000',
          inStock: true,
          dispatchDays: 2,
          offersAt: Date.parse(older.at),
        },
      ]),
    ).toEqual({ applied: 0, stale: 1, missing: 0 });

    // An offer event whose read raced a newer one.
    c.source.offerFacts = answering(older);
    expect(await s.search.indexer.handle(offerChanged(board.id))).toBe('stale');
    // A catalogue write whose read of the facts raced a newer offer write.
    await s.search.indexer.handle(
      productChanged(c.update(board.id, { title: 'Century Sainik plywood' })),
    );
    expect(await s.stored(board.id)).toMatchObject({
      version: 2,
      title: 'Century Sainik plywood',
      price: '90000',
      offersAt: Date.parse(newer.at),
    });

    // The same facts again change nothing either.
    c.source.offerFacts = answering(newer);
    expect(await s.search.indexer.handle(offerChanged(board.id))).toBe('stale');
  });

  it('skips a product the index does not hold, and a removed one', async () => {
    const { s, c, boards, board } = await setUp();
    // Not indexed yet: skipped; its own indexing reads the facts (§5).
    const fresh = c.product({ title: 'Greenply plywood', categoryId: boards.id });
    expect(await s.search.indexer.handle(offerChanged(fresh.id))).toBe('ignored');
    expect(await s.stored(fresh.id)).toBeUndefined();
    await s.search.indexer.handle(productChanged(fresh));
    expect(await listed(s, 'greenply')).toEqual([fresh.id]);

    // Archived: a tombstone at its version, which no offer revives and no replay re-reads.
    const archived = c.update(board.id, { status: 'archived' });
    await s.search.indexer.handle(productChanged(archived));
    c.offer(board.id, { pricePaise: '70000' });
    expect(await s.search.indexer.handle(offerChanged(board.id))).toBe('stale');
    expect(await s.stored(board.id)).toEqual({ id: board.id, version: 2, removed: true });
    expect(await s.search.indexer.handle(productChanged(archived))).toBe('stale');
    expect(await listed(s, 'century')).toEqual([]);

    // Back on sale: written again, with its current facts.
    await s.search.indexer.handle(productChanged(c.update(board.id, { status: 'active' })));
    expect(await s.stored(board.id)).toMatchObject({ version: 3, price: '70000' });
    expect(await listed(s, 'century')).toEqual([board.id]);
  });
});

describe('Commerce unavailable (§5)', () => {
  it('fails an offer event so the queue retries it', async () => {
    const { s, c, board } = await setUp();
    c.source.offerFacts = async () => {
      throw new Error('core-api offer facts: HTTP 503');
    };
    await expect(s.search.indexer.handle(offerChanged(board.id))).rejects.toThrow(/HTTP 503/);
    // An answer that leaves the product out is no answer either.
    c.source.offerFacts = async () => [];
    await expect(s.search.indexer.handle(offerChanged(board.id))).rejects.toThrow(/none for/);
  });

  it('fails a product event after writing its document, and its retry reads only the facts', async () => {
    const { s, c, boards, board } = await setUp();
    const facts = c.source.offerFacts;
    const down = async (): Promise<OfferFacts[]> => {
      throw new Error('core-api offer facts: HTTP 503');
    };
    c.source.offerFacts = down;

    // A product with facts already: written, keeping them; its retry is stale (S2).
    const renamed = productChanged(c.update(board.id, { title: 'Century Club' }));
    await expect(s.search.indexer.handle(renamed)).rejects.toThrow(/HTTP 503/);
    expect(await s.stored(board.id)).toMatchObject({ title: 'Century Club', price: '100000' });
    expect(await s.search.indexer.handle(renamed)).toBe('stale');

    // A new product: written without facts, so not listed, and its retry reads them.
    const fresh = c.product({ title: 'Greenply plywood', categoryId: boards.id });
    await expect(s.search.indexer.handle(productChanged(fresh))).rejects.toThrow(/HTTP 503/);
    expect(await s.stored(fresh.id)).not.toHaveProperty('offered');
    expect(await listed(s, 'greenply')).toEqual([]);
    // Still down: the retry fails again rather than settling.
    await expect(s.search.indexer.handle(productChanged(fresh))).rejects.toThrow(/HTTP 503/);
    c.source.offerFacts = facts;
    expect(await s.search.indexer.handle(productChanged(fresh))).toBe('indexed');
    expect(await s.stored(fresh.id)).toMatchObject({ version: 1, offered: true });
    expect(await listed(s, 'greenply')).toEqual([fresh.id]);
    // With its facts written, the same event is stale again.
    expect(await s.search.indexer.handle(productChanged(fresh))).toBe('stale');
  });

  it('lists a product restored from a tombstone once its retried event reads the facts', async () => {
    const { s, c, board } = await setUp();
    const facts = c.source.offerFacts;
    await s.search.indexer.handle(productChanged(c.update(board.id, { status: 'archived' })));
    c.source.offerFacts = async () => {
      throw new Error('core-api offer facts: HTTP 503');
    };
    // The tombstone held no offer fields, so the restored document has none.
    const restored = productChanged(c.update(board.id, { status: 'active' }));
    await expect(s.search.indexer.handle(restored)).rejects.toThrow(/HTTP 503/);
    expect(await s.stored(board.id)).toMatchObject({ version: 3 });
    expect(await s.stored(board.id)).not.toHaveProperty('offersAt');
    expect(await listed(s, 'century')).toEqual([]);
    c.source.offerFacts = facts;
    expect(await s.search.indexer.handle(restored)).toBe('indexed');
    expect(await listed(s, 'century')).toEqual([board.id]);
  });

  it('fails a category event, whose retry rewrites its products with their facts', async () => {
    const { s, c, boards } = await setUp();
    const facts = c.source.offerFacts;
    // Known to the index only through the category event.
    const fresh = c.product({ title: 'Greenply plywood', categoryId: boards.id });
    c.source.offerFacts = async () => {
      throw new Error('core-api offer facts: HTTP 503');
    };
    const event = categoryChanged(boards);
    await expect(s.search.indexer.handle(event)).rejects.toThrow(/HTTP 503/);
    expect(await s.stored(fresh.id)).not.toHaveProperty('offered');
    c.source.offerFacts = facts;
    expect(await s.search.indexer.handle(event)).toBe('indexed');
    expect(await listed(s, 'greenply')).toEqual([fresh.id]);
  });
});

// A rebuild creates, fills and swaps whole indexes: over 20 seconds on a busy CI runner.
describe('the rebuild', { timeout: 90_000 }, () => {
  it('reads the facts of every page, at most 100 products a call, and keeps a change made meanwhile', async () => {
    const c = fakeCatalogue();
    const boards = c.category({ slug: 'boards', name: 'Boards' });
    for (let i = 0; i < 250; i += 1) {
      const p = c.product({ title: `Panel ${i}`, categoryId: boards.id });
      c.offer(p.id, { pricePaise: String(10_000 + i) });
    }
    const s = await startSearch({ catalogue: c });
    open.push(s);
    await s.indexAll();
    const asked: number[] = [];
    const facts = c.source.offerFacts;
    c.source.offerFacts = async (ids) => {
      asked.push(ids.length);
      return facts(ids);
    };

    // While the rebuild reads its second page, the last product's price changes: its offer
    // event reaches the live index, and the new index (which does not hold it yet) skips it.
    const last = [...c.products.keys()].sort().at(-1)!;
    let pages = 0;
    c.beforePage(async () => {
      pages += 1;
      if (pages !== 2) return;
      c.offer(last, { pricePaise: '12345' });
      await s.search.indexer.handle(offerChanged(last));
    });
    const result = await s.search.rebuild();
    c.beforePage(undefined);
    expect(result.documents).toBe(250);
    expect(asked.filter((n) => n > 100)).toEqual([]);
    expect(asked.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(250);
    expect(await s.stored(last)).toMatchObject({ price: '12345' });
    const snapshot = await s.snapshot();
    expect(
      Object.values(snapshot).every((doc) => (doc.source as { offered?: boolean }).offered),
    ).toBe(true);
  });

  it('fails when Commerce cannot answer, leaving the alias where it was', async () => {
    const { s, c, board } = await setUp();
    c.source.offerFacts = async () => {
      throw new Error('core-api offer facts: HTTP 503');
    };
    await expect(s.search.rebuild()).rejects.toThrow(/HTTP 503/);
    expect(await s.search.index.behind(s.alias)).toEqual([`${s.alias}-1`]);
    expect(await listed(s, 'century')).toEqual([board.id]);
  });
});
