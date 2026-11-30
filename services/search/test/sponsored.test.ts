// Sponsored results on a real index (docs/design/sponsored-placement.md §4, A1, A4, A5): at most
// two, apart from the hits, each a product the page's own words and filters find, above the floor
// with words; only on the first page; the organic results unchanged; a collection's without its
// own products; and nothing about ads ever failing a search.
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SearchResult } from '../src/query';
import type { SponsoredHit } from '../src/sponsored';
import type { LiveBid } from '../src/sponsored-rules';
import { fakeCatalogue, startSearch, type TestSearch } from './harness';

const KEY = Buffer.alloc(32, 9).toString('base64');
const id = (prefix: string, n: number) => `${prefix}_${String(n).padStart(26, '0')}`;

let s: TestSearch;
let off: TestSearch;
let down: TestSearch;
const ids: Record<string, string> = {};

beforeAll(async () => {
  const catalogue = fakeCatalogue();
  const ply = catalogue.category({ slug: 'plywood', name: 'Plywood' });
  const services = catalogue.category({ slug: 'services', name: 'Services' });
  const tiles = catalogue.category({ slug: 'tiles', name: 'Tiles' });
  const add = (key: string, title: string, categoryId: string, extra: object = {}) => {
    ids[key] = catalogue.product({ title, categoryId, brand: 'Century', ...extra }).id;
  };
  add('marine', 'BWP Marine Plywood 18mm', ply.id);
  add('gold', 'Marine Plywood Gold 12mm', ply.id);
  add('bronze', 'Marine Plywood Bronze 4mm', ply.id);
  add('silver', 'Marine Plywood Silver 6mm', ply.id, { brand: 'Greenply' });
  // Found by its description's words only: far under half the best score.
  add('cutting', 'Cutting service', services.id, {
    description: 'Cut to size for marine plywood sheets.',
  });
  add('tile', 'Grey Floor Tile 600', tiles.id);

  const seller = (n: number) => id('org', n);
  const bids: LiveBid[] = [
    { ...base(1, seller(1), ['marine']), bidPaise: 800n },
    { ...base(2, seller(1), ['bronze']), target: 'marine', bidPaise: 1_000n },
    { ...base(3, seller(2), ['gold']), bidPaise: 500n },
    { ...base(4, seller(3), ['silver']), kind: 'category', target: ply.id, bidPaise: 300n },
    { ...base(5, seller(4), ['cutting']), bidPaise: 9_000n },
    { ...base(6, seller(5), ['tile']), target: 'tile', bidPaise: 2_000n },
  ];
  s = await startSearch({ catalogue, ads: { bids: async () => ({ bids }), key: KEY } });
  await s.indexAll();
  // The same index without ads, and with core-api failing.
  off = await startSearch({ catalogue, alias: s.alias, ensure: false });
  down = await startSearch({
    catalogue,
    alias: s.alias,
    ensure: false,
    ads: {
      bids: async () => {
        throw new Error('core-api is down');
      },
      key: KEY,
    },
  });
});
afterAll(async () => {
  await s?.close();
  await off?.close();
  await down?.close();
});

function base(n: number, sellerOrgId: string, keys: string[]): LiveBid {
  return {
    bidId: id('adb', n),
    campaignId: id('adc', n),
    sellerOrgId,
    productIds: keys.map((k) => ids[k]!),
    kind: 'keyword',
    target: 'marine plywood',
    bidPaise: 500n,
  };
}

async function search(on: TestSearch, query: string): Promise<SearchResult> {
  const res = await on.app.inject({ method: 'GET', url: `/v1/search/products?${query}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as SearchResult;
}

async function sponsoredOnly(query: string): Promise<SponsoredHit[]> {
  const res = await s.app.inject({ method: 'GET', url: `/v1/search/sponsored?${query}` });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { sponsored: SponsoredHit[] }).sponsored;
}

const names = (list: readonly { id: string }[]) =>
  list.map((hit) => Object.keys(ids).find((k) => ids[k] === hit.id));

/** The token's payload, its MAC checked under the shared key. */
function payload(hit: SponsoredHit) {
  const [body, mac] = hit.adToken.split('.');
  const expected = createHmac('sha256', Buffer.from(KEY, 'base64')).update(body!).digest();
  expect(Buffer.from(mac!, 'base64url').equals(expected)).toBe(true);
  return JSON.parse(Buffer.from(body!, 'base64url').toString()) as Record<string, unknown>;
}

describe('sponsored results in search (A1, A4, A5)', () => {
  it('are at most two, apart from the hits, each a product the words find, at the second price', async () => {
    const page = await search(s, 'q=marine+plywood');
    expect(names(page.sponsored!)).toEqual(['bronze', 'gold']);
    const [first, second] = page.sponsored!.map(payload);
    expect(first).toMatchObject({ v: 1, c: id('adc', 2), b: id('adb', 2), k: '500', pl: 'search' });
    expect(second).toMatchObject({ c: id('adc', 3), k: '300', u: 'marine-plywood-gold-12mm' });
    // Each is shown as the hits show it.
    const organic = page.hits.find((hit) => hit.id === ids['gold']);
    const { adToken: _token, ...shown } = page.sponsored![1]!;
    expect(shown).toEqual(organic);
    // The organic results are as they are without ads.
    const plain = await search(off, 'q=marine+plywood');
    expect(plain.sponsored).toBeUndefined();
    expect(page.hits).toEqual(plain.hits);
    expect(page.total).toBe(plain.total);
  });

  it('keep out a product the words barely find, however high its bid (the floor)', async () => {
    const page = await search(s, 'q=marine+plywood');
    expect(names(page.hits)).toContain('cutting');
    expect(names(page.sponsored!)).not.toContain('cutting');
  });

  it('follow the page’s category and filters, and a category page by its category bids', async () => {
    const category = await search(s, 'category=plywood');
    expect(names(category.sponsored!)).toEqual(['silver']);
    expect(payload(category.sponsored![0]!)).toMatchObject({ k: '200', pl: 'category' });
    // A filter the product fails keeps it out.
    const century = await search(s, 'category=plywood&brand=Century');
    expect(century.sponsored).toEqual([]);
    // Words a keyword does not match bid for nothing.
    expect((await search(s, 'q=grey+tile')).sponsored?.map((h) => h.id)).toEqual([ids['tile']]);
    expect((await search(s, 'q=laminate')).sponsored).toEqual([]);
  });

  it('are only on the first page', async () => {
    const second = await search(s, 'q=marine+plywood&page=2&size=1');
    expect(second.sponsored).toBeUndefined();
  });

  it('on a collection leave out the products it shows', async () => {
    expect(names(await sponsoredOnly('category=plywood'))).toEqual(['silver']);
    expect(await sponsoredOnly(`category=plywood&exclude=${ids['silver']}`)).toEqual([]);
    const [hit] = await sponsoredOnly('category=plywood');
    expect(payload(hit!)).toMatchObject({ pl: 'collection', p: ids['silver'] });
    const none = await off.app.inject({ method: 'GET', url: '/v1/search/sponsored?q=marine' });
    expect(none.json()).toEqual({ sponsored: [] });
  });

  it('never fail a search: with core-api down there are none', async () => {
    const page = await search(down, 'q=marine+plywood');
    expect(page.sponsored).toEqual([]);
    expect(page.hits.length).toBeGreaterThan(0);
  });
});
